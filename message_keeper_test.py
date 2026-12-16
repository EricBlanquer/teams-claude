import asyncio
import io
import json
import unittest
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
        with mock.patch.object(teams_graph, "run", run), \
                mock.patch.object(message_keeper, "BATCH_SECONDS", 0), \
                mock.patch.object(message_keeper, "KEEP_RETRY_SECONDS", 0):
            keeper = asyncio.create_task(message_keeper.keep(9333, queue))
            while outcomes:
                await asyncio.sleep(0.01)
            keeper.cancel()
        batch = {"action": "keep", "messages": [{"conversationId": CONVERSATION_ID, "message": first}, {"conversationId": CONVERSATION_ID, "message": second}]}
        self.assertEqual(calls, [(batch, "http://127.0.0.1:9333"), (batch, "http://127.0.0.1:9333")])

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


if __name__ == "__main__":
    unittest.main()
