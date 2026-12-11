import asyncio
import base64
import http.server
import json
import socket
import threading
import unittest

import websockets

import ng_chat


DOCUMENT = b"<!doctype html><title>NG</title>"
FRAMING_POLICY = "script-src 'self'; frame-ancestors 'self'; worker-src 'self' blob:"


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

            for expected in ("Page.enable", "Fetch.enable", "Target.setAutoAttach", "Runtime.evaluate"):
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
        return received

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
        received = self.serve_page(app, [
            (paused, self.frame_check(True) + ["Fetch.fulfillRequest"]),
            (other, ["Fetch.continueRequest"]),
            (reload, ["Runtime.evaluate"]),
        ])
        enable = received[1]["params"]["patterns"]
        self.assertEqual(enable, [{"urlPattern": self.origin + "/*", "resourceType": "Document", "requestStage": "Request"}])
        self.assertIn(json.dumps(app), received[3]["params"]["expression"])
        self.assertEqual(received[4]["params"], {"frameId": "chat-frame"})
        self.assertEqual(received[5]["params"], {"backendNodeId": 7, "objectGroup": "teams-ng-chat-frame-owner-interception-1"})
        self.assertEqual(received[6]["params"]["objectId"], "owner-1")
        self.assertEqual(received[6]["params"]["functionDeclaration"], ng_chat.CHAT_FRAME_CHECK)
        self.assertEqual(received[7]["params"], {"objectGroup": "teams-ng-chat-frame-owner-interception-1"})
        fulfill = received[8]["params"]
        self.assertEqual(fulfill["requestId"], "interception-1")
        self.assertEqual(fulfill["responseCode"], 200)
        self.assertEqual(base64.b64decode(fulfill["body"]), DOCUMENT)
        names = [header["name"].lower() for header in fulfill["responseHeaders"]]
        self.assertNotIn("x-frame-options", names)
        self.assertNotIn("content-length", names)
        self.assertIn({"name": "Content-Security-Policy", "value": "script-src 'self'; worker-src 'self' blob:"}, fulfill["responseHeaders"])
        self.assertIn({"name": "content-security-policy", "value": ng_chat.CHAT_FRAMING_POLICY}, fulfill["responseHeaders"])
        self.assertEqual(received[9]["params"], {"requestId": "interception-2"})
        self.assertEqual(received[10]["params"]["expression"], received[3]["params"]["expression"])

    def test_the_chat_page_keeps_its_framing_restrictions_in_any_other_frame(self):
        app = ng_chat.app_url(self.origin + "/")

        def paused(request_id):
            return {"method": "Fetch.requestPaused", "params": {
                "requestId": request_id,
                "frameId": "other-frame",
                "request": {"url": self.origin + "/", "headers": {}},
            }}

        unowned = [("DOM.getFrameOwner", {"error": {"code": -32000, "message": "Frame with the given id does not belong to the target."}}), "Runtime.releaseObjectGroup"]
        received = self.serve_page(app, [
            (paused("interception-1"), self.frame_check(False) + ["Fetch.continueRequest"]),
            (paused("interception-2"), unowned + ["Fetch.continueRequest"]),
        ])
        self.assertEqual(received[8]["params"], {"requestId": "interception-1"})
        self.assertEqual(received[9]["params"], {"frameId": "other-frame"})
        self.assertEqual(received[10]["params"], {"objectGroup": "teams-ng-chat-frame-owner-interception-2"})
        self.assertEqual(received[11]["params"], {"requestId": "interception-2"})
        self.assertEqual(len(self.server.requests), 0)

    def test_a_chat_page_that_cannot_be_reached_fails_its_load_instead_of_staying_paused(self):
        origin = f"http://127.0.0.1:{unused_port()}"
        paused = {"method": "Fetch.requestPaused", "params": {"requestId": "interception-1", "frameId": "chat-frame", "request": {"url": origin + "/", "headers": {}}}}
        received = self.serve_page(ng_chat.app_url(origin), [(paused, self.frame_check(True) + ["Fetch.failRequest"])])
        self.assertEqual(received[8]["params"], {"requestId": "interception-1", "errorReason": "ConnectionFailed"})

    def test_the_chat_frame_reports_its_unread_count_and_title_to_teams(self):
        app = ng_chat.app_url(self.origin + "/")
        chat = {"method": "Target.attachedToTarget", "params": {
            "sessionId": "frame-session",
            "targetInfo": {"type": "iframe", "url": self.origin + "/#/activity/lg/723"},
        }}
        calendar = {"method": "Target.attachedToTarget", "params": {
            "sessionId": "calendar-session",
            "targetInfo": {"type": "iframe", "url": "https://outlook.office.com/hosted/calendar/view/week"},
        }}
        state = {"method": "Runtime.bindingCalled", "sessionId": "frame-session", "params": {
            "name": ng_chat.STATE_BINDING,
            "payload": json.dumps({"unread": 2, "title": "ngIstra - Conversations"}),
        }}
        received = self.serve_page(app, [
            (calendar, []),
            (chat, ["Runtime.addBinding", "Page.addScriptToEvaluateOnNewDocument", "Runtime.evaluate"]),
            (state, ["Runtime.evaluate"]),
        ])
        self.assertEqual(received[2]["params"]["filter"], [{"type": "iframe"}, {"exclude": True}])
        watch = received[4:7]
        self.assertEqual([message.get("sessionId") for message in watch], ["frame-session"] * 3)
        self.assertEqual(watch[0]["params"], {"name": ng_chat.STATE_BINDING})
        frame_script = ng_chat.FRAME_SCRIPT.read_text(encoding="utf-8")
        self.assertEqual(watch[1]["params"], {"source": frame_script})
        self.assertEqual(watch[2]["params"], {"expression": frame_script})
        self.assertNotIn("sessionId", received[7])
        self.assertEqual(received[7]["params"]["expression"],
                         'window.__teamsNgChat && window.__teamsNgChat.update({"unread": 2, "title": "ngIstra - Conversations"})')

    def test_only_a_valid_unread_count_and_title_reach_teams(self):
        self.assertEqual(ng_chat.chat_state('{"unread": 3, "title": "NG"}'), {"unread": 3, "title": "NG"})
        self.assertEqual(ng_chat.chat_state('{"unread": null, "title": "' + "x" * 300 + '"}'), {"unread": None, "title": "x" * 200})
        self.assertEqual(ng_chat.chat_state('{"unread": "3", "title": 4}'), {"unread": None, "title": None})
        self.assertEqual(ng_chat.chat_state('{"unread": -1}'), {"unread": None, "title": None})
        self.assertEqual(ng_chat.chat_state('{"unread": true}'), {"unread": None, "title": None})
        for invalid in ("[1]", "not json"):
            with self.assertRaises(ValueError):
                ng_chat.chat_state(invalid)


if __name__ == "__main__":
    unittest.main()
