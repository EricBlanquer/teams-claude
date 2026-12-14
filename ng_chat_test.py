import asyncio
import base64
import http.server
import json
import socket
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import websockets

import ng_chat


DOCUMENT = b"<!doctype html><title>NG</title>"
FRAMING_POLICY = "script-src 'self'; frame-ancestors 'self'; worker-src 'self' blob:"
STARTUP = ("Page.enable", "Fetch.enable", "Runtime.addBinding", "Target.setAutoAttach", "Runtime.evaluate")
ICON = "data:image/png;base64,iVBORw0KGgo="


class ChatServer(http.server.ThreadingHTTPServer):
    def __init__(self):
        super().__init__(("127.0.0.1", 0), ChatHandler)
        self.requests = []


class ChatHandler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.requests.append((self.path, dict(self.headers.items())))
        if self.path.startswith("/old"):
            self.send_response(302)
            self.send_header("Location", "/new")
            self.end_headers()
            return
        if self.path.startswith("/missing"):
            self.send_response(404)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"missing")
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(DOCUMENT)))
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Content-Security-Policy", FRAMING_POLICY)
        self.send_header("Set-Cookie", "X_BACKEND=1; Path=/; Secure")
        self.end_headers()
        self.wfile.write(DOCUMENT)

    def log_message(self, *arguments):
        pass


def unused_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


