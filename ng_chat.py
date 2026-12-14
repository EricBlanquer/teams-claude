#!/usr/bin/env python3

import argparse
import asyncio
import base64
import configparser
import contextlib
import http.client
import json
import os
import re
import shlex
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from urllib.parse import urlsplit

import websockets


DEFAULT_URL = "https://myistrang.moon.centile.net/"
URL_VARIABLE = "TEAMS_CLAUDE_NG_URL"
DEBUG_PORT = 9333
PAGE_SCRIPT = Path(__file__).with_name("ng_chat.js")
FRAME_SCRIPT = Path(__file__).with_name("ng_chat_frame.js")
REPORT_BINDING = "__teamsNgChatReport"
REQUEST_BINDING = "__teamsNgChatRequest"
SHOW_CONVERSATION = "__teamsNgChatShowConversation"
SET_SHOWN = "__teamsNgChatSetShown"
OPEN_WINDOW = "openWindow"
FIREFOX_EXECUTABLES = {"firefox", "firefox-bin", "firefox-esr", "librewolf"}
CHROME_EXECUTABLES = {"google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser", "microsoft-edge", "vivaldi"}
DESKTOP_URL_FIELDS = {"%u", "%U", "%f", "%F"}
MAX_TITLE_LENGTH = 200
MAX_BODY_LENGTH = 1000
MAX_TAG_LENGTH = 100
MAX_ICON_LENGTH = 512 * 1024
MAX_UNREAD = 100000
MAX_NOTIFICATION_ID = 2 ** 31
ICON_PREFIXES = tuple(f"data:image/{kind};base64," for kind in ("png", "jpeg", "gif", "webp"))
CONVERSATION_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
URL_PLACEHOLDER = "'__NG_CHAT_URL__'"
ORIGIN_PLACEHOLDER = "'__NG_CHAT_ORIGIN__'"
TEAMS_HOST = "teams.cloud.microsoft"
TEAMS_ORIGIN = "https://" + TEAMS_HOST
PAGE_WAIT_SECONDS = 600
PAGE_POLL_SECONDS = 1
FETCH_TIMEOUT_SECONDS = 15
MAX_MESSAGE_SIZE = 64 * 1024 * 1024
FRAME_BLOCKING_HEADER = "x-frame-options"
CONTENT_SECURITY_POLICY = "content-security-policy"
FRAME_ANCESTORS = "frame-ancestors"
CHAT_FRAMING_POLICY = f"{FRAME_ANCESTORS} 'self' {TEAMS_ORIGIN}"
FRAME_OWNER_GROUP = "teams-ng-chat-frame-owner"
CHAT_FRAME_CHECK = "function() { return Boolean(window.__teamsNgChat && window.__teamsNgChat.ownsFrame(this)); }"
UNFORWARDED_RESPONSE_HEADERS = {"content-length", "content-encoding", "transfer-encoding", "connection", "keep-alive"}
UNFORWARDED_REQUEST_HEADERS = {"cookie", "accept-encoding", "host", "connection"}
FAILED_LOAD_REASON = "ConnectionFailed"
GONE_SESSION_CODE = -32001
PAGE_EVENTS = {"Fetch.requestPaused", "Page.loadEventFired"}
FRAME_DOMAINS_ENABLE = ("Page.enable", "Runtime.enable")
FRAME_DOMAINS_DISABLE = ("Runtime.disable", "Page.disable")
FRAME_TYPE = "iframe"
EVERY_TARGET = [{}]
BACKGROUND_TASKS = set()


class CdpError(Exception):
    def __init__(self, message, code):
        super().__init__(f"{message} ({code})")
        self.code = code


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def log(message):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), message, flush=True)


def app_url(value):
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError(f"Invalid myIstra NG URL: {value!r}")
    return parts._replace(netloc=parts.netloc.lower(), path=parts.path or "/").geturl()


def origin(url):
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}"


def entry_document(url, app):
    request = urlsplit(url)
    entry = urlsplit(app)
    return (request.scheme, request.netloc.lower(), request.path or "/") == (entry.scheme, entry.netloc, entry.path)


def framable_policy(policy):
    directives = [directive.strip() for directive in policy.split(";")]
    return "; ".join(directive for directive in directives if directive and directive.split()[0].lower() != FRAME_ANCESTORS)


