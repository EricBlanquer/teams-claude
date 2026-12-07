import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path


RECORDER = Path(__file__).with_name("record_codex_thread.sh")
USER_THREAD = "01a250e0-85cd-7221-a678-7f4326e1579e"
NEW_USER_THREAD = "01a250ff-0000-7000-8000-000000000001"
SUBAGENT_THREAD = "01a250e1-1111-7111-8111-111111111111"
HOLDER = """
import sys
files = [open(path) for path in sys.argv[1:]]
print("ready", flush=True)
for line in sys.stdin:
    files.append(open(line.strip()))
    print("ready", flush=True)
"""


def rollout(directory, thread, source, modified):
    path = Path(directory) / f"rollout-2026-12-07T15-20-21-{thread}.jsonl"
    path.write_text('{"type":"session_meta","payload":{"id":"%s","thread_source":"%s"}}\n{}\n' % (thread, source))
    os.utime(path, (modified, modified))
    return path


class RecordCodexThreadTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="record-codex-thread-test-")
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.thread_file = self.directory / "threads" / "session"

    def start_holder(self, *paths):
        holder = subprocess.Popen(
            [sys.executable, "-c", HOLDER, *map(str, paths)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        )
        self.addCleanup(holder.stdout.close)
        self.addCleanup(holder.stdin.close)
        self.addCleanup(holder.wait)
        self.addCleanup(holder.kill)
        self.assertEqual(holder.stdout.readline().strip(), "ready")
        return holder

    def start_recorder(self, pid):
        recorder = subprocess.Popen(
            ["bash", str(RECORDER), str(pid), str(self.thread_file)], env={**os.environ, "TEAMS_CODEX_RECORD_INTERVAL": "0.1"},
        )
        self.addCleanup(recorder.wait)
        self.addCleanup(recorder.kill)
        return recorder

    def wait_for_thread(self, expected):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if self.thread_file.is_file() and self.thread_file.read_text() == expected + "\n":
                return
            time.sleep(0.05)
        self.fail(f"{self.thread_file} never contained {expected}: {self.thread_file.read_text() if self.thread_file.is_file() else None}")

    def test_records_the_open_user_thread_follows_a_newer_one_and_stops_with_codex(self):
        now = time.time()
        holder = self.start_holder(
            rollout(self.directory, SUBAGENT_THREAD, "subagent", now), rollout(self.directory, USER_THREAD, "user", now - 10),
        )
        recorder = self.start_recorder(holder.pid)
        self.wait_for_thread(USER_THREAD)
        holder.stdin.write(str(rollout(self.directory, NEW_USER_THREAD, "user", now)) + "\n")
        holder.stdin.flush()
        self.assertEqual(holder.stdout.readline().strip(), "ready")
        self.wait_for_thread(NEW_USER_THREAD)
        holder.kill()
        holder.wait()
        self.assertEqual(recorder.wait(timeout=5), 0)

    def test_writes_nothing_while_codex_has_no_user_thread_open(self):
        holder = self.start_holder(rollout(self.directory, SUBAGENT_THREAD, "subagent", time.time()))
        self.start_recorder(holder.pid)
        time.sleep(0.5)
        self.assertFalse(self.thread_file.exists())

    def test_requires_the_codex_pid_and_the_thread_file(self):
        result = subprocess.run(["bash", str(RECORDER), "1"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("usage:", result.stderr)


if __name__ == "__main__":
    unittest.main()
