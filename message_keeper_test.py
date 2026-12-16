import asyncio
import io
import json
import os
import subprocess
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

import websockets

import message_keeper
import teams_graph


CONVERSATION_ID = "19:abc_def@unq.gbl.spaces"
CONVERSATION_LINK = "https://emea.ng.msg.teams.microsoft.com/v1/users/ME/conversations/19%3Aabc_def%40unq.gbl.spaces"


def resource(content="<p>Bonjour</p>", messagetype="RichText/Html", **extra):
    return {
        "id": "1797427113013", "messagetype": messagetype, "content": content, "imdisplayname": "Marie Boudet",
        "composetime": "2026-12-16T13:18:33.0130000Z", "conversationLink": CONVERSATION_LINK, **extra,
    }


def frame(message, resource_type="NewMessage", url="/v4/f/k2NGOcGMB02LO7Y5UlvB-Q/messaging", prefix="3:::"):
    body = json.dumps({"time": "2026-12-16T13:18:33.0372637Z", "type": "EventMessage", "resourceType": resource_type, "resource": message})
    return prefix + json.dumps({"id": 821864300, "method": "POST", "url": url, "headers": {}, "body": body})


def target(target_id, target_type="worker", url="https://teams.cloud.microsoft/v2/worker/precompiled-web-worker-1.js#{}", websocket="ws://127.0.0.1/devtools"):
    return {"id": target_id, "type": target_type, "url": url, "webSocketDebuggerUrl": websocket}


class MessageKeeperTest(unittest.TestCase):
    def test_a_new_or_edited_message_of_the_messaging_push_is_kept_with_its_conversation(self):
        message = resource()
        self.assertEqual(message_keeper.kept_message(frame(message)), {"conversationId": CONVERSATION_ID, "message": message})
        edited = resource("<p>Bonjour Eric</p>", properties={"edittime": "1797427117371"})
        self.assertEqual(message_keeper.kept_message(frame(edited, "MessageUpdate"))["message"], edited)
        plain = resource("Bonjour", "Text", conversationLink=CONVERSATION_LINK.replace("spaces", "spaces;messageid=1797427000000"))
        self.assertEqual(message_keeper.kept_message(frame(json.dumps(plain))), {"conversationId": CONVERSATION_ID + ";messageid=1797427000000", "message": plain})

    def test_deletions_control_messages_and_other_pushes_are_ignored(self):
        deleted = resource("", properties={"deletetime": "1797427117371"})
        ignored = [
            frame(deleted, "MessageUpdate"),
            frame(resource("", "Control/Typing")),
            frame(resource("<addmember/>", "ThreadActivity/AddMember")),
            frame(resource(), "ConversationUpdate"),
            frame(resource(), url="/v4/f/k2NGOcGMB02LO7Y5UlvB-Q/unifiedPresenceService"),
            frame(resource(), prefix="5:2714+::"),
            frame(resource(conversationLink="https://emea.ng.msg.teams.microsoft.com/v1/users/ME")),
            frame("not json"),
            "3:::not json",
            "3:::" + json.dumps({"url": "/v4/f/x/messaging", "body": "not json"}),
            "3:::[]",
            "6:::1",
            None,
        ]
        self.assertEqual([message_keeper.kept_message(payload) for payload in ignored], [None] * len(ignored))

    def test_only_the_pages_and_workers_of_teams_are_listened_to(self):
        targets = [
            target("page", "page", "https://teams.cloud.microsoft/"),
            target("worker"),
            target("frame", "iframe", "https://outlook.office.com/hosted/calendar/view/week"),
            target("service", "service_worker", "https://teams.cloud.microsoft/serviceworker.js"),
            target("toast", "page", "file:///app/teams-for-linux/resources/app.asar/app/incomingCallToast/incomingCallToast.html"),
            target("ng", "worker", "blob:https://myistrang.moon.centile.net/07025835"),
            target("detached", "worker", websocket=""),
        ]
        with mock.patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(targets).encode())) as urlopen:
            listened = message_keeper.teams_targets(9333)
        self.assertEqual([item["id"] for item in listened], ["page", "worker"])
        self.assertEqual(urlopen.call_args.args[0], "http://127.0.0.1:9333/json/list")
        self.assertEqual(message_keeper.target_name(target("worker")), "worker /v2/worker/precompiled-web-worker-1.js")