def framable_headers(headers):
    kept = []
    for name, value in headers:
        lowered = name.lower()
        if lowered == FRAME_BLOCKING_HEADER or lowered in UNFORWARDED_RESPONSE_HEADERS:
            continue
        if lowered == CONTENT_SECURITY_POLICY:
            value = framable_policy(value)
            if not value:
                continue
        kept.append({"name": name, "value": value})
    kept.append({"name": CONTENT_SECURITY_POLICY, "value": CHAT_FRAMING_POLICY})
    return kept


def fetch_document(url, headers):
    forwarded = {name: value for name, value in headers.items() if name.lower() not in UNFORWARDED_REQUEST_HEADERS}
    opener = urllib.request.build_opener(NoRedirect)
    try:
        response = opener.open(urllib.request.Request(url, headers=forwarded), timeout=FETCH_TIMEOUT_SECONDS)
    except urllib.error.HTTPError as ex:
        response = ex
    with response:
        body = response.read()
        received = list(response.headers.items())
        status = response.getcode()
    return status, received, body


def page_script(url):
    return PAGE_SCRIPT.read_text(encoding="utf-8").replace(URL_PLACEHOLDER, json.dumps(url))


def frame_script(url):
    return FRAME_SCRIPT.read_text(encoding="utf-8").replace(ORIGIN_PLACEHOLDER, json.dumps(origin(url)))


def bounded_number(value, limit):
    return value if type(value) is int and 0 <= value < limit else None


def bounded_text(value, limit):
    return value[:limit] if isinstance(value, str) else None


def notification_id(report):
    number = bounded_number(report.get("id"), MAX_NOTIFICATION_ID)
    if number is None:
        raise ValueError("The chat notification has no valid id")
    return number


def conversation_id(value):
    return value if isinstance(value, str) and CONVERSATION_ID.fullmatch(value) else None


def chat_state(report):
    return {
        "unread": bounded_number(report.get("unread"), MAX_UNREAD),
        "uncounted": report.get("uncounted") is True,
        "title": bounded_text(report.get("title"), MAX_TITLE_LENGTH),
    }


def chat_notification(report):
    title = bounded_text(report.get("title"), MAX_TITLE_LENGTH)
    if not title:
        raise ValueError("The chat notification has no title")
    icon = report.get("icon")
    return {
        "id": notification_id(report),
        "title": title,
        "body": bounded_text(report.get("body"), MAX_BODY_LENGTH) or "",
        "icon": icon if isinstance(icon, str) and len(icon) <= MAX_ICON_LENGTH and icon.startswith(ICON_PREFIXES) else "",
        "tag": bounded_text(report.get("tag"), MAX_TAG_LENGTH) or "",
        "conversation": conversation_id(report.get("conversation")),
    }


CHAT_REPORTS = {
    "ready": (None, lambda report: None),
    "state": ("update", chat_state),
    "notify": ("notify", chat_notification),
    "close": ("closeNotification", notification_id),
}


def chat_report(payload):
    report = json.loads(payload)
    if not isinstance(report, dict) or report.get("kind") not in CHAT_REPORTS:
        raise ValueError("Unknown chat report")
    method, read = CHAT_REPORTS[report["kind"]]
    return method, read(report)


def page_request(payload):
    request = json.loads(payload)
    if isinstance(request, dict):
        if request.get(OPEN_WINDOW) is True:
            return OPEN_WINDOW, True
        if type(request.get("shown")) is bool:
            return SET_SHOWN, request["shown"]
        conversation = conversation_id(request.get("conversation"))
        if conversation is not None:
            return SHOW_CONVERSATION, conversation
    raise ValueError("Unknown request from the Teams page")


def frame_call(function, argument):
    return f"window.{function} && window.{function}({json.dumps(argument)})"


