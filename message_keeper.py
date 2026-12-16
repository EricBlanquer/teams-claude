#!/usr/bin/env python3

import argparse
import asyncio
import json
import re
import sys
import urllib.request
from urllib.parse import unquote, urlsplit

import websockets

import teams_graph
from ng_chat import DEBUG_PORT, MAX_MESSAGE_SIZE, PAGE_WAIT_SECONDS, TEAMS_HOST, log, wait_for_page


FRAME_PREFIX = "3:::"
MESSAGING_PATH = "/messaging"
MESSAGE_EVENTS = {"NewMessage", "MessageUpdate"}
USER_MESSAGE_TYPE = re.compile(r"(Text|RichText)(/|$)")
CONVERSATION_LINK = re.compile(r"/conversations/([^/?#]+)")
LISTENED_TYPES = {"page", "worker"}
FRAME_EVENT = "Network.webSocketFrameReceived"
NETWORK_ENABLE = {"id": 1, "method": "Network.enable", "params": {"maxTotalBufferSize": 0, "maxResourceBufferSize": 0}}
SCAN_SECONDS = 5
BATCH_SECONDS = 1
KEEP_ATTEMPTS = 5
KEEP_RETRY_SECONDS = 2


def decoded(text):
    try:
        return json.loads(text)
    except (TypeError, ValueError):
        return None


def kept_message(payload):
    if not isinstance(payload, str) or not payload.startswith(FRAME_PREFIX):
        return None
    request = decoded(payload[len(FRAME_PREFIX):])
    if not isinstance(request, dict) or not urlsplit(str(request.get("url", ""))).path.endswith(MESSAGING_PATH):
        return None
    event = decoded(request.get("body"))
    if not isinstance(event, dict) or event.get("resourceType") not in MESSAGE_EVENTS:
        return None
    message = event.get("resource")
    if isinstance(message, str):
        message = decoded(message)
    if not isinstance(message, dict) or not message.get("content") or not USER_MESSAGE_TYPE.match(str(message.get("messagetype", ""))):
        return None
    link = CONVERSATION_LINK.search(str(message.get("conversationLink", "")))
    return {"conversationId": unquote(link.group(1)), "message": message} if link else None


def debugger_url(port):
    return f"http://127.0.0.1:{port}"


def teams_targets(port):
    with urllib.request.urlopen(f"{debugger_url(port)}/json/list", timeout=SCAN_SECONDS) as response:
        targets = json.load(response)
    return [
        target for target in targets
        if target.get("type") in LISTENED_TYPES and urlsplit(target.get("url", "")).hostname == TEAMS_HOST and target.get("webSocketDebuggerUrl")
    ]


def target_name(target):
    url = urlsplit(target.get("url", ""))
    return f"{target.get('type')} {url.path}"


async def listen(target, queue):
    async with websockets.connect(target["webSocketDebuggerUrl"], max_size=MAX_MESSAGE_SIZE) as websocket:
        await websocket.send(json.dumps(NETWORK_ENABLE))
        async for raw in websocket:
            event = json.loads(raw)
            if event.get("method") != FRAME_EVENT:
                continue
            message = kept_message(event.get("params", {}).get("response", {}).get("payloadData"))
            if message:
                queue.put_nowait(message)


def forget_finished(listened):
    for target_id, (name, task) in list(listened.items()):
        if not task.done():
            continue
        del listened[target_id]
        failure = None if task.cancelled() else task.exception()
        log(f"Stopped listening to {name}" + (f": {failure}" if failure else ""))


async def watch_targets(port, queue):
    listened = {}
    try:
        while True:
            forget_finished(listened)
            try:
                targets = await asyncio.to_thread(teams_targets, port)
            except (OSError, ValueError) as ex:
                log(f"Teams DevTools endpoint closed: {ex}")
                return
            for target in targets:
                if target["id"] not in listened:
                    name = target_name(target)
                    log(f"Listening to {name}")
                    listened[target["id"]] = (name, asyncio.create_task(listen(target, queue)))
            await asyncio.sleep(SCAN_SECONDS)
    finally:
        for _, task in listened.values():
            task.cancel()


async def keep_batch(port, batch):
    for attempt in range(1, KEEP_ATTEMPTS + 1):
        try:
            await asyncio.to_thread(teams_graph.run, {"action": "keep", "messages": batch}, debugger_url(port))
            return
        except teams_graph.TeamsGraphError as ex:
            if attempt == KEEP_ATTEMPTS:
                log(f"Could not keep {len(batch)} messages in Teams: {ex}")
                return
            await asyncio.sleep(KEEP_RETRY_SECONDS)


async def keep(port, queue):
    while True:
        batch = [await queue.get()]
        await asyncio.sleep(BATCH_SECONDS)
        while not queue.empty():
            batch.append(queue.get_nowait())
        await keep_batch(port, batch)


async def main(port):
    await wait_for_page(port, PAGE_WAIT_SECONDS)
    log("Keeping the messages Teams receives")
    queue = asyncio.Queue()
    keeper = asyncio.create_task(keep(port, queue))
    try:
        await watch_targets(port, queue)
    finally:
        keeper.cancel()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Keep the messages Teams receives so that their text stays readable once deleted")
    parser.add_argument("--port", type=int, default=DEBUG_PORT)
    arguments = parser.parse_args()
    try:
        asyncio.run(main(arguments.port))
    except TimeoutError as ex:
        log(str(ex))
        sys.exit(1)
