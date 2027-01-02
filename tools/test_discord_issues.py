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
            item = dict(data, id=1, number=7 + len(items), state="open", user={"login": bridge.BOT})
            if "labels" in item:
                item["labels"] = [{"name": label} for label in data["labels"]]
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
        self.assertEqual(self.issues[0]["labels"], [{"name": "bug"}])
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
        self.assertEqual(self.issues[0]["labels"], [{"name": "enhancement"}])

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


    def test_identical_posts_get_separate_issues_even_with_manual_match(self):
        manual = dict(number=1, title=self.thread["name"], body=self.post["content"],
                      user={"login": "maintainer"}, state="open")
        self.issues.append(manual)
        self.messages = [self.post]
        bridge.main()
        first = self.issues[-1]
        self.thread["id"] = self.post["id"] = "1587900000000000001"
        self.messages = [self.post]
        bridge.main()
        bridge.main()
        self.assertEqual(len(self.issues), 3)
        self.assertEqual(first["title"], self.issues[-1]["title"])
        self.assertNotEqual(first["number"], self.issues[-1]["number"])
        self.assertEqual(manual["body"], self.post["content"])
        self.assertIn(self.thread["id"], self.issues[-1]["body"])
        self.assertFalse(self.comments)

    def test_preview_of_existing_issue_is_read_only(self):
        bridge.main()
        self.writes.clear()
        self.post["content"] = "Edited during preview"
        self.messages[1]["content"] = "Updated reply"
        os.environ["QUAI_DISCORD_MODE"] = "preview"
        bridge.main()
        self.assertFalse(self.writes)

    def test_manual_duplicate_stays_closed(self):
        bridge.main()
        self.issues[0].update(state="closed", state_reason="duplicate")
        bridge.main()
        self.assertEqual(len(self.issues), 1)
        self.assertIn("duplicate", self.messages[0]["content"])
        self.assertEqual(self.issues[0]["state"], "closed")

    def test_votes(self):
        first = dict(id="1", reactions=[dict(emoji=dict(name="👍"))])
        with patch.object(bridge, "request", side_effect=[
                [dict(id="1"), dict(id="2", bot=True)], [dict(id="1"), dict(id="3")]]):
            self.assertEqual(bridge.voters("url", first, {}), {"1", "3"})
        self.messages = [self.post]
        with patch.object(bridge, "voters", side_effect=[{"1", "3"}, {"1", "3"}, set()]):
            bridge.main()
            bridge.main()
            self.assertEqual(len(self.comments), 1)
            self.assertIn("**2**", self.comments[0]["body"])
            bridge.main()
            self.assertIn("**0**", self.comments[0]["body"])

    def test_archive_pages(self):
        batch = dict(threads=[self.thread], has_more=False)
        with patch.object(bridge, "request", side_effect=[dict(threads=[]), batch, batch]):
            self.assertEqual(list(bridge.threads(0)), [self.thread])

    def test_archive_restored_and_lock_respected(self):
        self.thread["thread_metadata"] = dict(archived=True, locked=True)
        args = (self.thread, [], "bot", dict(number=7, state="open"), "bug")
        with patch.object(bridge, "request") as api:
            bridge.tracking(*args)
            api.assert_not_called()
            self.thread["thread_metadata"]["locked"] = False
            api.side_effect = [None, TimeoutError, None]
            with self.assertRaises(TimeoutError):
                bridge.tracking(*args)
            self.assertEqual(api.call_args.args[1], {"archived": True})

    def test_status(self):
        for state, reason, expected in [("open", None, "open"),
                                        ("open", "reopened", "reopened"),
                                        ("closed", "not_planned", "not planned"),
                                        ("closed", None, "closed"),
                                        ("closed", "completed", "implemented")]:
            self.assertTrue(bridge.status(dict(state=state, state_reason=reason),
                                          "enhancement").endswith(expected))
        self.assertIn("in progress", bridge.status(
            dict(state="open", labels=[{"name": "In progress"}]), "bug"))
        self.assertIn("duplicate", bridge.status(
            dict(state="closed", labels=[{"name": "duplicate"}]), "bug"))


if __name__ == "__main__":
    unittest.main()
