import os
import unittest
from unittest.mock import patch

import discord_issues as bridge


class BridgeTest(unittest.TestCase):
    def setUp(self):
        self.thread = dict(id="1587900000000000000", parent_id=list(bridge.FORUMS)[0],
                           type=11, name="Tile missing", applied_tags=["1"])
        self.post = dict(id=self.thread["id"], type=0, timestamp="2026-12-30T00:00:00Z", content="Missing on iOS",
                         attachments=[{"url": "private.zip"}],
                         author={"id": "1", "username": "sensitive"})
        self.messages = [dict(self.post, id="22", type=19, content="Same here"), self.post]
        self.issues, self.comments, self.writes = [], [], []
        self.notice = bridge.NOTICE
        env = patch.dict(os.environ, QUAI_DISCORD_START="2025-01-01T00:00:00+00:00",
                         QUAI_DISCORD_LIVE="yes")
        env.start()
        self.addCleanup(env.stop)
        mock = patch.object(bridge, "request", self.api)
        mock.start()
        self.addCleanup(mock.stop)

    def api(self, path, data=None, method=None):
        if data:
            self.writes.append(data)
            if path.startswith(bridge.DISCORD):
                self.messages[0:1 if method else 0] = [
                    dict(data, author=dict(id="bot", bot=True), type=0, id="99")]
                return
            items = self.comments if "/comments" in path else self.issues
            if method == "PATCH":
                items[0].update(data)
                return
            item = dict(data, id=1, number=7, state="open", user={"login": bridge.BOT})
            items.append(item)
            return item
        if "/archived/" in path:
            return dict(threads=[], has_more=False)
        if "/messages?" in path:
            return self.messages
        if "/issues?" in path:
            return self.issues
        if "/comments?" in path:
            return self.comments
        if path.endswith("/active"):
            return {"threads": [self.thread]}
        return dict(id="bot", guild_id=bridge.GUILD, type=15, topic=self.notice,
                    available_tags=[dict(id="1", name="Widgets")])

    def test_repeat_and_edits(self):
        bridge.main()
        bridge.main()
        self.assertEqual(len(self.writes), 3)
        self.assertEqual(self.issues[0]["labels"], ["bug"])
        self.assertIn("Widgets", self.issues[0]["body"])
        self.assertNotIn("sensitive", str(self.writes))
        self.assertNotIn("private.zip", str(self.writes))
        self.issues[0]["body"] += "\nMaintainer note"
        self.post["content"] = "Updated description"
        self.messages[1]["content"] = "Updated reply"
        self.issues[0].update(state="closed", state_reason="completed")
        bridge.main()
        self.assertIn("Updated description", self.issues[0]["body"])
        self.assertIn("Maintainer note", self.issues[0]["body"])
        self.assertIn("Updated reply", self.comments[0]["body"])
        self.assertIn("fixed", self.messages[0]["content"])
        self.issues[0]["state"] = "open"
        bridge.main()
        self.assertIn("open", self.messages[0]["content"])

    def test_feature(self):
        self.thread["parent_id"] = list(bridge.FORUMS)[1]
        bridge.main()
        self.assertEqual(self.issues[0]["labels"], ["enhancement"])

    def test_scope(self):
        for changes in (dict(flags=2), dict(type=12), dict(parent_id="other"), dict(id="1")):
            self.assertFalse(bridge.eligible(self.thread | changes, 1700000000000))
        self.post["author"]["bot"] = True
        bridge.main()
        self.assertFalse(self.writes)

    def test_notice(self):
        self.notice = None
        with self.assertRaises(ValueError):
            bridge.main()
        self.assertFalse(self.writes)

    def test_preview(self):
        os.environ.pop("QUAI_DISCORD_LIVE")
        bridge.main()
        self.assertFalse(self.writes)

    def test_filter(self):
        self.messages[0]["content"] = "api_key: secret"
        self.post["content"] = "@staff <!-- quai-thread:42 --> https://example.org/log"
        bridge.main()
        self.assertFalse(self.comments)
        for text in ("@staff", "<!-- quai-thread:42", "example.org"):
            self.assertNotIn(text, self.issues[0]["body"])

    def test_offline(self):
        with patch.object(bridge, "request", side_effect=TimeoutError):
            with self.assertRaises(TimeoutError):
                bridge.main()
        self.assertFalse(self.writes)


    @patch("discord_match.classify", return_value=[{"number": 7, "result": "same"}])
    def test_existing_manual_issue_and_replay(self, model):
        original = dict(number=7, state="open", user={"login": "maintainer"},
                        title="iOS tile disappears", body="Keep this", labels=[{"name": "bug"}])
        self.issues.append(original)
        bridge.main()
        self.assertEqual(len(self.issues), 1)
        self.assertEqual(original["body"], "Keep this")
        self.assertIn("quai-source:", self.comments[0]["body"])
        self.assertIn("existing issue", self.messages[0]["content"])
        self.comments[0]["issue_url"] = bridge.GITHUB + "/issues/7"
        bridge.main()
        model.assert_called_once()
        self.assertEqual(len(self.comments), 2)

    @patch("discord_match.classify", return_value=[{"number": 7, "result": "same"}])
    def test_second_discord_thread_links_to_first(self, model):
        bridge.main()
        self.thread["id"] = self.post["id"] = "1587900000000000001"
        self.messages = [self.post]
        self.thread["name"] = "One of my tiles disappeared"
        bridge.main()
        self.assertEqual(len(self.issues), 1)
        self.assertIn("quai-source:1587900000000000001", self.comments[-1]["body"])

    @patch("discord_match.classify", return_value=[{"number": 8, "result": "possible"}])
    def test_uncertain(self, model):
        self.issues.append(dict(number=8, state="open", user=dict(login="owner")))
        bridge.main()
        self.assertIn("Possible duplicate of #8", self.issues[-1]["body"])

    def test_closed_and_regression(self):
        issue = dict(number=3, state="closed", closed_at="2026-03-01T00:00:00Z")
        for date, result, expected in [("2026-01-01", "historical", 3),
                                       ("2026-04-01", "historical", None),
                                       ("2026-04-01", "regression", None),
                                       ("2026-04-01", "same", None)]:
            with patch("discord_match.classify", return_value=[dict(number=3, result=result)]):
                number, _ = bridge.choose(dict(created=date+"T00:00:00Z"), [issue], "bug")
                self.assertEqual(number, expected)

    def test_multiple_candidates_and_unknown_id(self):
        pool = [dict(number=n, state="open") for n in (1, 2)]
        answers = [dict(number=n, result="same") for n in (1, 2)]
        with patch("discord_match.classify", return_value=answers):
            self.assertIsNone(bridge.choose({}, pool, "bug")[0])
            answers.append(dict(number=99, result="same"))
            with self.assertRaises(ValueError):
                bridge.choose({}, pool, "bug")

    def test_exclude_other_types(self):
        pool = [dict(number=1, labels=[tag]) for tag in ("duplicate", "bug")]
        with patch("discord_match.classify") as model:
            self.assertEqual(bridge.choose({}, pool, "enhancement"), (None, ""))
            model.assert_not_called()

    def test_votes(self):
        first = dict(id="1", reactions=[dict(emoji=dict(name="👍"))])
        with patch.object(bridge, "request", side_effect=[
                [dict(id="1"), dict(id="2", bot=True)], [dict(id="1"), dict(id="3")]]):
            self.assertEqual(bridge.voters("url", first, {}), {"1", "3"})
        sync = bridge.Sync([], [], "bot", True)
        sync.mapping = {"a": 7, "b": 7}
        sync.votes["a"] = {"1", "2"}
        sync.tally()
        self.assertFalse(self.writes)
        sync.votes["b"] = {"2", "3"}
        sync.tally()
        self.assertIn("**3**", self.writes[0]["body"])

    def test_archive_pages(self):
        batch = dict(threads=[self.thread], has_more=False)
        with patch.object(bridge, "request", side_effect=[dict(threads=[]), batch, batch]):
            self.assertEqual(list(bridge.threads(0)), [self.thread])

    def test_archive_restored_and_lock_respected(self):
        self.thread["thread_metadata"] = dict(archived=True, locked=True)
        args = (self.thread, [], "bot", dict(number=7, state="open"), "bug", False, "")
        with patch.object(bridge, "request") as api:
            bridge.tracking(*args)
            api.assert_not_called()
            self.thread["thread_metadata"]["locked"] = False
            api.side_effect = [None, TimeoutError, None]
            with self.assertRaises(TimeoutError):
                bridge.tracking(*args)
            self.assertEqual(api.call_args.args[1], {"archived": True})

    def test_status(self):
        for state, reason, expected in [("open", "reopened", "reopened"),
                                        ("closed", "not_planned", "not planned"),
                                        ("closed", "completed", "implemented")]:
            self.assertEqual(bridge.status(dict(state=state, state_reason=reason),
                                           "enhancement"), expected)
        self.assertEqual(bridge.status(dict(state="open", labels=["roadmap: in progress"]),
                                       "bug"), "in progress")

    def test_verified_build_only(self):
        import discord_delivery as delivery
        issue = dict(state="closed", state_reason="completed", labels=[])
        os.environ["QUAI_DISCORD_DELIVERY"] = "yes"
        self.assertEqual(delivery.availability(issue), "")
        issue["labels"] = ["quai: 4.0 (123)"]
        row = dict(id="v", attributes=dict(versionString="4.0", appStoreState="READY_FOR_SALE"))
        with patch.object(delivery, "apple", side_effect=[[row], dict(attributes=dict(version="123"))]):
            self.assertIn("App Store", delivery.availability(issue))
        with patch.object(delivery, "apple", side_effect=[[row], dict(attributes=dict(version="122")), []]):
            self.assertEqual(delivery.availability(issue), "")
        issue["state"] = "open"
        self.assertEqual(delivery.availability(issue), "")

    def test_external_testflight(self):
        import discord_delivery as delivery
        group = dict(id="g", attributes=dict(isInternalGroup=False, publicLinkEnabled=True,
                                             publicLinkId="RpYX68mQ"))
        build = dict(id="b", attributes=dict(version="123", processingState="VALID",
                                             expired=False, expirationDate="2099-01-01T00:00:00Z"))
        for state in ("IN_BETA_TESTING", "WAITING_FOR_BETA_REVIEW"):
            with patch.object(delivery, "apple", side_effect=[
                    [], [group], [build], dict(attributes=dict(externalBuildState=state)),
                    dict(attributes=dict(version="4.0", platform="IOS"))]):
                self.assertEqual(delivery.verified("4.0", "123"),
                                 "TestFlight" if state == "IN_BETA_TESTING" else None)

    def test_announcement_only_once(self):
        content = "TestFlight · Quai 4.0 (123)"
        issue = dict(number=7, state="closed", state_reason="completed")
        with patch.object(bridge, "request") as api:
            bridge.tracking(self.thread, [], "bot", issue, "bug", False, content)
            messages = [dict(call.args[1], author=dict(id="bot"), id="5")
                        for call in api.call_args_list]
            self.assertEqual(len(messages), 2)
            api.reset_mock()
            bridge.tracking(self.thread, messages, "bot", issue, "bug", False, content)
            api.assert_not_called()


if __name__ == "__main__":
    unittest.main()
