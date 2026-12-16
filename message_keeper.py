#!/usr/bin/env python3

import argparse
import asyncio
import hashlib
import json
import re
import socket
import subprocess
import sys
import time
import urllib.request
from datetime import date, timedelta
from pathlib import Path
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
KEPT_DIRECTORY = Path.home() / ".local" / "share" / "teams-claude" / "kept"
PEER_FILE = Path.home() / ".config" / "teams-claude" / "peer"
MESSAGE_FIELDS = ("id", "version", "messagetype", "content", "imdisplayname", "fromDisplayNameInToken", "composetime", "originalarrivaltime")
PROPERTY_FIELDS = ("edittime", "files")
HOSTED_IMAGE = re.compile(r'<img\b[^>]*?\ssrc="(https://[a-z0-9-]+\.asm\.skype\.com/v1/objects/[\w-]+/views/\w+)"', re.IGNORECASE)
JOURNAL_NAME = "messages-{}.jsonl"
JOURNAL_PATTERN = "messages-*.jsonl"
JOURNAL_PREFIX = "messages-"
IMAGES_DIRECTORY = "images"
IMAGE_SUFFIX = ".json"
IMAGE_PATTERN = "*" + IMAGE_SUFFIX
TEMPORARY_SUFFIX = ".tmp"
PRIVATE_MODE = 0o700
RETENTION_DAYS = 30
DAY_SECONDS = 24 * 60 * 60
IMPORT_SECONDS = 30
IMPORT_BATCH = 200
SYNC_DELAY_SECONDS = 10
SYNC_RETRY_SECONDS = 60
SYNC_TIMEOUT_SECONDS = 300
PEER_TIMEOUT_SECONDS = 30
SSH_COMMAND = "ssh -o BatchMode=yes -o ConnectTimeout=10"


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


def journal_entry(entry):
    message = entry["message"]
    kept = {field: message[field] for field in MESSAGE_FIELDS if message.get(field)}
    properties = message.get("properties") if isinstance(message.get("properties"), dict) else {}
    kept_properties = {field: properties[field] for field in PROPERTY_FIELDS if properties.get(field)}
    if kept_properties:
        kept["properties"] = kept_properties
    return {"conversationId": entry["conversationId"], "message": kept}


def valid_entry(entry):
    return isinstance(entry, dict) and isinstance(entry.get("conversationId"), str) and isinstance(entry.get("message"), dict)


def hosted_images(entries):
    return list(dict.fromkeys(url for entry in entries for url in HOSTED_IMAGE.findall(str(entry["message"].get("content", "")))))


def image_name(url):
    return hashlib.sha256(url.encode()).hexdigest() + IMAGE_SUFFIX


def valid_image(image):
    return isinstance(image, dict) and all(isinstance(image.get(field), str) and image[field] for field in ("url", "contentType", "data"))


class Store:
    def __init__(self, root, host):
        self.root = root
        self.own = root / host

    def create(self):
        self.root.mkdir(mode=PRIVATE_MODE, parents=True, exist_ok=True)
        self.own.mkdir(mode=PRIVATE_MODE, exist_ok=True)

    def hosts(self):
        return sorted(path for path in self.root.iterdir() if path.is_dir()) if self.root.is_dir() else []

    def append(self, entries, today):
        with (self.own / JOURNAL_NAME.format(today.isoformat())).open("a", encoding="utf-8") as journal:
            journal.writelines(json.dumps(journal_entry(entry), ensure_ascii=False) + "\n" for entry in entries)

    def has_image(self, url):
        return any((host / IMAGES_DIRECTORY / image_name(url)).exists() for host in self.hosts())

    def save_image(self, url, image):
        path = self.own / IMAGES_DIRECTORY / image_name(url)
        path.parent.mkdir(exist_ok=True)
        temporary = path.with_suffix(TEMPORARY_SUFFIX)
        temporary.write_text(json.dumps({"url": url, "contentType": image["contentType"], "data": image["data"]}), encoding="utf-8")
        temporary.replace(path)

    def forget_expired(self, today, now):
        oldest = today - timedelta(days=RETENTION_DAYS)
        for path in self.own.glob(JOURNAL_PATTERN):
            try:
                expired = date.fromisoformat(path.stem[len(JOURNAL_PREFIX):]) < oldest
            except ValueError:
                continue
            if expired:
                path.unlink()
        for path in (self.own / IMAGES_DIRECTORY).glob(IMAGE_PATTERN):
            if path.stat().st_mtime < now - RETENTION_DAYS * DAY_SECONDS:
                path.unlink()


