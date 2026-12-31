import os
import unittest
from unittest.mock import patch

import discord_issues as bridge


class BridgeTest(unittest.TestCase):
    def setUp(self):
        self.thread = dict(id="1587900000000000000", parent_id=list(bridge.FORUMS)[0],
                           type=11, name="Tile missing", applied_tags=["1"])
        self.post = dict(id=self.thread["id"], type=0, content="Missing on iOS",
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


if __name__ == "__main__":
    unittest.main()
