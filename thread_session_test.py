import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

import thread_session
from record_codex_thread_test import HOLDER, RECORDER, USER_THREAD, rollout


CONVERSATION = "19:alice@unq.gbl.spaces"
LOCAL_ID = "11111111-1111-4111-8111-111111111111"
REMOTE_ID = "22222222-2222-4222-8222-222222222222"
FAKE_SSH = """#!/usr/bin/env python3
import json, os, subprocess, sys
with open(os.environ["FAKE_SSH_LOG"], "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\\n")
arguments = sys.argv[sys.argv.index("--") + 1:]
target, command = arguments[0], arguments[1:]
if target in json.loads(os.environ.get("FAKE_SSH_DOWN", "[]")):
    sys.exit(255)
sys.exit(subprocess.run(command, cwd=json.loads(os.environ["FAKE_SSH_HOMES"])[target]).returncode)
"""
FAKE_CONV = """#!/usr/bin/env python3
import json, os, sys
with open(os.environ["FAKE_CONV_LOG"], "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\\n")
command = sys.argv[1]
if command == "list":
    filters = dict(argument.split(":", 1) for argument in sys.argv[2:] if ":" in argument)
    identifier = sys.argv[-1]
    known = json.loads(os.environ.get("FAKE_CONV_SESSIONS", "{}"))
    print(json.dumps([{"host": key.split(":")[0], "agent": key.split(":")[1], "id": key.split(":")[2], "updated": updated}
                      for key, updated in known.items()
                      if key == f"{filters['host']}:{filters['agent']}:{identifier}"]))
elif command == "copy":
    sys.exit(int(os.environ.get("FAKE_CONV_COPY_STATUS", "0")))
"""


class Launched(Exception):
    pass


class ThreadSessionTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="thread-session-test-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.home = self.root / "iop-home"
        self.remote_home = self.root / "eric-home"
        for home in (self.home, self.remote_home):
            home.mkdir()
        hosts = self.home / thread_session.HOSTS_CONFIG
        hosts.parent.mkdir(parents=True)
        hosts.write_text(json.dumps({"hosts": [{"name": "eric", "ssh": "eric"}, {"name": "iop", "ssh": "eric@iop"}]}))
        bin_directory = self.root / "bin"
        bin_directory.mkdir()
        for name, script in (("ssh", FAKE_SSH), ("conv", FAKE_CONV)):
            (bin_directory / name).write_text(script)
            (bin_directory / name).chmod(0o755)
        self.ssh_log = self.root / "ssh.log"
        self.conv_log = self.root / "conv.log"
        self.environment = {
            "PATH": f"{bin_directory}:{os.environ['PATH']}",
            "FAKE_SSH_LOG": str(self.ssh_log),
            "FAKE_CONV_LOG": str(self.conv_log),
            "FAKE_SSH_HOMES": json.dumps({"eric": str(self.remote_home)}),
        }

    def store(self, home, provider, session_id):
        thread_session.write_session(thread_session.session_path(home, provider, CONVERSATION), session_id)

    def stored(self, provider, home=None):
        return thread_session.read_session(thread_session.session_path(home or self.home, provider, CONVERSATION))

    def claude_file(self, session_id):
        path = self.home / ".claude" / "projects" / "-home-eric" / f"{session_id}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("{}\n")

    def calls(self, log):
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def run_launcher(self, provider, conversation=CONVERSATION, new=False, earlier=None, **environment):
        launched = {}

        def execve(path, arguments, variables):
            launched.update(path=path, arguments=arguments[1:], thread_file=variables.get("TEAMS_CODEX_THREAD_FILE"))
            raise Launched()

        errors = io.StringIO()
        with mock.patch.dict(os.environ, {**self.environment, **environment}), \
                mock.patch.object(thread_session.os, "execve", execve), contextlib.redirect_stderr(errors), \
                self.assertRaises(Launched):
            thread_session.open_session(provider, conversation, new, self.home, "iop", earlier)
        self.assertEqual(launched["path"], thread_session.PROVIDERS[provider][1])
        launched["notes"] = errors.getvalue()
        return launched

    def test_a_thread_without_any_session_starts_one_and_records_it(self):
        claude = self.run_launcher("claude")
        self.assertEqual(claude["arguments"], ["--session-id", self.stored("claude")])
        codex = self.run_launcher("codex")
        self.assertEqual(codex["arguments"], [])
        self.assertEqual(codex["thread_file"], str(thread_session.session_path(self.home, "codex", CONVERSATION)))
        self.assertIsNone(self.stored("codex"))
        self.assertEqual(self.calls(self.conv_log), [])

    def test_a_session_of_this_machine_alone_is_resumed_without_asking_conv(self):
        self.store(self.home, "claude", LOCAL_ID)
        self.assertEqual(self.run_launcher("claude")["arguments"], ["--session-id", LOCAL_ID])
        self.claude_file(LOCAL_ID)
        self.assertEqual(self.run_launcher("claude")["arguments"], ["--resume", LOCAL_ID])
        self.store(self.home, "codex", LOCAL_ID)
        self.assertEqual(self.run_launcher("codex")["arguments"], ["resume", LOCAL_ID])
        self.assertEqual(len(self.calls(self.ssh_log)), 3)
        self.assertEqual(self.calls(self.conv_log), [])

    def test_a_more_recent_session_of_another_machine_is_copied_by_conv_then_forked_here(self):
        self.store(self.home, "claude", LOCAL_ID)
        self.store(self.remote_home, "claude", REMOTE_ID)
        self.store(self.home, "codex", LOCAL_ID)
        self.store(self.remote_home, "codex", REMOTE_ID)
        sessions = {f"iop:{agent}:{LOCAL_ID}": "2026-12-07T10:00:00Z" for agent in ("claude", "codex")}
        sessions.update({f"eric:{agent}:{REMOTE_ID}": "2026-12-07T12:00:00.5+01:00" for agent in ("claude", "codex")})
        claude = self.run_launcher("claude", FAKE_CONV_SESSIONS=json.dumps(sessions))
        fork_id = self.stored("claude")
        self.assertNotIn(fork_id, (LOCAL_ID, REMOTE_ID))
        self.assertEqual(claude["arguments"], ["--resume", REMOTE_ID, "--fork-session", "--session-id", fork_id])
        self.assertIn("continuing the Claude session of this thread from eric", claude["notes"])
        codex = self.run_launcher("codex", FAKE_CONV_SESSIONS=json.dumps(sessions))
        self.assertEqual(codex["arguments"], ["fork", REMOTE_ID])
        self.assertEqual(self.stored("codex"), LOCAL_ID)
        conv_calls = self.calls(self.conv_log)
        self.assertEqual(conv_calls[0], ["sync", "--host", "eric", "--host", "iop"])
        self.assertIn(["copy", f"eric:claude:{REMOTE_ID}"], conv_calls)
        self.assertIn(["copy", f"eric:codex:{REMOTE_ID}"], conv_calls)
        self.assertEqual(self.stored("claude", self.remote_home), REMOTE_ID)

    def test_the_session_of_this_machine_wins_when_it_was_used_last(self):
        self.store(self.home, "claude", LOCAL_ID)
        self.store(self.remote_home, "claude", REMOTE_ID)
        self.claude_file(LOCAL_ID)
        sessions = {f"iop:claude:{LOCAL_ID}": "2026-12-07T12:00:00Z", f"eric:claude:{REMOTE_ID}": "2026-12-07T11:00:00Z"}
        self.assertEqual(self.run_launcher("claude", FAKE_CONV_SESSIONS=json.dumps(sessions))["arguments"],
                         ["--resume", LOCAL_ID])
        self.assertNotIn("copy", [call[0] for call in self.calls(self.conv_log)])

    def test_a_remote_session_alone_is_continued_and_a_failed_copy_falls_back_to_this_machine(self):
        self.store(self.remote_home, "claude", REMOTE_ID)
        remote_only = json.dumps({f"eric:claude:{REMOTE_ID}": "2026-12-07T09:00:00Z"})
        continued = self.run_launcher("claude", FAKE_CONV_SESSIONS=remote_only)
        self.assertEqual(continued["arguments"][:3], ["--resume", REMOTE_ID, "--fork-session"])
        self.assertEqual(self.calls(self.conv_log)[0], ["sync", "--host", "eric"])
        self.assertEqual(self.calls(self.conv_log)[-1], ["copy", f"eric:claude:{REMOTE_ID}"])
        self.store(self.home, "claude", LOCAL_ID)
        self.claude_file(LOCAL_ID)
        sessions = {f"iop:claude:{LOCAL_ID}": "2026-12-07T10:00:00Z", f"eric:claude:{REMOTE_ID}": "2026-12-07T12:00:00Z"}
        fallback = self.run_launcher("claude", FAKE_CONV_SESSIONS=json.dumps(sessions), FAKE_CONV_COPY_STATUS="1")
        self.assertEqual(fallback["arguments"], ["--resume", LOCAL_ID])
        self.assertIn("conv could not copy it from eric", fallback["notes"])

    def test_a_remote_record_of_a_session_that_never_started_is_not_continued(self):
        self.store(self.remote_home, "claude", REMOTE_ID)
        launched = self.run_launcher("claude", FAKE_CONV_SESSIONS="{}")
        self.assertEqual(launched["arguments"], ["--session-id", self.stored("claude")])
        self.assertNotIn("copy", [call[0] for call in self.calls(self.conv_log)])

    def test_an_unreachable_machine_is_reported_then_skipped_for_a_while(self):
        self.store(self.home, "claude", LOCAL_ID)
        self.claude_file(LOCAL_ID)
        first = self.run_launcher("claude", FAKE_SSH_DOWN='["eric"]')
        self.assertEqual(first["arguments"], ["--resume", LOCAL_ID])
        self.assertIn("eric is unreachable", first["notes"])
        self.assertEqual(len(self.calls(self.ssh_log)), 1)
        self.run_launcher("claude", FAKE_SSH_DOWN='["eric"]')
        self.assertEqual(len(self.calls(self.ssh_log)), 1)
        marker = self.home / thread_session.UNREACHABLE_PATH / "eric"
        expired = time.time() - thread_session.UNREACHABLE_RETRY_SECONDS - 1
        os.utime(marker, (expired, expired))
        self.run_launcher("claude")
        self.assertEqual(len(self.calls(self.ssh_log)), 2)
        self.assertFalse(marker.exists())

    def test_new_sessions_and_the_session_bound_to_no_conversation_never_look_elsewhere(self):
        self.store(self.remote_home, "claude", REMOTE_ID)
        new = self.run_launcher("claude", new=True)
        self.assertEqual(new["arguments"], ["--session-id", self.stored("claude")])
        general = self.run_launcher("claude", conversation=None)
        general_file = thread_session.session_path(self.home, "claude", thread_session.GENERAL_KEY)
        self.assertEqual(general["arguments"], ["--session-id", thread_session.read_session(general_file)])
        self.assertEqual(self.calls(self.ssh_log), [])

    def test_a_session_kept_in_teams_by_an_earlier_version_becomes_the_record_unless_one_exists(self):
        self.claude_file(LOCAL_ID)
        self.assertEqual(self.run_launcher("claude", earlier=LOCAL_ID)["arguments"], ["--resume", LOCAL_ID])
        self.assertEqual(self.stored("claude"), LOCAL_ID)
        self.assertEqual(self.run_launcher("claude", earlier=REMOTE_ID)["arguments"], ["--resume", LOCAL_ID])
        self.assertEqual(self.run_launcher("claude", earlier="$(touch /tmp/pwned)")["arguments"], ["--resume", LOCAL_ID])

    def test_a_record_that_is_not_a_session_id_is_ignored(self):
        path = thread_session.session_path(self.home, "claude", CONVERSATION)
        path.parent.mkdir(parents=True)
        path.write_text("$(touch /tmp/pwned)\n")
        launched = self.run_launcher("claude")
        self.assertEqual(launched["arguments"], ["--session-id", self.stored("claude")])
        self.assertNotIn("pwned", json.dumps(launched))

    def locate(self, **environment):
        with mock.patch.dict(os.environ, {**self.environment, **environment}):
            return thread_session.locate_session("claude", CONVERSATION, self.home, "iop")

    def test_locate_reports_the_machines_keeping_a_session_of_the_thread_without_opening_it(self):
        self.assertEqual(self.locate(), {"here": False, "elsewhere": [], "unreachable": []})
        self.store(self.remote_home, "claude", REMOTE_ID)
        self.assertEqual(self.locate(), {"here": False, "elsewhere": ["eric"], "unreachable": []})
        self.store(self.home, "claude", LOCAL_ID)
        self.assertEqual(self.locate(), {"here": True, "elsewhere": ["eric"], "unreachable": []})
        self.assertEqual(self.calls(self.conv_log), [])
        self.assertEqual(self.stored("claude"), LOCAL_ID)
        self.assertEqual(self.stored("claude", self.remote_home), REMOTE_ID)

    def test_locate_reports_an_unreachable_machine_and_skips_it_for_a_while(self):
        self.assertEqual(self.locate(FAKE_SSH_DOWN='["eric"]'), {"here": False, "elsewhere": [], "unreachable": ["eric"]})
        self.assertEqual(self.locate(), {"here": False, "elsewhere": [], "unreachable": ["eric"]})
        self.assertEqual(len(self.calls(self.ssh_log)), 1)

    def test_the_locate_command_prints_json_and_needs_a_conversation(self):
        self.store(self.remote_home, "codex", REMOTE_ID)
        output = io.StringIO()
        with mock.patch.dict(os.environ, {**self.environment, "HOME": str(self.home)}), \
                mock.patch.object(thread_session, "machine_name", return_value="iop"), \
                mock.patch.object(thread_session.os, "execve", side_effect=AssertionError("no session is opened")), \
                contextlib.redirect_stdout(output):
            thread_session.main(["codex", "--conversation=" + CONVERSATION, "--locate"])
        self.assertEqual(json.loads(output.getvalue()), {"here": False, "elsewhere": ["eric"], "unreachable": []})
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            thread_session.main(["codex", "--locate"])

    def start_process(self, *arguments, **options):
        process = subprocess.Popen(arguments, **options)
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        return process

    def wait_for_record(self, path):
        deadline = time.monotonic() + 5
        while not path.is_file() and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertEqual(thread_session.read_session(path), USER_THREAD)

    def test_release_stops_the_recorder_of_the_thread_and_forgets_its_session_only(self):
        thread_file = thread_session.session_path(self.home, "codex", CONVERSATION)
        other_file = thread_session.session_path(self.home, "codex", "19:other@thread.v2")
        codex = self.start_process(sys.executable, "-c", HOLDER, str(rollout(self.root, USER_THREAD, "user", time.time())),
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.addCleanup(codex.stdin.close)
        self.addCleanup(codex.stdout.close)
        self.assertEqual(codex.stdout.readline().strip(), "ready")
        environment = {**os.environ, "TEAMS_CODEX_RECORD_INTERVAL": "0.1"}
        recorder, other_recorder = (self.start_process("bash", str(RECORDER), str(codex.pid), str(path), env=environment)
                                    for path in (thread_file, other_file))
        self.wait_for_record(thread_file)
        self.wait_for_record(other_file)
        thread_session.partial_path(thread_file).write_text(USER_THREAD)
        thread_session.release_session("codex", CONVERSATION, self.home)
        self.assertIsNotNone(recorder.poll())
        time.sleep(0.5)
        self.assertFalse(thread_file.exists())
        self.assertFalse(thread_session.partial_path(thread_file).exists())
        self.assertIsNone(other_recorder.poll())
        self.assertEqual(thread_session.read_session(other_file), USER_THREAD)

    def test_the_release_command_forgets_the_session_bound_to_no_conversation(self):
        general = thread_session.session_path(self.home, "claude", thread_session.GENERAL_KEY)
        self.store(self.home, "claude", LOCAL_ID)
        thread_session.write_session(general, REMOTE_ID)
        with mock.patch.dict(os.environ, {"HOME": str(self.home)}):
            thread_session.main(["claude", "--release"])
        self.assertFalse(general.exists())
        self.assertEqual(self.stored("claude"), LOCAL_ID)
        with mock.patch.dict(os.environ, {"HOME": str(self.home)}):
            thread_session.main(["claude", "--conversation", CONVERSATION, "--release"])
        self.assertIsNone(self.stored("claude"))


if __name__ == "__main__":
    unittest.main()