class Importer:
    def __init__(self, store):
        self.store = store
        self.offsets = {}
        self.images = set()
        self.started = False

    def sources(self):
        return [host for host in self.store.hosts() if not self.started or host != self.store.own]

    def pending_entries(self):
        pending = []
        for host in self.sources():
            for path in sorted(host.glob(JOURNAL_PATTERN)):
                offset = self.offsets.get(path, 0)
                if path.stat().st_size < offset:
                    offset = 0
                with path.open("rb") as journal:
                    journal.seek(offset)
                    data = journal.read()
                end = data.rfind(b"\n") + 1
                if not end:
                    continue
                entries = [decoded(line) for line in data[:end].decode("utf-8", "replace").splitlines()]
                pending.append((path, offset + end, [entry for entry in entries if valid_entry(entry)]))
        return pending

    def pending_images(self):
        return [
            path for host in self.sources()
            for path in sorted((host / IMAGES_DIRECTORY).glob(IMAGE_PATTERN)) if path not in self.images
        ]


class Sync:
    def __init__(self, store, peer_file, remote_directory):
        self.store = store
        self.peer_file = peer_file
        self.remote_directory = remote_directory
        self.pending = asyncio.Event()
        self.failing = False

    def request(self):
        self.pending.set()

    def destination(self):
        result = subprocess.run(
            ["sh", "-c", self.peer_file.read_text(encoding="utf-8").strip()],
            capture_output=True, text=True, timeout=PEER_TIMEOUT_SECONDS,
        )
        destination = result.stdout.strip()
        if result.returncode or not destination:
            raise OSError(f"the command of {self.peer_file} failed: {result.stderr.strip() or f'exit code {result.returncode}'}")
        return destination

    def push(self):
        result = subprocess.run(
            ["rsync", "-a", "--delete", "--mkpath", "-e", SSH_COMMAND, f"{self.store.own}/", f"{self.destination()}:{self.remote_directory}/"],
            capture_output=True, text=True, timeout=SYNC_TIMEOUT_SECONDS,
        )
        if result.returncode:
            raise OSError(f"rsync failed with exit code {result.returncode}: {result.stderr.strip()}")

    async def run(self):
        if not self.peer_file.exists():
            log(f"No other machine in {self.peer_file}: the kept messages stay on this one")
            return
        self.request()
        while True:
            await self.pending.wait()
            await asyncio.sleep(SYNC_DELAY_SECONDS)
            self.pending.clear()
            try:
                await asyncio.to_thread(self.push)
            except (OSError, subprocess.SubprocessError) as ex:
                if not self.failing:
                    log(f"Could not send the kept messages to the other machine, retrying every {SYNC_RETRY_SECONDS} s: {ex}")
                self.failing = True
                self.request()
                await asyncio.sleep(SYNC_RETRY_SECONDS)
                continue
            if self.failing:
                log("The kept messages reach the other machine again")
            self.failing = False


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


def page(port, request):
    return asyncio.to_thread(teams_graph.run, request, debugger_url(port))


async def keep_batch(port, batch):
    for attempt in range(1, KEEP_ATTEMPTS + 1):
        try:
            await page(port, {"action": "keep", "messages": batch})
            return True
        except teams_graph.TeamsGraphError as ex:
            if attempt == KEEP_ATTEMPTS:
                log(f"Could not keep {len(batch)} messages in Teams: {ex}")
                return False
            await asyncio.sleep(KEEP_RETRY_SECONDS)


