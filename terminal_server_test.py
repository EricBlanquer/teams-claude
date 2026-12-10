import asyncio
import hashlib
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path

import websockets

import thread_session


SERVER = Path(__file__).with_name("terminal_server.py")
ORIGIN = "https://teams.cloud.microsoft"


def start_server(extra_env=None):
    with socket.socket() as reserved:
        reserved.bind(("127.0.0.1", 0))
        port = reserved.getsockname()[1]
    process = subprocess.Popen(
        [sys.executable, str(SERVER), "--port", str(port)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        env={**os.environ, "NO_COLOR": "1", **(extra_env or {})},
    )
    for _ in range(50):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=0.2) as response:
                if response.read() == b"ready " + hashlib.sha256(SERVER.read_bytes()).hexdigest().encode() + b"\n":
                    return process, port
        except OSError:
            if process.poll() is not None:
                raise RuntimeError(process.stderr.read().decode())
            time.sleep(0.05)
    process.kill()
    process.wait(timeout=5)
    raise RuntimeError("Terminal server did not start")


class TerminalServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.process, cls.port = start_server()

    @classmethod
    def tearDownClass(cls):
        cls.process.terminate()
        cls.process.communicate(timeout=5)

    def test_input_output_and_resize(self):
        async def exercise():
            uri = f"ws://127.0.0.1:{self.port}/shell"
            async with websockets.connect(uri, origin=ORIGIN) as websocket:
                await websocket.send(json.dumps({"type": "resize", "cols": 80, "rows": 24}))
                await websocket.send(json.dumps({
                    "type": "init", "projectPath": str(SERVER.parent),
                    "cols": 80, "rows": 24,
                    "initialCommand": "stty size; IFS= read -r line; stty size; printf 'RESULT:%s\\n' \"$line\"",
                }))
                first = ""
                while "24 80" not in first:
                    first += json.loads(await asyncio.wait_for(websocket.recv(), 5))["data"]
                await websocket.send(json.dumps({"type": "resize", "cols": 100, "rows": 40}))
                await websocket.send(json.dumps({"type": "input", "data": "hello\n"}))
                output = ""
                while "RESULT:hello" not in output:
                    output += json.loads(await asyncio.wait_for(websocket.recv(), 5))["data"]
                self.assertIn("40 100", output)
        asyncio.run(exercise())

    def test_websocket_origin_and_endpoint_are_restricted(self):
        async def exercise():
            for path in ("/shell", "/open-url", "/thread-session"):
                uri = f"ws://127.0.0.1:{self.port}{path}"
                with self.assertRaises(websockets.exceptions.InvalidStatusCode):
                    async with websockets.connect(uri):
                        pass
                with self.assertRaises(websockets.exceptions.InvalidStatusCode):
                    async with websockets.connect(uri, origin="https://example.com"):
                        pass
            async with websockets.connect(f"ws://127.0.0.1:{self.port}/other", origin=ORIGIN) as websocket:
                with self.assertRaises(websockets.exceptions.ConnectionClosedError) as closed:
                    await websocket.recv()
                self.assertEqual(1008, closed.exception.code)
        asyncio.run(exercise())

    def test_browser_links_open_without_a_terminal_or_shell_interpretation(self):
        with tempfile.TemporaryDirectory() as directory:
            opened = Path(directory, "opened.jsonl")
            opener = Path(directory, "xdg-open")
            opener.write_text(
                "#!/usr/bin/python3\nimport json, os, sys\n"
                "with open(os.environ['TEST_BROWSER_LOG'], 'a') as output:\n"
                "    output.write(json.dumps(sys.argv[1:]) + '\\n')\n"
            )
            opener.chmod(0o700)
            process, port = start_server({
                "PATH": directory + os.pathsep + os.environ["PATH"],
                "TEST_BROWSER_LOG": str(opened),
            })
            urls = ["https://example.com/?value=$(printf+INJECTED)&other='quoted'", "http://example.com/"]
            try:
                async def exercise():
                    for url in urls:
                        async with websockets.connect(f"ws://127.0.0.1:{port}/open-url", origin=ORIGIN) as websocket:
                            await websocket.send(json.dumps({"url": url}))
                            await asyncio.wait_for(websocket.wait_closed(), 2)
                            self.assertEqual(1000, websocket.close_code)
                    for _ in range(100):
                        if opened.exists() and len(opened.read_text().splitlines()) == len(urls):
                            break
                        await asyncio.sleep(0.01)
                    self.assertCountEqual([json.loads(line) for line in opened.read_text().splitlines()], [[url] for url in urls])
                asyncio.run(exercise())
            finally:
                process.terminate()
                process.communicate(timeout=5)

    def test_browser_links_reject_invalid_payloads_and_non_web_schemes(self):
        async def exercise():
            messages = [
                "invalid JSON", "[]", json.dumps({"url": None}), json.dumps({"url": 42}),
                json.dumps({"url": "javascript:alert(1)"}), json.dumps({"url": "file:///tmp/test"}),
                json.dumps({"url": "https://"}), json.dumps({"url": "https://example.com/\ncommand"}),
            ]
            for message in messages:
                async with websockets.connect(f"ws://127.0.0.1:{self.port}/open-url", origin=ORIGIN) as websocket:
                    await websocket.send(message)
                    await asyncio.wait_for(websocket.wait_closed(), 2)
                    self.assertEqual(1008, websocket.close_code)
        asyncio.run(exercise())

    def test_thread_session_lookup_reports_where_the_session_of_a_thread_is_kept(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory, "home")
            remote_record = "22222222-2222-4222-8222-222222222222"
            hosts = home / ".config" / "conversation-history" / "hosts.json"
            hosts.parent.mkdir(parents=True)
            hosts.write_text(json.dumps({"hosts": [{"name": "other-machine", "ssh": "other-machine"},
                                                   {"name": socket.gethostname().split(".", 1)[0], "ssh": "local"}]}))
            fake_bin = Path(directory, "bin")
            fake_bin.mkdir()
            (fake_bin / "ssh").write_text(f"#!/bin/sh\necho {remote_record}\n")
            (fake_bin / "ssh").chmod(0o700)
            conversation = "19:alice@unq.gbl.spaces"
            thread_session.write_session(thread_session.session_path(home, "claude", conversation),
                                         "11111111-1111-4111-8111-111111111111")
            process, port = start_server({"HOME": str(home), "PATH": str(fake_bin) + os.pathsep + os.environ["PATH"]})
            try:
                async def lookup(provider, conversation):
                    async with websockets.connect(f"ws://127.0.0.1:{port}/thread-session", origin=ORIGIN) as websocket:
                        await websocket.send(json.dumps({"provider": provider, "conversation": conversation}))
                        return json.loads(await asyncio.wait_for(websocket.recv(), 10))

                self.assertEqual(asyncio.run(lookup("claude", conversation)),
                                 {"here": True, "elsewhere": ["other-machine"], "unreachable": []})
                self.assertEqual(asyncio.run(lookup("codex", "--new")),
                                 {"here": False, "elsewhere": ["other-machine"], "unreachable": []})
                self.assertEqual(sorted(path.parent.name for path in (home / ".cache").rglob("*") if path.is_file()), ["claude"])
            finally:
                process.terminate()
                process.communicate(timeout=5)

    def test_thread_session_lookup_rejects_invalid_requests(self):
        async def exercise():
            messages = [
                "invalid JSON", "[]", json.dumps({"provider": "bash", "conversation": "19:a@thread.v2"}),
                json.dumps({"provider": ["claude"], "conversation": "19:a@thread.v2"}),
                json.dumps({"provider": "claude", "conversation": None}),
                json.dumps({"provider": "claude", "conversation": ""}),
                json.dumps({"provider": "claude", "conversation": "19:a b@thread.v2"}),
                json.dumps({"provider": "claude", "conversation": "19:a@thread.v2\n"}),
                json.dumps({"provider": "claude", "conversation": "x" * 513}),
            ]
            for message in messages:
                async with websockets.connect(f"ws://127.0.0.1:{self.port}/thread-session", origin=ORIGIN) as websocket:
                    await websocket.send(message)
                    await asyncio.wait_for(websocket.wait_closed(), 2)
                    self.assertEqual(1008, websocket.close_code)
        asyncio.run(exercise())

    def test_invalid_initialization_is_rejected(self):
        async def exercise():
            async with websockets.connect(f"ws://127.0.0.1:{self.port}/shell", origin=ORIGIN) as websocket:
                await websocket.send(json.dumps({
                    "type": "init", "projectPath": str(SERVER.parent),
                    "cols": 0, "rows": 24, "initialCommand": "echo invalid",
                }))
                with self.assertRaises(websockets.exceptions.ConnectionClosedError) as closed:
                    await websocket.recv()
                self.assertEqual(1008, closed.exception.code)
        asyncio.run(exercise())

    def test_a_terminal_holds_no_other_terminal(self):
        async def exercise():
            async def open_terminal(command):
                websocket = await websockets.connect(f"ws://127.0.0.1:{self.port}/shell", origin=ORIGIN)
                await websocket.send(json.dumps({
                    "type": "init", "projectPath": str(SERVER.parent), "cols": 80, "rows": 24, "initialCommand": command,
                }))
                return websocket
            first = await open_terminal("exec sleep 60")
            second = await open_terminal("printf 'MASTERS:%s\\n' \"$(ls -l /proc/$$/fd | grep -c ptmx)\"; exec sleep 60")
            output = ""
            while "\r\n" not in output.partition("MASTERS:")[2]:
                output += json.loads(await asyncio.wait_for(second.recv(), 5))["data"]
            await first.close()
            await second.close()
            self.assertEqual("0", output.partition("MASTERS:")[2].split("\r\n", 1)[0])
        asyncio.run(exercise())

    def test_child_terminal_has_color_environment(self):
        async def exercise():
            async with websockets.connect(f"ws://127.0.0.1:{self.port}/shell", origin=ORIGIN) as websocket:
                await websocket.send(json.dumps({
                    "type": "init", "projectPath": str(SERVER.parent),
                    "cols": 80, "rows": 24,
                    "initialCommand": "printf 'COLOR:%s:%s:%s\\n' \"${NO_COLOR-unset}\" \"$TERM\" \"$COLORTERM\"",
                }))
                output = ""
                while "COLOR:unset:xterm-256color:truecolor" not in output:
                    output += json.loads(await asyncio.wait_for(websocket.recv(), 5))["data"]
                self.assertIn("COLOR:unset:xterm-256color:truecolor", output)
        asyncio.run(exercise())

    def test_shutdown_reaps_active_terminal(self):
        process, port = start_server()
        try:
            async def exercise():
                async with websockets.connect(f"ws://127.0.0.1:{port}/shell", origin=ORIGIN) as websocket:
                    await websocket.send(json.dumps({
                        "type": "init", "projectPath": str(SERVER.parent),
                        "cols": 80, "rows": 24,
                        "initialCommand": "printf 'PID:%s\\n' \"$$\"; exec sleep 60",
                    }))
                    output = ""
                    while "\r\n" not in output.partition("PID:")[2]:
                        output += json.loads(await asyncio.wait_for(websocket.recv(), 5))["data"]
                    child = int(output.partition("PID:")[2].split("\r\n", 1)[0])
                    process.terminate()
                    await asyncio.wait_for(websocket.wait_closed(), 5)
                    return child
            child = asyncio.run(exercise())
            process.wait(timeout=5)
            with self.assertRaises(ProcessLookupError):
                os.kill(child, 0)
        finally:
            if process.poll() is None:
                process.kill()
            process.communicate(timeout=5)


if __name__ == "__main__":
    unittest.main()
