#!/usr/bin/env python3

import argparse
import asyncio
import base64
import contextlib
import http.client
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

import websockets


DEFAULT_URL = "https://myistrang.moon.centile.net/"
URL_VARIABLE = "TEAMS_CLAUDE_NG_URL"
DEBUG_PORT = 9333
PAGE_SCRIPT = Path(__file__).with_name("ng_chat.js")
FRAME_SCRIPT = Path(__file__).with_name("ng_chat_frame.js")
STATE_BINDING = "__teamsNgChatState"
MAX_TITLE_LENGTH = 200
MAX_UNREAD = 100000
URL_PLACEHOLDER = "'__NG_CHAT_URL__'"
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
BACKGROUND_TASKS = set()


class CdpError(Exception):
    pass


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


def chat_state(payload):
    state = json.loads(payload)
    if not isinstance(state, dict):
        raise ValueError("The chat state is not an object")
    unread = state.get("unread")
    title = state.get("title")
    return {
        "unread": unread if type(unread) is int and 0 <= unread < MAX_UNREAD else None,
        "title": title[:MAX_TITLE_LENGTH] if isinstance(title, str) else None,
    }


def keep_in_background(awaitable):
    task = asyncio.ensure_future(awaitable)
    BACKGROUND_TASKS.add(task)
    task.add_done_callback(finish_background_task)
    return task


def finish_background_task(task):
    BACKGROUND_TASKS.discard(task)
    if not task.cancelled() and task.exception():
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
            future.set_exception(CdpError(f"{message['error'].get('message')} ({message['error'].get('code')})"))
        else:
            future.set_result(message.get("result", {}))
        return True


async def inject(page, script):
    result = await page.call("Runtime.evaluate", {"expression": script, "awaitPromise": False, "returnByValue": False})
    if "exceptionDetails" in result:
        log(f"Injection failed: {result['exceptionDetails'].get('exception', {}).get('description', result['exceptionDetails'].get('text'))}")
    else:
        log("myIstra NG chat injected")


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
        return
    await page.call("Fetch.fulfillRequest", {
        "requestId": request_id,
        "responseCode": status,
        "responseHeaders": framable_headers(headers),
        "body": base64.b64encode(body).decode("ascii"),
    })
    log(f"Served {request['url']} ({status}) without its frame restrictions")


async def watch_chat(page, session_id, script):
    await page.call("Runtime.addBinding", {"name": STATE_BINDING}, session_id)
    await page.call("Page.addScriptToEvaluateOnNewDocument", {"source": script}, session_id)
    await page.call("Runtime.evaluate", {"expression": script}, session_id)


async def show_chat_state(page, payload):
    state = chat_state(payload)
    await page.call("Runtime.evaluate", {"expression": f"window.__teamsNgChat && window.__teamsNgChat.update({json.dumps(state)})"})


async def start(page, url, script):
    await page.call("Page.enable")
    await page.call("Fetch.enable", {"patterns": [{"urlPattern": origin(url) + "/*", "resourceType": "Document", "requestStage": "Request"}]})
    await page.call("Target.setAutoAttach", {
        "autoAttach": True,
        "waitForDebuggerOnStart": False,
        "flatten": True,
        "filter": [{"type": "iframe"}, {"exclude": True}],
    })
    await inject(page, script)


async def run(websocket_url, url):
    script = page_script(url)
    frame_script = FRAME_SCRIPT.read_text(encoding="utf-8")
    async with websockets.connect(websocket_url, max_size=MAX_MESSAGE_SIZE) as websocket:
        page = Page(websocket)
        keep_in_background(start(page, url, script))
        async for raw in websocket:
            message = json.loads(raw)
            if page.resolve(message):
                continue
            method = message.get("method")
            if method == "Fetch.requestPaused":
                keep_in_background(serve_document(page, url, message["params"]))
            elif method == "Page.loadEventFired":
                keep_in_background(inject(page, script))
            elif method == "Target.attachedToTarget" and origin(message["params"]["targetInfo"].get("url", "")) == origin(url):
                keep_in_background(watch_chat(page, message["params"]["sessionId"], frame_script))
            elif method == "Runtime.bindingCalled" and message["params"].get("name") == STATE_BINDING:
                keep_in_background(show_chat_state(page, message["params"].get("payload", "")))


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