def open_browser_window(url):
    browser = webbrowser.get()
    if isinstance(browser, webbrowser.GenericBrowser):
        desktop = subprocess.run(["xdg-settings", "get", "default-web-browser"], check=True, capture_output=True, text=True, timeout=5).stdout.strip()
        if not desktop or Path(desktop).name != desktop:
            raise webbrowser.Error("The default browser has no valid desktop entry")
        roots = [os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local/share"))]
        roots.extend(os.environ.get("XDG_DATA_DIRS", "/usr/local/share:/usr/share").split(os.pathsep))
        entry = configparser.ConfigParser(interpolation=None)
        for root in roots:
            path = Path(root) / "applications" / desktop
            if path.is_file():
                entry.read(path, encoding="utf-8")
                break
        command = shlex.split(entry.get("Desktop Entry", "Exec", fallback=""))
        executable = Path(command[0]).name if command else ""
        if executable in FIREFOX_EXECUTABLES:
            browser = webbrowser.Mozilla(command[0])
        elif executable in CHROME_EXECUTABLES:
            browser = webbrowser.Chrome(command[0])
        else:
            raise webbrowser.Error("The default browser has no supported window command")
        browser.remote_args = [argument for argument in command[1:] if argument not in DESKTOP_URL_FIELDS] + browser.remote_args
    return browser.open(url, new=1)


def keep_in_background(awaitable):
    task = asyncio.ensure_future(awaitable)
    BACKGROUND_TASKS.add(task)
    task.add_done_callback(finish_background_task)
    return task


def finish_background_task(task):
    BACKGROUND_TASKS.discard(task)
    if task.cancelled() or task.exception() is None:
        return
    if isinstance(task.exception(), CdpError) and task.exception().code == GONE_SESSION_CODE:
        return
    log(f"Failed: {task.exception()!r}")


class Page:
    def __init__(self, websocket):
        self.websocket = websocket
        self.last_id = 0
        self.pending = {}

    async def call(self, method, params=None, session_id=None):
        self.last_id += 1
        future = asyncio.get_running_loop().create_future()
        self.pending[self.last_id] = future
        message = {"id": self.last_id, "method": method, "params": params or {}}
        if session_id:
            message["sessionId"] = session_id
        await self.websocket.send(json.dumps(message))
        return await future

    def resolve(self, message):
        future = self.pending.pop(message.get("id"), None)
        if future is None:
            return False
        if "error" in message:
            future.set_exception(CdpError(message["error"].get("message"), message["error"].get("code")))
        else:
            future.set_result(message.get("result", {}))
        return True


async def inject(page, script):
    result = await page.call("Runtime.evaluate", {"expression": script, "awaitPromise": False, "returnByValue": False})
    if "exceptionDetails" in result:
        log(f"Injection failed: {result['exceptionDetails'].get('exception', {}).get('description', result['exceptionDetails'].get('text'))}")
    else:
        log("myIstra NG chat injected")


async def update_view(page, method, argument):
    await page.call("Runtime.evaluate", {"expression": f"window.__teamsNgChat && window.__teamsNgChat.{method}({json.dumps(argument)})"})


async def shown_by_chat(page, frame_id, group):
    try:
        owner = await page.call("DOM.getFrameOwner", {"frameId": frame_id})
        element = await page.call("DOM.resolveNode", {"backendNodeId": owner["backendNodeId"], "objectGroup": group})
        check = await page.call("Runtime.callFunctionOn", {
            "objectId": element["object"]["objectId"],
            "functionDeclaration": CHAT_FRAME_CHECK,
            "returnByValue": True,
        })
        return check["result"].get("value") is True
    except CdpError:
        return False
    finally:
        with contextlib.suppress(CdpError):
            await page.call("Runtime.releaseObjectGroup", {"objectGroup": group})


async def serve_document(page, url, paused):
    request = paused["request"]
    request_id = paused["requestId"]
    group = f"{FRAME_OWNER_GROUP}-{request_id}"
    if not entry_document(request["url"], url) or not await shown_by_chat(page, paused.get("frameId", ""), group):
        await page.call("Fetch.continueRequest", {"requestId": request_id})
        return
    try:
        status, headers, body = await asyncio.to_thread(fetch_document, request["url"], request.get("headers", {}))
    except (OSError, http.client.HTTPException) as ex:
        log(f"Could not load {request['url']}: {ex}")
        await page.call("Fetch.failRequest", {"requestId": request_id, "errorReason": FAILED_LOAD_REASON})
        await update_view(page, "loadError", "Connection failed")
        return
    await page.call("Fetch.fulfillRequest", {
        "requestId": request_id,
        "responseCode": status,
        "responseHeaders": framable_headers(headers),
        "body": base64.b64encode(body).decode("ascii"),
    })
    log(f"Served {request['url']} ({status}) without its frame restrictions")
    await update_view(page, "loadError", f"HTTP {status}" if status >= 400 else None)


async def add_frame_watcher(page, session_id, script):
    for method in FRAME_DOMAINS_ENABLE:
        await page.call(method, {}, session_id)
    await page.call("Runtime.addBinding", {"name": REPORT_BINDING}, session_id)
    await page.call("Page.addScriptToEvaluateOnNewDocument", {"source": script}, session_id)


async def prepare_frame(page, session_id, script):
    try:
        await add_frame_watcher(page, session_id, script)
    finally:
        await page.call("Runtime.runIfWaitingForDebugger", {}, session_id)


async def let_target_run(page, session_id, waiting):
    try:
        if waiting:
            await page.call("Runtime.runIfWaitingForDebugger", {}, session_id)
    finally:
        await page.call("Target.detachFromTarget", {"sessionId": session_id})


async def release_frame(page, session_id):
    await page.call("Runtime.removeBinding", {"name": REPORT_BINDING}, session_id)
    for method in FRAME_DOMAINS_DISABLE:
        await page.call(method, {}, session_id)


async def watch_running_chat(page, session_id, script):
    await add_frame_watcher(page, session_id, script)
    await page.call("Runtime.evaluate", {"expression": script}, session_id)


class ChatFrames:
    def __init__(self, page, url, script):
        self.page = page
        self.url = url
        self.origin = origin(url)
        self.script = script
        self.sessions = {}
        self.prepared = set()
        self.watched = set()
        self.contexts = {}
        self.shown = False

    def target_of(self, session_id):
        return next((target_id for target_id, attached in self.sessions.items() if attached == session_id), None)

    def attached(self, params):
        target = params["targetInfo"]
        session_id = params["sessionId"]
        if target["type"] != FRAME_TYPE:
            keep_in_background(let_target_run(self.page, session_id, params.get("waitingForDebugger")))
            return
        self.sessions[target["targetId"]] = session_id
        if params.get("waitingForDebugger"):
            self.prepared.add(session_id)
            keep_in_background(prepare_frame(self.page, session_id, self.script))
        self.changed(target)

    def changed(self, target):
        session_id = self.sessions.get(target["targetId"])
        url = target.get("url", "")
        if session_id is None or not url:
            return
        if origin(url) == self.origin:
            if session_id not in self.watched:
                self.watched.add(session_id)
                if session_id not in self.prepared:
                    keep_in_background(watch_running_chat(self.page, session_id, self.script))
                log("Watching the myIstra NG chat frame")
        elif session_id in self.watched or session_id in self.prepared:
            self.forget(session_id)
            keep_in_background(release_frame(self.page, session_id))

    def forget(self, session_id):
        self.watched.discard(session_id)
        self.prepared.discard(session_id)
        self.contexts.pop(session_id, None)

    def detached(self, params):
        session_id = params["sessionId"]
        self.forget(session_id)
        target_id = self.target_of(session_id)
        if target_id is not None:
            del self.sessions[target_id]

    def context_created(self, session_id, context):
        details = context.get("auxData", {})
        if details.get("isDefault") and details.get("frameId") == self.target_of(session_id) and context.get("origin") == self.origin:
            self.contexts[session_id] = context["id"]

    def context_destroyed(self, session_id, context_id):
        if self.contexts.get(session_id) == context_id:
            del self.contexts[session_id]

    def contexts_cleared(self, session_id):
        self.contexts.pop(session_id, None)

    async def call_chat(self, session_id, context_id, function, argument):
        await self.page.call("Runtime.evaluate", {"expression": frame_call(function, argument), "contextId": context_id}, session_id)

    def accepts(self, session_id, binding):
        return session_id in self.contexts and binding.get("executionContextId") == self.contexts[session_id]

    async def report(self, session_id, context_id, payload):
        method, argument = chat_report(payload)
        if method is None:
            await self.call_chat(session_id, context_id, SET_SHOWN, self.shown)
        else:
            await update_view(self.page, method, argument)

    async def request(self, payload):
        function, argument = page_request(payload)
        if function == OPEN_WINDOW:
            try:
                opened = await asyncio.to_thread(open_browser_window, self.url)
            except (OSError, webbrowser.Error, subprocess.SubprocessError, configparser.Error, ValueError) as ex:
                log(f"Could not open the myIstra NG browser window: {ex}")
                opened = False
            await update_view(self.page, "windowOpened", opened)
            return
        if function == SET_SHOWN:
            self.shown = argument
        for session_id, context_id in list(self.contexts.items()):
            await self.call_chat(session_id, context_id, function, argument)


async def start(page, url, script):
    await page.call("Page.enable")
    await page.call("Fetch.enable", {"patterns": [{"urlPattern": origin(url) + "/*", "resourceType": "Document", "requestStage": "Request"}]})
    await page.call("Runtime.addBinding", {"name": REQUEST_BINDING})
    await page.call("Target.setAutoAttach", {
        "autoAttach": True,
        "waitForDebuggerOnStart": True,
        "flatten": True,
        "filter": EVERY_TARGET,
    })
    await inject(page, script)


async def run(websocket_url, url):
    script = page_script(url)
    async with websockets.connect(websocket_url, max_size=MAX_MESSAGE_SIZE) as websocket:
        page = Page(websocket)
        frames = ChatFrames(page, url, frame_script(url))
        keep_in_background(start(page, url, script))
        async for raw in websocket:
            message = json.loads(raw)
            if page.resolve(message):
                continue
            method = message.get("method")
            if "sessionId" in message and method in PAGE_EVENTS:
                continue
            if method == "Fetch.requestPaused":
                keep_in_background(serve_document(page, url, message["params"]))
            elif method == "Page.loadEventFired":
                keep_in_background(inject(page, script))
            elif method == "Target.attachedToTarget":
                frames.attached(message["params"])
            elif method == "Target.targetInfoChanged":
                frames.changed(message["params"]["targetInfo"])
            elif method == "Target.detachedFromTarget":
                frames.detached(message["params"])
            elif method == "Runtime.executionContextCreated" and "sessionId" in message:
                frames.context_created(message["sessionId"], message["params"]["context"])
            elif method == "Runtime.executionContextDestroyed" and "sessionId" in message:
                frames.context_destroyed(message["sessionId"], message["params"].get("executionContextId"))
            elif method == "Runtime.executionContextsCleared" and "sessionId" in message:
                frames.contexts_cleared(message["sessionId"])
            elif method == "Runtime.bindingCalled" and message["params"].get("name") == REPORT_BINDING and frames.accepts(message.get("sessionId"), message["params"]):
                binding = message["params"]
                keep_in_background(frames.report(message["sessionId"], binding["executionContextId"], binding.get("payload", "")))
            elif method == "Runtime.bindingCalled" and "sessionId" not in message and message["params"].get("name") == REQUEST_BINDING:
                keep_in_background(frames.request(message["params"].get("payload", "")))


def teams_page(port):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=PAGE_POLL_SECONDS * 5) as response:
        targets = json.load(response)
    for target in targets:
        if target.get("type") == "page" and urlsplit(target.get("url", "")).hostname == TEAMS_HOST:
            return target.get("webSocketDebuggerUrl")
    return None