async def export_images(port, store, batch):
    urls = [url for url in hosted_images(batch) if not store.has_image(url)]
    if not urls:
        return 0
    images = await page(port, {"action": "images", "urls": urls})
    saved = [(url, image) for url, image in zip(urls, images) if isinstance(image, dict) and valid_image({**image, "url": url})]
    for url, image in saved:
        store.save_image(url, image)
    return len(saved)


async def keep(port, queue, store, sync):
    while True:
        batch = [await queue.get()]
        await asyncio.sleep(BATCH_SECONDS)
        while not queue.empty():
            batch.append(queue.get_nowait())
        try:
            store.append(batch, date.today())
            sync.request()
        except OSError as ex:
            log(f"Could not write {len(batch)} messages to {store.own}: {ex}")
        if not await keep_batch(port, batch):
            continue
        try:
            if await export_images(port, store, batch):
                sync.request()
        except (OSError, teams_graph.TeamsGraphError) as ex:
            log(f"Could not save the images of {len(batch)} messages: {ex}")


async def import_kept(port, importer):
    try:
        paths = importer.pending_images()
        images = {path: decoded(path.read_text(encoding="utf-8")) for path in paths}
        wanted = [image["url"] for image in images.values() if valid_image(image)]
        missing = set(await page(port, {"action": "missingImages", "urls": wanted})) if wanted else set()
        for path, image in images.items():
            if valid_image(image) and image["url"] in missing:
                await page(port, {"action": "storeImages", "images": [image]})
            importer.images.add(path)
        for path, end, entries in importer.pending_entries():
            for start in range(0, len(entries), IMPORT_BATCH):
                if not await keep_batch(port, entries[start:start + IMPORT_BATCH]):
                    return
            importer.offsets[path] = end
    except (OSError, teams_graph.TeamsGraphError) as ex:
        log(f"Could not bring the kept messages back into Teams: {ex}")
        return
    importer.started = True


async def imports(port, store, importer, sync):
    cleaned = None
    while True:
        today = date.today()
        if today != cleaned:
            try:
                store.forget_expired(today, time.time())
            except OSError as ex:
                log(f"Could not forget the messages kept more than {RETENTION_DAYS} days ago: {ex}")
            cleaned = today
            sync.request()
        await import_kept(port, importer)
        await asyncio.sleep(IMPORT_SECONDS)


async def main(port, root, peer_file):
    await wait_for_page(port, PAGE_WAIT_SECONDS)
    store = Store(root, socket.gethostname())
    store.create()
    log(f"Keeping the messages Teams receives in {store.own}")
    remote = store.own.relative_to(Path.home()) if store.own.is_relative_to(Path.home()) else store.own
    sync = Sync(store, peer_file, remote)
    queue = asyncio.Queue()
    tasks = [
        asyncio.create_task(keep(port, queue, store, sync)),
        asyncio.create_task(imports(port, store, Importer(store), sync)),
        asyncio.create_task(sync.run()),
    ]
    try:
        await watch_targets(port, queue)
    finally:
        for task in tasks:
            task.cancel()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Keep the messages Teams receives so that their text stays readable once deleted")
    parser.add_argument("--port", type=int, default=DEBUG_PORT)
    parser.add_argument("--directory", type=Path, default=KEPT_DIRECTORY, help="directory of the kept messages, one subdirectory per machine")
    parser.add_argument("--peer-file", type=Path, default=PEER_FILE, help="file holding the shell command that prints the SSH destination of the other machine")
    arguments = parser.parse_args()
    try:
        asyncio.run(main(arguments.port, arguments.directory, arguments.peer_file))
    except TimeoutError as ex:
        log(str(ex))
        sys.exit(1)
