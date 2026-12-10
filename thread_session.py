#!/usr/bin/env python3
"""Open the assistant session of a Teams conversation, continuing it from another machine through conv."""

import argparse
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import sys
import time
import uuid


PROVIDERS = {"claude": ("Claude", "/tmp/teams-claude-agent"), "codex": ("Codex", "/tmp/teams-codex")}
GENERAL_KEY = "general"
SESSIONS_PATH = Path(".cache") / "teams-claude" / "thread-sessions"
UNREACHABLE_PATH = Path(".cache") / "teams-claude" / "unreachable-hosts"
HOSTS_CONFIG = Path(".config") / "conversation-history" / "hosts.json"
CODEX_THREAD_VARIABLE = "TEAMS_CODEX_THREAD_FILE"
CODEX_THREAD_RECORDER = "record_codex_thread.sh"
PROCESSES = Path("/proc")
RECORDER_STOP_SECONDS = 2
SESSION_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
SSH_OPTIONS = ("-o", "BatchMode=yes", "-o", "ConnectTimeout=3", "-o", "LogLevel=ERROR")
SSH_FAILURE = 255
REMOTE_TIMEOUT = 5
UNREACHABLE_RETRY_SECONDS = 120
CONV_TIMEOUT = 120
NEVER = datetime.fromisoformat(datetime.min.isoformat() + "+00:00")


def note(text):
    print(f"teams-claude: {text}", file=sys.stderr, flush=True)


def machine_name():
    return socket.gethostname().split(".", 1)[0]


def session_path(home, provider, key):
    return home / SESSIONS_PATH / provider / hashlib.sha256(key.encode()).hexdigest()


def valid_session(text):
    text = (text or "").strip()
    return text if SESSION_ID.fullmatch(text) else None


def read_session(path):
    try:
        return valid_session(path.read_text())
    except OSError:
        return None


def partial_path(path):
    return path.with_name(path.name + ".part")


def write_session(path, session_id):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = partial_path(path)
    temporary.write_text(session_id + "\n")
    os.replace(temporary, path)


def other_hosts(home, local):
    try:
        hosts = json.loads((home / HOSTS_CONFIG).read_text())["hosts"]
    except (OSError, ValueError, KeyError, TypeError):
        return []
    return [host for host in hosts if isinstance(host, dict) and host.get("name") != local
            and isinstance(host.get("name"), str) and isinstance(host.get("ssh"), str)]


def remote_session(host, provider, key):
    relative = str(session_path(Path("."), provider, key))
    try:
        result = subprocess.run(["ssh", *SSH_OPTIONS, "--", host["ssh"], "cat", "--", relative],
                                capture_output=True, text=True, timeout=REMOTE_TIMEOUT)
    except subprocess.TimeoutExpired:
        return None, False
    if result.returncode == SSH_FAILURE:
        return None, False
    return valid_session(result.stdout) if result.returncode == 0 else None, True


def recently_unreachable(home, host):
    try:
        return time.time() - (home / UNREACHABLE_PATH / host["name"]).stat().st_mtime < UNREACHABLE_RETRY_SECONDS
    except OSError:
        return False


def remember_reachability(home, host, reached):
    marker = home / UNREACHABLE_PATH / host["name"]
    if reached:
        marker.unlink(missing_ok=True)
        return
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.touch()


def remote_records(home, provider, key, local_host):
    records, unreachable = [], []
    for host in other_hosts(home, local_host):
        if recently_unreachable(home, host):
            reached, remote = False, None
        else:
            remote, reached = remote_session(host, provider, key)
            remember_reachability(home, host, reached)
        if not reached:
            unreachable.append(host["name"])
        elif remote:
            records.append((host["name"], remote))
    return records, unreachable


def remote_candidates(home, provider, key, local_host):
    candidates, unreachable = remote_records(home, provider, key, local_host)
    for name in unreachable:
        note(f"{name} is unreachable: a session of this thread there is not continued")
    return candidates


def locate_session(provider, conversation, home=None, local_host=None):
    home = home or Path.home()
    local_host = local_host or machine_name()
    records, unreachable = remote_records(home, provider, conversation, local_host)
    return {"here": read_session(session_path(home, provider, conversation)) is not None,
            "elsewhere": [host for host, _ in records], "unreachable": unreachable}


def conv_executable(home):
    return shutil.which("conv") or str(home / "binPerso" / "conv")


def conv(home, *arguments, quiet=False):
    try:
        return subprocess.run([conv_executable(home), *arguments], stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT if quiet else None, text=True, timeout=CONV_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired) as error:
        return subprocess.CompletedProcess(arguments, 1, str(error))


def last_activity(home, host, provider, session_id):
    result = conv(home, "list", "--json", "--all", "--no-sync", f"host:{host}", f"agent:{provider}", session_id)
    try:
        sessions = json.loads(result.stdout) if result.returncode == 0 else []
    except ValueError:
        sessions = []
    updated = [item.get("updated") or "" for item in sessions if item.get("id") == session_id]
    return parse_time(max(updated, default=""))


def parse_time(value):
    try:
        moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return NEVER
    return moment if moment.tzinfo else moment.astimezone()


def latest_session(home, provider, local_host, candidates):
    hosts = sorted({host for host, _ in candidates})
    synced = conv(home, "sync", *(argument for host in hosts for argument in ("--host", host)), quiet=True)
    if synced.returncode != 0:
        note("conv could not refresh its index, its last known activity decides: " + synced.stdout.strip())
    ranked = [(last_activity(home, host, provider, session_id), host == local_host, host, session_id)
              for host, session_id in candidates]
    known = [item for item in ranked if item[1] or item[0] > NEVER]
    if not known:
        return None, None
    _, _, host, session_id = max(known)
    return host, session_id