async def wait_for_page(port, timeout):
    deadline = time.monotonic() + timeout
    while True:
        try:
            websocket_url = teams_page(port)
        except (OSError, ValueError):
            websocket_url = None
        if websocket_url:
            return websocket_url
        if time.monotonic() >= deadline:
            raise TimeoutError(f"No Teams page on the debugging port {port} after {timeout} s")
        await asyncio.sleep(PAGE_POLL_SECONDS)


async def main(port, url):
    websocket_url = await wait_for_page(port, PAGE_WAIT_SECONDS)
    log(f"Showing {url} in Teams")
    try:
        await run(websocket_url, url)
    except websockets.ConnectionClosed:
        pass
    log("Teams page closed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Show the myIstra NG chat in Teams for Linux")
    parser.add_argument("--port", type=int, default=DEBUG_PORT)
    parser.add_argument("--url", default=os.environ.get(URL_VARIABLE, DEFAULT_URL))
    arguments = parser.parse_args()
    if not arguments.url:
        log(f"myIstra NG chat disabled ({URL_VARIABLE} is empty)")
        sys.exit(0)
    try:
        asyncio.run(main(arguments.port, app_url(arguments.url)))
    except (ValueError, TimeoutError) as ex:
        log(str(ex))
        sys.exit(1)