class MessageKeeperAsyncTest(unittest.IsolatedAsyncioTestCase):
    async def test_the_messages_pushed_to_a_target_reach_the_queue(self):
        received = []
        message = resource()

        async def devtools(websocket, *path):
            received.append(json.loads(await websocket.recv()))
            await websocket.send(json.dumps({"id": 1, "result": {}}))
            await websocket.send(json.dumps({"method": "Network.requestWillBeSent", "params": {"requestId": "1"}}))
            await websocket.send(json.dumps({"method": "Network.webSocketFrameReceived", "params": {"response": {"payloadData": frame(message)}}}))
            await websocket.send(json.dumps({"method": "Network.webSocketFrameSent", "params": {"response": {"payloadData": frame(resource("<p>Moi</p>"))}}}))
            await websocket.send(json.dumps({"method": "Network.webSocketFrameReceived", "params": {"response": {"payloadData": "6:::1"}}}))

        queue = asyncio.Queue()
        async with websockets.serve(devtools, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            await asyncio.wait_for(message_keeper.listen(target("worker", websocket=f"ws://127.0.0.1:{port}"), queue), 10)
        self.assertEqual(received, [message_keeper.NETWORK_ENABLE])
        self.assertEqual(received[0]["params"], {"maxTotalBufferSize": 0, "maxResourceBufferSize": 0})
        self.assertEqual(queue.get_nowait(), {"conversationId": CONVERSATION_ID, "message": message})
        self.assertTrue(queue.empty())

    async def test_each_target_is_listened_to_once_while_its_listener_runs_until_teams_closes(self):
        listened = []

        async def listen(item, queue):
            listened.append(item["id"])
            if item["id"] == "second":
                raise OSError("target closed")
            await asyncio.Event().wait()

        scans = [[target("first")], [target("first"), target("second")], [target("first"), target("second")], [target("first")]]

        def teams_targets(port):
            if scans:
                return scans.pop(0)
            raise OSError("connection refused")

        with mock.patch.object(message_keeper, "listen", listen), \
                mock.patch.object(message_keeper, "teams_targets", teams_targets), \
                mock.patch.object(message_keeper, "SCAN_SECONDS", 0), \
                mock.patch.object(message_keeper, "log") as log:
            await asyncio.wait_for(message_keeper.watch_targets(9333, asyncio.Queue()), 10)
        self.assertEqual(listened, ["first", "second", "second"])
        self.assertEqual([call.args[0] for call in log.call_args_list], [
            "Listening to worker /v2/worker/precompiled-web-worker-1.js",
            "Listening to worker /v2/worker/precompiled-web-worker-1.js",
            "Stopped listening to worker /v2/worker/precompiled-web-worker-1.js: target closed",
            "Listening to worker /v2/worker/precompiled-web-worker-1.js",
            "Stopped listening to worker /v2/worker/precompiled-web-worker-1.js: target closed",
            "Teams DevTools endpoint closed: connection refused",
        ])

    async def test_the_messages_are_sent_to_teams_in_batches_and_retried_when_teams_does_not_answer(self):
        calls = []
        outcomes = [teams_graph.TeamsGraphError("Teams did not answer within 60 s"), None]

        def run(request, cdp_url):
            calls.append((request, cdp_url))
            outcome = outcomes.pop(0)
            if outcome:
                raise outcome
            return {"kept": 2}

        queue = asyncio.Queue()
        first, second = resource(), resource("<p>Suite</p>", id="1797427113014")
        queue.put_nowait({"conversationId": CONVERSATION_ID, "message": first})
        queue.put_nowait({"conversationId": CONVERSATION_ID, "message": second})
        with tempfile.TemporaryDirectory() as root, \
                mock.patch.object(teams_graph, "run", run), \
                mock.patch.object(message_keeper, "BATCH_SECONDS", 0), \
                mock.patch.object(message_keeper, "KEEP_RETRY_SECONDS", 0):
            store = message_keeper.Store(Path(root), "iop")
            store.create()
            sync = mock.Mock()
            keeper = asyncio.create_task(message_keeper.keep(9333, queue, store, sync))
            while outcomes:
                await asyncio.sleep(0.01)
            keeper.cancel()
            journal = [json.loads(line) for line in (store.own / f"messages-{date.today().isoformat()}.jsonl").read_text().splitlines()]
        batch = {"action": "keep", "messages": [{"conversationId": CONVERSATION_ID, "message": first}, {"conversationId": CONVERSATION_ID, "message": second}]}
        self.assertEqual(calls, [(batch, "http://127.0.0.1:9333"), (batch, "http://127.0.0.1:9333")])
        self.assertEqual([entry["message"]["content"] for entry in journal], ["<p>Bonjour</p>", "<p>Suite</p>"])
        sync.request.assert_called()

    async def test_a_batch_that_teams_never_takes_is_reported_without_its_content(self):
        def run(request, cdp_url):
            raise teams_graph.TeamsGraphError("Expected one Teams page on the DevTools endpoint, found 0")

        with mock.patch.object(teams_graph, "run", run), \
                mock.patch.object(message_keeper, "KEEP_RETRY_SECONDS", 0), \
                mock.patch.object(message_keeper, "log") as log:
            await message_keeper.keep_batch(9333, [{"conversationId": CONVERSATION_ID, "message": resource("<p>Secret</p>")}])
        self.assertEqual([call.args[0] for call in log.call_args_list], [
            "Could not keep 1 messages in Teams: Expected one Teams page on the DevTools endpoint, found 0",
        ])



IMAGE_URL = "https://eu-api.asm.skype.com/v1/objects/0-weu-d13-7e92fa297aaaf51af5e46b06fd200fb6/views/imgpsh_fullsize"


class KeptStoreTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name) / "kept"
        self.store = message_keeper.Store(self.root, "iop")
        self.store.create()

    def tearDown(self):
        self.directory.cleanup()

    def test_the_journal_keeps_only_what_shows_a_message_again(self):
        message = resource(
            f'<p><img src="{IMAGE_URL}" alt="image"></p>', version="1797427113013", from_="contact", clientmessageid="9",
            properties={"edittime": "1797427117371", "files": "[]", "emotions": [{"key": "like"}], "mentions": "[]"},
        )
        self.store.append([{"conversationId": CONVERSATION_ID, "message": message}], date(2026, 12, 16))
        self.assertEqual(oct(self.root.stat().st_mode & 0o777), "0o700")
        self.assertEqual(oct(self.store.own.stat().st_mode & 0o777), "0o700")
        line = (self.store.own / "messages-2026-12-16.jsonl").read_text(encoding="utf-8")
        self.assertEqual(json.loads(line), {"conversationId": CONVERSATION_ID, "message": {
            "id": "1797427113013", "version": "1797427113013", "messagetype": "RichText/Html", "content": f'<p><img src="{IMAGE_URL}" alt="image"></p>',
            "imdisplayname": "Marie Boudet", "composetime": "2026-12-16T13:18:33.0130000Z", "properties": {"edittime": "1797427117371", "files": "[]"},
        }})
        self.assertEqual(message_keeper.hosted_images([json.loads(line), {"message": {"content": '<img src="https://example.com/a.png">'}}]), [IMAGE_URL])

    def test_images_are_saved_once_whatever_machine_kept_them(self):
        self.assertFalse(self.store.has_image(IMAGE_URL))
        other = message_keeper.Store(self.root, "eric")
        other.create()
        other.save_image(IMAGE_URL, {"contentType": "image/png", "data": "AQID"})
        self.assertTrue(self.store.has_image(IMAGE_URL))
        saved = list((other.own / "images").iterdir())
        self.assertEqual([path.suffix for path in saved], [".json"])
        self.assertEqual(json.loads(saved[0].read_text()), {"url": IMAGE_URL, "contentType": "image/png", "data": "AQID"})

    def test_the_journals_and_images_of_this_machine_are_forgotten_after_30_days(self):
        for day in ("2026-11-15", "2026-11-16", "2026-12-16", "notes"):
            (self.store.own / f"messages-{day}.jsonl").write_text("")
        other = message_keeper.Store(self.root, "eric")
        other.create()
        (other.own / "messages-2026-01-01.jsonl").write_text("")
        self.store.save_image(IMAGE_URL, {"contentType": "image/png", "data": "AQID"})
        self.store.save_image(IMAGE_URL + "2", {"contentType": "image/png", "data": "AQID"})
        old = self.store.own / "images" / message_keeper.image_name(IMAGE_URL)
        now = old.stat().st_mtime
        os.utime(old, (now - 30 * 86400 - 1, now - 30 * 86400 - 1))
        self.store.forget_expired(date(2026, 12, 16), now)
        self.assertEqual(sorted(path.name for path in self.store.own.glob("messages-*")), [
            "messages-2026-11-16.jsonl", "messages-2026-12-16.jsonl", "messages-notes.jsonl",
        ])
        self.assertTrue((other.own / "messages-2026-01-01.jsonl").exists())
        self.assertEqual([path.name for path in (self.store.own / "images").iterdir()], [message_keeper.image_name(IMAGE_URL + "2")])

    def test_the_importer_brings_everything_back_once_then_only_what_the_other_machine_adds(self):
        other = message_keeper.Store(self.root, "eric")
        other.create()
        mine = {"conversationId": CONVERSATION_ID, "message": {"id": "1", "content": "a"}}
        theirs = {"conversationId": CONVERSATION_ID, "message": {"id": "2", "content": "b"}}
        self.store.append([mine], date(2026, 12, 16))
        (other.own / "messages-2026-12-16.jsonl").write_text(json.dumps(theirs) + "\nnot json\n[]\n" + json.dumps(theirs)[:10])
        other.save_image(IMAGE_URL, {"contentType": "image/png", "data": "AQID"})
        importer = message_keeper.Importer(self.store)
        pending = importer.pending_entries()
        self.assertEqual([(path.parent.name, [entry["message"]["id"] for entry in entries]) for path, _, entries in pending], [("eric", ["2"]), ("iop", ["1"])])
        self.assertEqual([path.parent.parent.name for path in importer.pending_images()], ["eric"])
        for path, end, _ in pending:
            importer.offsets[path] = end
        importer.started = True
        importer.images.update(importer.pending_images())
        self.assertEqual(importer.pending_entries(), [])
        self.store.append([mine], date(2026, 12, 16))
        with (other.own / "messages-2026-12-16.jsonl").open("a") as journal:
            journal.write(json.dumps(theirs)[10:] + "\n")
        self.assertEqual([entries for _, _, entries in importer.pending_entries()], [[theirs]])
        self.assertEqual(importer.pending_images(), [])
        (other.own / "messages-2026-12-16.jsonl").write_text(json.dumps(theirs) + "\n")
        self.assertEqual([entries for _, _, entries in importer.pending_entries()], [[theirs]])


class KeptStoreAsyncTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name) / "kept"
        self.store = message_keeper.Store(self.root, "iop")
        self.store.create()

    async def asyncTearDown(self):
        self.directory.cleanup()

    async def test_the_images_of_kept_messages_are_saved_from_teams_once(self):
        calls = []

        def run(request, cdp_url):
            calls.append(request)
            return [{"contentType": "image/png", "data": "AQID"}, {"error": "Teams image download failed with HTTP 404"}]

        batch = [{"conversationId": CONVERSATION_ID, "message": {"content": f'<img src="{IMAGE_URL}"><img src="{IMAGE_URL}2">'}}]
        with mock.patch.object(teams_graph, "run", run):
            self.assertEqual(await message_keeper.export_images(9333, self.store, batch), 1)
            self.assertEqual(await message_keeper.export_images(9333, self.store, batch[:0]), 0)
        self.assertEqual(calls, [{"action": "images", "urls": [IMAGE_URL, IMAGE_URL + "2"]}])
        self.assertTrue(self.store.has_image(IMAGE_URL))
        self.assertFalse(self.store.has_image(IMAGE_URL + "2"))

    async def test_the_import_sends_the_missing_images_before_the_messages_and_retries_what_teams_did_not_take(self):
        other = message_keeper.Store(self.root, "eric")
        other.create()
        other.save_image(IMAGE_URL, {"contentType": "image/png", "data": "AQID"})
        other.save_image(IMAGE_URL + "2", {"contentType": "image/png", "data": "BA=="})
        entries = [{"conversationId": CONVERSATION_ID, "message": {"id": str(index), "content": "x"}} for index in range(3)]
        other.append(entries, date(2026, 12, 16))
        calls = []
        failures = [teams_graph.TeamsGraphError("Teams is reloading")]

        def run(request, cdp_url):
            calls.append(request)
            if request["action"] == "missingImages":
                return [IMAGE_URL + "2"]
            if request["action"] == "keep" and failures:
                raise failures.pop()
            return {}

        importer = message_keeper.Importer(self.store)
        with mock.patch.object(teams_graph, "run", run), \
                mock.patch.object(message_keeper, "IMPORT_BATCH", 2), \
                mock.patch.object(message_keeper, "KEEP_ATTEMPTS", 1), \
                mock.patch.object(message_keeper, "log") as log:
            await message_keeper.import_kept(9333, importer)
            self.assertFalse(importer.started)
            await message_keeper.import_kept(9333, importer)
        self.assertTrue(importer.started)
        self.assertEqual([call["action"] for call in calls], ["missingImages", "storeImages", "keep", "keep", "keep"])
        self.assertEqual(calls[1], {"action": "storeImages", "images": [{"url": IMAGE_URL + "2", "contentType": "image/png", "data": "BA=="}]})
        self.assertEqual([[entry["message"]["id"] for entry in call["messages"]] for call in calls[2:]], [["0", "1"], ["0", "1"], ["2"]])
        self.assertEqual([call.args[0] for call in log.call_args_list], ["Could not keep 2 messages in Teams: Teams is reloading"])

    async def test_the_kept_messages_of_this_machine_are_pushed_to_the_other_one(self):
        peer = Path(self.directory.name) / "peer"
        peer.write_text("echo eric@laptop\n")
        commands = []
        outcomes = [subprocess.CompletedProcess([], 255, "", "ssh: connect to host laptop port 22: No route to host"), subprocess.CompletedProcess([], 0, "", "")]
        real_run = subprocess.run

        def run(command, **options):
            if command[0] == "sh":
                return real_run(command, **options)
            commands.append(command)
            return outcomes.pop(0)

        sync = message_keeper.Sync(self.store, peer, ".local/share/teams-claude/kept/iop")
        with mock.patch.object(message_keeper.subprocess, "run", run), \
                mock.patch.object(message_keeper, "SYNC_DELAY_SECONDS", 0), \
                mock.patch.object(message_keeper, "SYNC_RETRY_SECONDS", 0), \
                mock.patch.object(message_keeper, "log") as log:
            task = asyncio.create_task(sync.run())
            while outcomes:
                await asyncio.sleep(0.01)
            await asyncio.sleep(0.05)
            task.cancel()
        self.assertEqual(commands[0], [
            "rsync", "-a", "--delete", "--mkpath", "-e", "ssh -o BatchMode=yes -o ConnectTimeout=10",
            f"{self.store.own}/", "eric@laptop:.local/share/teams-claude/kept/iop/",
        ])
        self.assertEqual(len(commands), 2)
        self.assertEqual([call.args[0] for call in log.call_args_list], [
            "Could not send the kept messages to the other machine, retrying every 0 s: rsync failed with exit code 255: ssh: connect to host laptop port 22: No route to host",
            "The kept messages reach the other machine again",
        ])

    async def test_without_another_machine_or_with_a_failing_peer_command_nothing_is_pushed(self):
        missing = Path(self.directory.name) / "missing"
        with mock.patch.object(message_keeper, "log") as log:
            await message_keeper.Sync(self.store, missing, "kept").run()
        self.assertEqual([call.args[0] for call in log.call_args_list], [f"No other machine in {missing}: the kept messages stay on this one"])
        failing = Path(self.directory.name) / "failing"
        failing.write_text("echo nope >&2; exit 3")
        with self.assertRaisesRegex(OSError, f"the command of {failing} failed: nope"):
            message_keeper.Sync(self.store, failing, "kept").destination()


if __name__ == "__main__":
    unittest.main()