def claude_session_exists(home, session_id):
    return any((home / ".claude" / "projects").glob(f"*/{session_id}.jsonl"))


def launch(provider, arguments, thread_file):
    launcher = PROVIDERS[provider][1]
    environment = dict(os.environ)
    if provider == "codex":
        environment[CODEX_THREAD_VARIABLE] = str(thread_file)
    os.execve(launcher, [launcher, *arguments], environment)


def new_session(provider, thread_file):
    if provider == "codex":
        return launch(provider, [], thread_file)
    session_id = str(uuid.uuid4())
    write_session(thread_file, session_id)
    return launch(provider, ["--session-id", session_id], thread_file)


def resume_local(home, provider, session_id, thread_file):
    if provider == "codex":
        return launch(provider, ["resume", session_id], thread_file)
    option = "--resume" if claude_session_exists(home, session_id) else "--session-id"
    return launch(provider, [option, session_id], thread_file)


def fork_remote(provider, session_id, thread_file):
    if provider == "codex":
        return launch(provider, ["fork", session_id], thread_file)
    fork_id = str(uuid.uuid4())
    write_session(thread_file, fork_id)
    return launch(provider, ["--resume", session_id, "--fork-session", "--session-id", fork_id], thread_file)


def recorder_processes(thread_file):
    found = []
    for entry in PROCESSES.iterdir():
        if not entry.name.isdigit():
            continue
        try:
            arguments = (entry / "cmdline").read_bytes().split(b"\0")[:-1]
        except OSError:
            continue
        if len(arguments) == 4 and Path(os.fsdecode(arguments[1])).name == CODEX_THREAD_RECORDER \
                and os.fsdecode(arguments[3]) == str(thread_file):
            found.append(int(entry.name))
    return found


def running(pid):
    try:
        return (PROCESSES / str(pid) / "stat").read_text().rpartition(")")[2].split()[0] != "Z"
    except (OSError, IndexError):
        return False


def stop_recorders(thread_file):
    pids = recorder_processes(thread_file)
    for sent in (signal.SIGTERM, signal.SIGKILL):
        for pid in pids:
            try:
                os.kill(pid, sent)
            except ProcessLookupError:
                pass
        deadline = time.monotonic() + RECORDER_STOP_SECONDS
        while any(running(pid) for pid in pids) and time.monotonic() < deadline:
            time.sleep(0.05)
        pids = [pid for pid in pids if running(pid)]
        if not pids:
            return
    raise OSError(f"the Codex thread recorder of this thread does not stop: {pids}")


def release_session(provider, conversation, home=None):
    home = home or Path.home()
    thread_file = session_path(home, provider, conversation or GENERAL_KEY)
    stop_recorders(thread_file)
    partial_path(thread_file).unlink(missing_ok=True)
    thread_file.unlink(missing_ok=True)


def open_session(provider, conversation, new, home=None, local_host=None, earlier=None):
    home = home or Path.home()
    local_host = local_host or machine_name()
    label = PROVIDERS[provider][0]
    key = conversation or GENERAL_KEY
    thread_file = session_path(home, provider, key)
    if valid_session(earlier) and read_session(thread_file) is None:
        write_session(thread_file, valid_session(earlier))
    if new:
        return new_session(provider, thread_file)
    local = read_session(thread_file)
    candidates = [(local_host, local)] if local else []
    if conversation:
        candidates += remote_candidates(home, provider, key, local_host)
    if not candidates:
        return new_session(provider, thread_file)
    host, session_id = candidates[0] if candidates == [(local_host, local)] \
        else latest_session(home, provider, local_host, candidates)
    if host is None:
        return new_session(provider, thread_file)
    if host == local_host:
        return resume_local(home, provider, session_id, thread_file)
    note(f"continuing the {label} session of this thread from {host}")
    if conv(home, "copy", f"{host}:{provider}:{session_id}").returncode != 0:
        note(f"conv could not copy it from {host}")
        return resume_local(home, provider, local, thread_file) if local else new_session(provider, thread_file)
    return fork_remote(provider, session_id, thread_file)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("provider", choices=sorted(PROVIDERS))
    parser.add_argument("--conversation", help="Teams conversation thread id; omitted for the session bound to none")
    parser.add_argument("--new", action="store_true", help="start a new session for the conversation")
    parser.add_argument("--earlier-session", help="Claude session id that an earlier version kept in Teams for it")
    parser.add_argument("--locate", action="store_true",
                        help="print as JSON which machines keep a session of the conversation, without opening it")
    parser.add_argument("--release", action="store_true",
                        help="forget the session of the conversation, which goes on elsewhere, so the next start opens a new one")
    arguments = parser.parse_args(argv)
    if arguments.release:
        try:
            release_session(arguments.provider, arguments.conversation)
        except OSError as ex:
            note(f"the session of this thread could not be released: {ex}")
            sys.exit(1)
        return
    if arguments.locate:
        if not arguments.conversation:
            parser.error("--locate needs --conversation")
        print(json.dumps(locate_session(arguments.provider, arguments.conversation)))
        return
    open_session(arguments.provider, arguments.conversation, arguments.new, earlier=arguments.earlier_session)


if __name__ == "__main__":
    main()