class NgChatTest(unittest.TestCase):
    def setUp(self):
        self.server = ChatServer()
        self.origin = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def test_the_chat_url_gets_a_path_and_a_lowercase_host_and_must_be_http(self):
        self.assertEqual(ng_chat.app_url("https://NG.Example.test"), "https://ng.example.test/")
        self.assertEqual(ng_chat.app_url("https://ng.example.test/app/?x=1#/chat"), "https://ng.example.test/app/?x=1#/chat")
        for invalid in ("ftp://ng.example.test/", "ng.example.test", "https:///"):
            with self.assertRaises(ValueError):
                ng_chat.app_url(invalid)

    def test_only_the_chat_page_is_its_entry_document(self):
        app = ng_chat.app_url("https://ng.example.test/")
        self.assertTrue(ng_chat.entry_document("https://ng.example.test/", app))
        self.assertTrue(ng_chat.entry_document("https://NG.example.test/?cc=1#/login", app))
        self.assertFalse(ng_chat.entry_document("https://ng.example.test/sso-gateway/google/login", app))
        self.assertFalse(ng_chat.entry_document("http://ng.example.test/", app))
        self.assertFalse(ng_chat.entry_document("https://other.example.test/", app))

    def test_the_headers_that_forbid_framing_are_removed_and_the_others_kept(self):
        headers = ng_chat.framable_headers([
            ("X-Frame-Options", "SAMEORIGIN"),
            ("Content-Security-Policy", FRAMING_POLICY),
            ("Content-Security-Policy", "frame-ancestors 'none'"),
            ("Content-Length", "33"),
            ("Transfer-Encoding", "chunked"),
            ("Set-Cookie", "X_BACKEND=1"),
            ("Cross-Origin-Resource-Policy", "cross-origin"),
        ])
        self.assertEqual(headers, [
            {"name": "Content-Security-Policy", "value": "script-src 'self'; worker-src 'self' blob:"},
            {"name": "Set-Cookie", "value": "X_BACKEND=1"},
            {"name": "Cross-Origin-Resource-Policy", "value": "cross-origin"},
            {"name": "content-security-policy", "value": "frame-ancestors 'self' https://teams.cloud.microsoft"},
        ])

    def test_the_document_is_fetched_without_cookies_redirects_or_compression(self):
        status, headers, body = ng_chat.fetch_document(self.origin + "/?cc=1", {
            "User-Agent": "TeamsforLinux",
            "Cookie": "SESSION=secret",
            "Accept-Encoding": "gzip, br",
        })
        self.assertEqual((status, body), (200, DOCUMENT))
        self.assertIn(("X-Frame-Options", "SAMEORIGIN"), headers)
        path, sent = self.server.requests[-1]
        self.assertEqual(path, "/?cc=1")
        self.assertEqual(sent["User-Agent"], "TeamsforLinux")
        self.assertNotIn("Cookie", sent)
        self.assertEqual(sent["Accept-Encoding"], "identity")
        status, headers, body = ng_chat.fetch_document(self.origin + "/old", {})
        self.assertEqual(status, 302)
        self.assertIn(("Location", "/new"), headers)
        self.assertEqual([request[0] for request in self.server.requests], ["/?cc=1", "/old"])
        self.assertEqual(ng_chat.fetch_document(self.origin + "/missing", {})[0::2], (404, b"missing"))

    def test_the_page_script_receives_the_chat_url_as_a_string(self):
        script = ng_chat.page_script("https://ng.example.test/?q='x'")
        self.assertIn("var APP_URL = \"https://ng.example.test/?q='x'\";", script)
        self.assertNotIn("__NG_CHAT_URL__", script)

    def serve_page(self, app, events):
        received = []

        async def page(websocket, path):
            async def answer(expected):
                method, response = expected if isinstance(expected, tuple) else (expected, {"result": {}})
                message = json.loads(await websocket.recv())
                received.append(message)
                self.assertEqual(message["method"], method)
                await websocket.send(json.dumps({"id": message["id"], **response}))

            for expected in STARTUP:
                await answer(expected)
            for event, expected in events:
                await websocket.send(json.dumps(event))
                for method in expected:
                    await answer(method)

        async def scenario():
            async with websockets.serve(page, "127.0.0.1", 0) as server:
                port = server.sockets[0].getsockname()[1]
                await asyncio.wait_for(ng_chat.run(f"ws://127.0.0.1:{port}", app), 10)

        asyncio.run(scenario())
        return received[len(STARTUP):], received[:len(STARTUP)]

    def frame_check(self, shown):
        return [
            ("DOM.getFrameOwner", {"result": {"backendNodeId": 7}}),
            ("DOM.resolveNode", {"result": {"object": {"objectId": "owner-1"}}}),
            ("Runtime.callFunctionOn", {"result": {"result": {"type": "boolean", "value": shown}}}),
            "Runtime.releaseObjectGroup",
        ]

    def test_the_chat_page_is_served_without_its_framing_restrictions_and_reinjected_after_reloads(self):
        app = ng_chat.app_url(self.origin + "/")
        paused = {"method": "Fetch.requestPaused", "params": {
            "requestId": "interception-1",
            "frameId": "chat-frame",
            "request": {"url": self.origin + "/", "headers": {"Cookie": "SESSION=secret"}},
        }}
        other = {"method": "Fetch.requestPaused", "params": {
            "requestId": "interception-2",
            "frameId": "chat-frame",
            "request": {"url": self.origin + "/sso-gateway/google/login", "headers": {}},
        }}
        reload = {"method": "Page.loadEventFired", "params": {}}
        received, startup = self.serve_page(app, [
            (paused, self.frame_check(True) + ["Fetch.fulfillRequest", "Runtime.evaluate"]),
            (other, ["Fetch.continueRequest"]),
            (reload, ["Runtime.evaluate"]),
        ])
        enable = startup[1]["params"]["patterns"]
        self.assertEqual(enable, [{"urlPattern": self.origin + "/*", "resourceType": "Document", "requestStage": "Request"}])
        self.assertIn(json.dumps(app), startup[4]["params"]["expression"])
        self.assertEqual(received[0]["params"], {"frameId": "chat-frame"})
        self.assertEqual(received[1]["params"], {"backendNodeId": 7, "objectGroup": "teams-ng-chat-frame-owner-interception-1"})
        self.assertEqual(received[2]["params"]["objectId"], "owner-1")
        self.assertEqual(received[2]["params"]["functionDeclaration"], ng_chat.CHAT_FRAME_CHECK)
        self.assertEqual(received[3]["params"], {"objectGroup": "teams-ng-chat-frame-owner-interception-1"})
        fulfill = received[4]["params"]
        self.assertEqual(fulfill["requestId"], "interception-1")
        self.assertEqual(fulfill["responseCode"], 200)
        self.assertEqual(base64.b64decode(fulfill["body"]), DOCUMENT)
        names = [header["name"].lower() for header in fulfill["responseHeaders"]]
        self.assertNotIn("x-frame-options", names)
        self.assertNotIn("content-length", names)
        self.assertIn({"name": "Content-Security-Policy", "value": "script-src 'self'; worker-src 'self' blob:"}, fulfill["responseHeaders"])
        self.assertIn({"name": "content-security-policy", "value": ng_chat.CHAT_FRAMING_POLICY}, fulfill["responseHeaders"])
        self.assertIn("loadError(null)", received[5]["params"]["expression"])
        self.assertEqual(received[6]["params"], {"requestId": "interception-2"})
        self.assertEqual(received[7]["params"]["expression"], startup[4]["params"]["expression"])

    def test_the_chat_page_keeps_its_framing_restrictions_in_any_other_frame(self):
        app = ng_chat.app_url(self.origin + "/")

        def paused(request_id):
            return {"method": "Fetch.requestPaused", "params": {
                "requestId": request_id,
                "frameId": "other-frame",
                "request": {"url": self.origin + "/", "headers": {}},
            }}

        unowned = [("DOM.getFrameOwner", {"error": {"code": -32000, "message": "Frame with the given id does not belong to the target."}}), "Runtime.releaseObjectGroup"]
        received, _ = self.serve_page(app, [
            (paused("interception-1"), self.frame_check(False) + ["Fetch.continueRequest"]),
            (paused("interception-2"), unowned + ["Fetch.continueRequest"]),
        ])
        self.assertEqual(received[4]["params"], {"requestId": "interception-1"})
        self.assertEqual(received[5]["params"], {"frameId": "other-frame"})
        self.assertEqual(received[6]["params"], {"objectGroup": "teams-ng-chat-frame-owner-interception-2"})
        self.assertEqual(received[7]["params"], {"requestId": "interception-2"})
        self.assertEqual(len(self.server.requests), 0)

    def test_a_chat_page_that_cannot_be_reached_fails_its_load_instead_of_staying_paused(self):
        origin = f"http://127.0.0.1:{unused_port()}"
        paused = {"method": "Fetch.requestPaused", "params": {"requestId": "interception-1", "frameId": "chat-frame", "request": {"url": origin + "/", "headers": {}}}}
        received, _ = self.serve_page(ng_chat.app_url(origin), [(paused, self.frame_check(True) + ["Fetch.failRequest", "Runtime.evaluate"])])
        self.assertEqual(received[4]["params"], {"requestId": "interception-1", "errorReason": "ConnectionFailed"})
        self.assertIn('loadError("Connection failed")', received[5]["params"]["expression"])

    def test_http_errors_are_reported_to_the_ng_view_and_a_success_clears_them(self):
        for path, error in (("/missing", '"HTTP 404"'), ("/", "null")):
            app = self.origin + path
            paused = {"method": "Fetch.requestPaused", "params": {
                "requestId": "load", "frameId": "chat-frame", "request": {"url": app, "headers": {}},
            }}
            received, _ = self.serve_page(app, [(paused, self.frame_check(True) + ["Fetch.fulfillRequest", "Runtime.evaluate"])])
            self.assertIn(f"loadError({error})", received[5]["params"]["expression"])

    def test_opening_a_window_uses_only_the_configured_url_and_reports_the_result(self):
        for opened in (True, False):
            with mock.patch("ng_chat.open_browser_window", return_value=opened) as browser:
                received, _ = self.serve_page(self.origin + "/", [
                    (self.binding(ng_chat.REQUEST_BINDING, {"openWindow": True, "url": "https://untrusted.test/"}), ["Runtime.evaluate"]),
                    (self.binding(ng_chat.REQUEST_BINDING, {"openWindow": True}, "other-frame"), []),
                ])
                browser.assert_called_once_with(self.origin + "/")
                self.assertIn(f"windowOpened({json.dumps(opened)})", received[0]["params"]["expression"])

    def test_a_browser_launch_error_is_reported_without_stopping_the_chat(self):
        with mock.patch("ng_chat.open_browser_window", side_effect=OSError("No browser")):
            received, _ = self.serve_page(self.origin + "/", [
                (self.binding(ng_chat.REQUEST_BINDING, {"openWindow": True}), ["Runtime.evaluate"]),
            ])
        self.assertIn("windowOpened(false)", received[0]["params"]["expression"])

    def test_a_browser_with_native_window_support_is_used_directly(self):
        browser = mock.Mock()
        with mock.patch("ng_chat.webbrowser.get", return_value=browser):
            ng_chat.open_browser_window(self.origin)
        browser.open.assert_called_once_with(self.origin, new=1)

    def test_a_custom_default_browser_entry_opens_a_window_instead_of_an_xdg_open_tab(self):
        for executable, flag in (("/usr/lib/firefox/firefox-bin", "-new-window"), ("/usr/bin/chromium", "--new-window")):
            with tempfile.TemporaryDirectory() as directory:
                applications = Path(directory) / "applications"
                applications.mkdir()
                desktop = "userapp-browser.desktop"
                (applications / desktop).write_text(f'[Desktop Entry]\nExec={executable} --profile "Profile One" %u\n', encoding="utf-8")
                result = subprocess.CompletedProcess([], 0, stdout=desktop + "\n")
                generic = ng_chat.webbrowser.BackgroundBrowser("xdg-open")
                with mock.patch.dict(ng_chat.os.environ, {"XDG_DATA_HOME": directory}), \
                        mock.patch("ng_chat.webbrowser.get", return_value=generic), \
                        mock.patch("ng_chat.subprocess.run", return_value=result), \
                        mock.patch.object(ng_chat.webbrowser.UnixBrowser, "_invoke", return_value=True) as launch:
                    self.assertTrue(ng_chat.open_browser_window(self.origin))
                self.assertEqual(launch.call_args.args[0], ["--profile", "Profile One", flag, self.origin])

    def attach(self, session, target, url="", waiting=True, kind=ng_chat.FRAME_TYPE):
        return {"method": "Target.attachedToTarget", "params": {
            "sessionId": session,
            "targetInfo": {"targetId": target, "type": kind, "url": url},
            "waitingForDebugger": waiting,
        }}

    def info(self, target, url, kind=ng_chat.FRAME_TYPE):
        return {"method": "Target.targetInfoChanged", "params": {"targetInfo": {"targetId": target, "type": kind, "url": url}}}

    def context(self, session, frame, context_id, origin, default=True):
        return {"method": "Runtime.executionContextCreated", "sessionId": session, "params": {"context": {
            "id": context_id, "origin": origin, "name": "", "auxData": {"isDefault": default, "type": "default", "frameId": frame},
        }}}

    def binding(self, name, payload, session=None, context=None):
        event = {"method": "Runtime.bindingCalled", "params": {"name": name, "payload": json.dumps(payload)}}
        if session:
            event["sessionId"] = session
        if context is not None:
            event["params"]["executionContextId"] = context
        return event

    def shown(self, value):
        return f"window.__teamsNgChatSetShown && window.__teamsNgChatSetShown({json.dumps(value)})"

    def test_every_new_frame_gets_the_watcher_before_it_runs_and_only_the_chat_frame_reaches_teams(self):
        app = ng_chat.app_url(self.origin + "/")
        prepare = ["Page.enable", "Runtime.enable", "Runtime.addBinding", "Page.addScriptToEvaluateOnNewDocument", "Runtime.runIfWaitingForDebugger"]
        state = {"kind": "state", "unread": 2, "uncounted": False, "title": "ngIstra - Conversations"}
        received, startup = self.serve_page(app, [
            (self.attach("calendar-session", "calendar"), prepare),
            (self.context("calendar-session", "calendar", 5, "https://outlook.office.com"), []),
            (self.info("calendar", "https://outlook.office.com/hosted/calendar/view/week"), ["Runtime.removeBinding", "Runtime.disable", "Page.disable"]),
            (self.info("calendar", "https://outlook.office.com/hosted/calendar/view/day"), []),
            (self.attach("chat-session", "chat"), prepare),
            (self.context("chat-session", "chat", 12, self.origin), []),
            (self.binding(ng_chat.REPORT_BINDING, {"kind": "ready"}, "chat-session", 12), ["Runtime.evaluate"]),
            (self.info("chat", self.origin + "/"), []),
            (self.info("chat", self.origin + "/#/activity/lg"), []),
            ({"method": "Page.loadEventFired", "sessionId": "chat-session", "params": {}}, []),
            (self.binding(ng_chat.REPORT_BINDING, state, "calendar-session", 5), []),
            (self.binding(ng_chat.REPORT_BINDING, state, "chat-session", 13), []),
            (self.binding(ng_chat.REPORT_BINDING, state, "chat-session", 12), ["Runtime.evaluate"]),
        ])
        self.assertEqual(startup[2]["params"], {"name": ng_chat.REQUEST_BINDING})
        self.assertEqual(startup[3]["params"], {
            "autoAttach": True,
            "waitForDebuggerOnStart": True,
            "flatten": True,
            "filter": ng_chat.EVERY_TARGET,
        })
        self.assertEqual([message["sessionId"] for message in received[:14]], ["calendar-session"] * 8 + ["chat-session"] * 6)
        self.assertEqual(received[5]["params"], {"name": ng_chat.REPORT_BINDING})
        self.assertEqual(received[10]["params"], {"name": ng_chat.REPORT_BINDING})
        self.assertEqual(received[11]["params"], {"source": ng_chat.frame_script(app)})
        self.assertEqual(received[13]["params"], {"expression": self.shown(False), "contextId": 12})
        self.assertNotIn("sessionId", received[14])
        self.assertEqual(received[14]["params"]["expression"],
                         'window.__teamsNgChat && window.__teamsNgChat.update({"unread": 2, "uncounted": false, "title": "ngIstra - Conversations"})')

    def test_a_worker_or_worklet_paused_at_its_start_runs_and_is_left_alone(self):
        app = ng_chat.app_url(self.origin + "/")
        running = ["Page.enable", "Runtime.enable", "Runtime.addBinding", "Page.addScriptToEvaluateOnNewDocument", "Runtime.evaluate"]
        received, _ = self.serve_page(app, [
            (self.attach("call-session", "call", ng_chat.TEAMS_ORIGIN + "/v2/worker/webrtc.js", kind="worker"), ["Runtime.runIfWaitingForDebugger", "Target.detachFromTarget"]),
            (self.attach("audio-session", "audio", ng_chat.TEAMS_ORIGIN + "/", False, kind="worklet"), ["Target.detachFromTarget"]),
            (self.info("call", self.origin + "/", kind="worker"), []),
            ({"method": "Target.detachedFromTarget", "params": {"sessionId": "call-session"}}, []),
            (self.attach("chat-session", "chat", self.origin + "/", False), running),
        ])
        self.assertEqual(received[0]["sessionId"], "call-session")
        self.assertEqual(received[1]["params"], {"sessionId": "call-session"})
        self.assertNotIn("sessionId", received[1])
        self.assertEqual(received[2]["params"], {"sessionId": "audio-session"})
        self.assertEqual([message["sessionId"] for message in received[3:]], ["chat-session"] * 5)

    def test_only_the_main_chat_context_of_the_chat_frame_reaches_teams(self):
        app = ng_chat.app_url(self.origin + "/")
        state = {"kind": "state", "unread": 1, "title": "NG"}
        running = ["Page.enable", "Runtime.enable", "Runtime.addBinding", "Page.addScriptToEvaluateOnNewDocument", "Runtime.evaluate"]
        received, _ = self.serve_page(app, [
            (self.attach("chat-session", "chat", self.origin + "/", False), running),
            (self.context("chat-session", "child-frame", 20, self.origin), []),
            (self.context("chat-session", "chat", 21, self.origin, default=False), []),
            (self.context("chat-session", "chat", 22, "https://other.centile.net"), []),
            (self.binding(ng_chat.REPORT_BINDING, state, "chat-session", 20), []),
            (self.binding(ng_chat.REPORT_BINDING, state, "chat-session", 21), []),
            (self.binding(ng_chat.REPORT_BINDING, state, "chat-session", 22), []),
            (self.binding(ng_chat.REPORT_BINDING, state, "chat-session"), []),
            (self.context("chat-session", "chat", 23, self.origin), []),
            (self.binding(ng_chat.REPORT_BINDING, state, "chat-session", 23), ["Runtime.evaluate"]),
            ({"method": "Runtime.executionContextDestroyed", "sessionId": "chat-session", "params": {"executionContextId": 23}}, []),
            (self.binding(ng_chat.REPORT_BINDING, state, "chat-session", 23), []),
            (self.context("chat-session", "chat", 24, self.origin), []),
            ({"method": "Runtime.executionContextsCleared", "sessionId": "chat-session", "params": {}}, []),
            (self.binding(ng_chat.REPORT_BINDING, state, "chat-session", 24), []),
            ({"method": "Page.loadEventFired", "params": {}}, ["Runtime.evaluate"]),
        ])
        self.assertEqual(received[4]["params"], {"expression": ng_chat.frame_script(app)})
        self.assertEqual(received[4]["sessionId"], "chat-session")
        self.assertIn("update", received[5]["params"]["expression"])
        self.assertIn("installNgChat", received[6]["params"]["expression"])

    def test_a_chat_frame_that_leaves_the_chat_loses_its_binding_and_gets_it_back_on_return(self):
        app = ng_chat.app_url(self.origin + "/")
        running = ["Page.enable", "Runtime.enable", "Runtime.addBinding", "Page.addScriptToEvaluateOnNewDocument", "Runtime.evaluate"]
        notification = {"kind": "notify", "id": 1, "title": "Spoofed"}
        received, _ = self.serve_page(app, [
            (self.attach("chat-session", "chat", self.origin + "/", False), running),
            (self.context("chat-session", "chat", 12, self.origin), []),
            (self.info("chat", "https://elsewhere.example.test/"), ["Runtime.removeBinding", "Runtime.disable", "Page.disable"]),
            (self.context("chat-session", "chat", 13, "https://elsewhere.example.test"), []),
            (self.binding(ng_chat.REPORT_BINDING, notification, "chat-session", 12), []),
            (self.binding(ng_chat.REPORT_BINDING, notification, "chat-session", 13), []),
            (self.binding(ng_chat.REQUEST_BINDING, {"shown": True}), []),
            (self.info("chat", self.origin + "/"), running),
            (self.context("chat-session", "chat", 14, self.origin), []),
            (self.binding(ng_chat.REPORT_BINDING, {"kind": "ready"}, "chat-session", 14), ["Runtime.evaluate"]),
        ])
        self.assertEqual(received[5]["params"], {"name": ng_chat.REPORT_BINDING})
        self.assertEqual(received[13]["params"], {"expression": self.shown(True), "contextId": 14})

    def test_the_frame_script_only_watches_the_chat_origin(self):
        script = ng_chat.frame_script(ng_chat.app_url("https://NG.example.test:8443/app/"))
        self.assertIn('var CHAT_ORIGIN = "https://ng.example.test:8443";', script)
        self.assertNotIn("__NG_CHAT_ORIGIN__", script)

    def test_the_chat_notifications_reach_teams_and_a_clicked_one_shows_its_conversation_in_the_chat(self):
        app = ng_chat.app_url(self.origin + "/")
        notification = {"kind": "notify", "id": 3, "title": "Nicolas Coevoet", "body": "hello", "icon": ICON, "tag": "conversation-723", "conversation": "723"}
        received, _ = self.serve_page(app, [
            (self.attach("chat-session", "chat", self.origin + "/", False), ["Page.enable", "Runtime.enable", "Runtime.addBinding", "Page.addScriptToEvaluateOnNewDocument", "Runtime.evaluate"]),
            (self.context("chat-session", "chat", 12, self.origin), []),
            (self.binding(ng_chat.REPORT_BINDING, notification, "chat-session", 12), ["Runtime.evaluate"]),
            (self.binding(ng_chat.REPORT_BINDING, {"kind": "close", "id": 3}, "chat-session", 12), ["Runtime.evaluate"]),
            (self.binding(ng_chat.REQUEST_BINDING, {"conversation": "723"}, "chat-session"), []),
            (self.binding(ng_chat.REQUEST_BINDING, {"conversation": "723"}), ["Runtime.evaluate"]),
            ({"method": "Target.detachedFromTarget", "params": {"sessionId": "chat-session"}}, []),
            (self.binding(ng_chat.REQUEST_BINDING, {"conversation": "723"}), []),
            (self.binding(ng_chat.REPORT_BINDING, {"kind": "close", "id": 3}, "chat-session", 12), []),
            ({"method": "Page.loadEventFired", "params": {}}, ["Runtime.evaluate"]),
        ])
        notify = received[5]["params"]["expression"]
        prefix = "window.__teamsNgChat && window.__teamsNgChat.notify("
        self.assertTrue(notify.startswith(prefix) and notify.endswith(")"), notify)
        shown = json.loads(notify[len(prefix):-1])
        self.assertEqual(shown, {key: value for key, value in notification.items() if key != "kind"})
        self.assertEqual(received[6]["params"]["expression"], "window.__teamsNgChat && window.__teamsNgChat.closeNotification(3)")
        self.assertEqual(received[7]["sessionId"], "chat-session")
        self.assertEqual(received[7]["params"], {
            "expression": 'window.__teamsNgChatShowConversation && window.__teamsNgChatShowConversation("723")',
            "contextId": 12,
        })
        self.assertIn("installNgChat", received[8]["params"]["expression"])

    def test_a_frame_gone_during_a_call_is_not_reported_as_a_failure(self):
        async def fail(error):
            raise error

        async def scenario():
            for error in (ng_chat.CdpError("Session with given id not found.", -32001), ng_chat.CdpError("Not allowed", -32000), ValueError("Unknown chat report")):
                task = ng_chat.keep_in_background(fail(error))
                await asyncio.gather(task, return_exceptions=True)
                await asyncio.sleep(0)

        with mock.patch.object(ng_chat, "log") as log:
            asyncio.run(scenario())
        self.assertEqual([call.args[0] for call in log.call_args_list], [
            "Failed: CdpError('Not allowed (-32000)')",
            "Failed: ValueError('Unknown chat report')",
        ])

    def test_only_valid_chat_reports_reach_teams(self):
        report = ng_chat.chat_report
        self.assertEqual(report('{"kind": "state", "unread": 3, "uncounted": false, "title": "NG"}'), ("update", {"unread": 3, "uncounted": False, "title": "NG"}))
        self.assertEqual(report('{"kind": "state", "unread": null, "uncounted": true, "title": "' + "x" * 300 + '"}'),
                         ("update", {"unread": None, "uncounted": True, "title": "x" * 200}))
        for unread in ('"3"', "-1", "true", "100000"):
            self.assertEqual(report('{"kind": "state", "unread": ' + unread + ', "uncounted": 1, "title": 4}'), ("update", {"unread": None, "uncounted": False, "title": None}))
        self.assertEqual(report('{"kind": "close", "id": 4}'), ("closeNotification", 4))
        self.assertEqual(report('{"kind": "ready"}'), (None, None))
        notification = {"kind": "notify", "id": 1, "title": "Incoming call\rAlice", "body": "b" * 1200, "icon": ICON, "tag": "t", "conversation": "723"}
        self.assertEqual(report(json.dumps(notification)), ("notify", {
            "id": 1, "title": "Incoming call\rAlice", "body": "b" * 1000, "icon": ICON, "tag": "t", "conversation": "723",
        }))
        for icon in ("https://ng.example.test/avatar.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64," + "A" * ng_chat.MAX_ICON_LENGTH):
            self.assertEqual(report(json.dumps(notification | {"icon": icon}))[1]["icon"], "")
        for conversation in ("72 3", "x" * 65, 723, "<b>"):
            self.assertIsNone(report(json.dumps(notification | {"conversation": conversation}))[1]["conversation"])
        self.assertEqual(report(json.dumps({"kind": "notify", "id": 2, "title": "T"})), ("notify", {
            "id": 2, "title": "T", "body": "", "icon": "", "tag": "", "conversation": None,
        }))
        for invalid in ("[1]", "not json", '{"kind": "other"}', '{"unread": 1}', '{"kind": "close"}', '{"kind": "close", "id": -1}',
                        '{"kind": "notify", "id": 1}', '{"kind": "notify", "id": 1, "title": ""}', '{"kind": "notify", "title": "T"}'):
            with self.assertRaises(ValueError, msg=invalid):
                report(invalid)

    def test_the_chat_knows_whether_teams_shows_it_even_when_it_loads_again(self):
        app = ng_chat.app_url(self.origin + "/")
        running = ["Page.enable", "Runtime.enable", "Runtime.addBinding", "Page.addScriptToEvaluateOnNewDocument", "Runtime.evaluate"]
        received, _ = self.serve_page(app, [
            (self.binding(ng_chat.REQUEST_BINDING, {"shown": True}), []),
            ({"method": "Page.loadEventFired", "params": {}}, ["Runtime.evaluate"]),
            (self.attach("chat-session", "chat", self.origin + "/", False), running),
            (self.context("chat-session", "chat", 12, self.origin), []),
            (self.binding(ng_chat.REPORT_BINDING, {"kind": "ready"}, "chat-session", 12), ["Runtime.evaluate"]),
            (self.binding(ng_chat.REQUEST_BINDING, {"shown": False}), ["Runtime.evaluate"]),
            (self.context("chat-session", "chat", 15, self.origin), []),
            (self.binding(ng_chat.REPORT_BINDING, {"kind": "ready"}, "chat-session", 15), ["Runtime.evaluate"]),
            (self.binding(ng_chat.REPORT_BINDING, {"kind": "ready"}, "unknown-session", 12), []),
            (self.binding(ng_chat.REQUEST_BINDING, {"shown": "yes"}), []),
            ({"method": "Page.loadEventFired", "params": {}}, ["Runtime.evaluate"]),
        ])
        self.assertEqual([message["params"] for message in received[6:9]], [
            {"expression": self.shown(True), "contextId": 12},
            {"expression": self.shown(False), "contextId": 12},
            {"expression": self.shown(False), "contextId": 15},
        ])
        self.assertEqual([message["sessionId"] for message in received[6:9]], ["chat-session"] * 3)

    def test_only_a_valid_request_of_the_teams_page_reaches_the_chat(self):
        self.assertEqual(ng_chat.page_request('{"conversation": "723"}'), (ng_chat.SHOW_CONVERSATION, "723"))
        self.assertEqual(ng_chat.page_request('{"shown": true}'), (ng_chat.SET_SHOWN, True))
        self.assertEqual(ng_chat.page_request('{"openWindow": true}'), (ng_chat.OPEN_WINDOW, True))
        for invalid in ('{"conversation": "7 23"}', '{"conversation": 723}', '{"shown": 1}', '{"openWindow": 1}', '{"openWindow": false}', "[]", "{}", "nope"):
            with self.assertRaises(ValueError, msg=invalid):
                ng_chat.page_request(invalid)

if __name__ == "__main__":
    unittest.main()
