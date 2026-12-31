"""Mirror new Quai forum discussions to GitHub. Run from Actions on main."""
import datetime as dt
import json
import os
import re
import urllib.request
import urllib.parse
import urllib.error
from discord_match import choose, labels
from discord_delivery import availability

DISCORD = "https://discord.com/api/v10"
GUILD = "1574734111665422406"
FORUMS = {"1587833774689882142": "bug", "1587833731702587543": "enhancement"}
REPO = "mathieuletyrant/quai-app"
GITHUB = f"https://api.github.com/repos/{REPO}"
BOT = "github-actions[bot]"
NOTICE = "Posts and replies here are copied to public GitHub issues."


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(path, data=None, method=None):
    if path.startswith(DISCORD + "/"):
        auth = "Bot " + os.environ["QUAI_DISCORD_TOKEN"]
    elif path.startswith(GITHUB + "/"):
        auth = "Bearer " + os.environ["GITHUB_TOKEN"]
    else:
        raise ValueError("Unexpected API destination")
    req = urllib.request.Request(
        path, json.dumps(data).encode() if data else None,
        {"Authorization": auth, "Content-Type": "application/json",
         "User-Agent": "Quai-Forum-Bridge/1.0"}, method=method)
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=25) as response:
        return json.load(response)


def pages(path):
    for page in range(1, 101):
        batch = request(f"{path}&per_page=100&page={page}")
        yield from batch
        if len(batch) < 100:
            return
    raise RuntimeError("Pagination limit reached, refusing incomplete mappings")


def history(path):
    cursor = ""
    while True:
        batch = request(path + "?limit=100" + cursor)
        yield from batch
        if len(batch) < 100:
            return
        cursor = "&before=" + batch[-1]["id"]


def human(message):
    return (message["type"] in (0, 19) and not message["author"].get("bot")
            and not message.get("webhook_id"))


def eligible(thread, start):
    created = (int(thread["id"]) >> 22) + 1420070400000
    return (thread.get("parent_id") in FORUMS and thread["type"] == 11
            and not thread.get("flags", 0) & 2 and created >= start)


def clean(text):
    # Reject likely pasted reports and secrets. Never retrieve attachment bytes.
    if re.search(r"(?i)diagnostic report:|begin .*private key|(?:password|token|api[_ -]?key|authorization)\s*[:=]\s*\S|github_pat_|ghp_|\bBearer\s+\S|\[report\]", text):
        return ""
    text = re.sub(r"(?i)(?:https?://|www\.)\S+", "[link omitted]", text)
    text = re.sub(r"<[@#][^>]+>", "[mention]", text)
    return text.replace("@", "＠").replace("<", "‹").replace(">", "›").strip()


def index(items, kind):
    result = {}
    for item in items:
        if item["user"]["login"] != BOT or "pull_request" in item:
            continue
        match = re.search(rf"<!-- quai-{kind}:(\d+) -->", item.get("body") or "")
        if match:
            if match[1] in result:
                raise ValueError("Duplicate Discord marker")
            result[match[1]] = item
    return result


def region(kind, mid, content):
    return f"<!-- quai-{kind}:{mid} -->\n{content}\n<!-- /quai-{kind} -->"


def update(path, item, kind, mid, content):
    body = item["body"]
    begin = body.index(f"<!-- quai-{kind}:{mid} -->")
    end = f"<!-- /quai-{kind} -->"
    tail = body.index(end, begin) + len(end)
    new = body[:begin] + region(kind, mid, content) + body[tail:]
    if new != body:
        request(path, {"body": new}, "PATCH")


def quote(text):
    return "~~~~~text\n" + text.replace("~", "～") + "\n~~~~~"


def status(issue, kind):
    tags = labels(issue)
    if "duplicate" in tags or issue.get("state_reason") == "duplicate":
        return "duplicate"
    if issue["state"] == "open":
        if issue.get("state_reason") == "reopened":
            return "reopened"
        if tags & {"in progress", "roadmap: in progress"}:
            return "in progress"
        if tags & {"planned", "roadmap: planned"}:
            return "planned"
        return "open"
    if issue.get("state_reason") == "not_planned":
        return "not planned"
    if issue.get("state_reason") == "completed":
        return "fixed" if kind == "bug" else "implemented"
    return "closed"


def voters(path, first, forum):
    default = forum.get("default_reaction_emoji") or {}
    target = default.get("emoji_id") or default.get("emoji_name") or "👍"
    ids = set()
    for reaction in first.get("reactions", []):
        emoji = reaction["emoji"]
        if (emoji.get("id") or emoji["name"]) != target:
            continue
        name = emoji["name"] + (":" + emoji["id"] if emoji.get("id") else "")
        url = path + "/" + first["id"] + "/reactions/" + urllib.parse.quote(name, safe="")
        for mode in (0, 1):
            after = "0"
            while True:
                people = request(f"{url}?type={mode}&limit=100&after={after}")
                ids.update(p["id"] for p in people if not p.get("bot"))
                if len(people) < 100:
                    break
                after = people[-1]["id"]
    return ids


def threads(start):
    seen = set()
    active = request(f"{DISCORD}/guilds/{GUILD}/threads/active")["threads"]
    for thread in active:
        if eligible(thread, start):
            seen.add(thread["id"])
            yield thread
    for cid in FORUMS:
        url = f"{DISCORD}/channels/{cid}/threads/archived/public?limit=100"
        cursor = ""
        while True:
            batch = request(url + cursor)
            for thread in batch["threads"]:
                if eligible(thread, start) and thread["id"] not in seen:
                    seen.add(thread["id"])
                    yield thread
            if not batch["has_more"]:
                break
            timestamp = batch["threads"][-1]["thread_metadata"]["archive_timestamp"]
            if dt.datetime.fromisoformat(timestamp).timestamp() * 1000 < start:
                break
            cursor = "&before=" + urllib.parse.quote(timestamp, safe="")


def comment(number, records, kind, mid, content):
    old = records.get(mid)
    if old:
        update(f"{GITHUB}/issues/comments/{old['id']}", old, kind, mid, content)
    else:
        records[mid] = request(f"{GITHUB}/issues/{number}/comments",
                               {"body": region(kind, mid, content)})


def tracking(thread, messages, bot, issue, kind, existing, delivered):
    number = issue["number"]
    prefix = f"GitHub #{number} · "
    text = prefix + status(issue, kind) + f" · <https://github.com/{REPO}/issues/{number}>"
    if existing:
        text += "\nLinked to an existing issue."
    if delivered:
        text += "\nVerified availability: " + delivered
    mine = [m for m in messages if m["author"]["id"] == bot]
    old = next((m for m in mine if m["content"].startswith(prefix)), None)
    notice = f"Available now · {delivered} · GitHub #{number}"
    announce = delivered and all(m["content"] != notice for m in mine)
    changed = not old or old["content"] != text
    meta = thread.get("thread_metadata", {})
    if meta.get("locked") or not (changed or announce):
        return
    channel = DISCORD + "/channels/" + thread["id"]
    path = channel + "/messages"
    archived = meta.get("archived", False)
    if archived:
        request(channel, {"archived": False}, "PATCH")
    try:
        if changed:
            data = {"content": text, "allowed_mentions": {"parse": []}}
            if old:
                request(path + "/" + old["id"], data, "PATCH")
            else:
                request(path, data)
        if announce:
            request(path, {"content": notice, "allowed_mentions": {"parse": []}})
    finally:
        if archived:
            request(channel, {"archived": True}, "PATCH")


class Sync:
    def __init__(self, issues, comments, bot, live):
        self.bot, self.live = bot, live
        self.issues = {i["number"]: i for i in issues if "pull_request" not in i}
        self.direct = index(issues, "thread")
        self.links = index(comments, "source")
        self.replies = index(comments, "reply")
        self.tallies = index(comments, "votes")
        self.mapping = {tid: i["number"] for tid, i in self.direct.items()}
        for tid, row in self.links.items():
            number = int(row["issue_url"].rsplit("/", 1)[1])
            if number not in self.issues or tid in self.mapping:
                raise ValueError("Ambiguous Discord source")
            self.mapping[tid] = number
        self.votes = {}

    def route(self, tid, report, content):
        kind = report["kind"]
        if tid in self.mapping:
            number = self.mapping[tid]
            issue = self.issues[number]
            if self.live:
                if tid in self.direct:
                    update(f"{GITHUB}/issues/{number}", issue, "thread", tid, content)
                else:
                    comment(number, self.links, "source", tid, content)
            return issue
        number, note = choose(report, self.issues.values(), kind)
        if not self.live:
            print("Preview", tid, number or "new", note)
            return None
        if number:
            comment(number, self.links, "source", tid, content)
            issue = self.issues[number]
        else:
            body = region("thread", tid, content)
            issue = request(GITHUB + "/issues", {
                "title": report["title"], "body": body + ("\n\n" + note if note else ""),
                "labels": [kind]})
            number = issue["number"]
            self.direct[tid] = self.issues[number] = issue
        self.mapping[tid] = number
        return issue

    def mirror(self, thread, forum):
        tid = thread["id"]
        kind = FORUMS[thread["parent_id"]]
        path = f"{DISCORD}/channels/{tid}/messages"
        messages = list(history(path))
        starter = next((m for m in messages if m["id"] == tid), None)
        if not starter or not human(starter):
            return
        title, text = clean(thread["name"]), clean(starter["content"])
        if not title or not text:
            print("Skipped empty or sensitive post", tid)
            return
        link = f"https://discord.com/channels/{GUILD}/{tid}"
        tags = [clean(t["name"]) for t in forum["available_tags"]
                if t["id"] in thread.get("applied_tags", [])]
        content = f"[Discord discussion]({link})\n\nTags: {', '.join(tags)}\n\n" + quote(text)
        replies = [(m["id"], clean(m["content"])) for m in reversed(messages)
                   if m["id"] != tid and human(m)]
        report = dict(title=title, body=text, kind=kind, tags=tags,
                      created=starter["timestamp"], context=[r[1][:500] for r in replies[-5:]])
        issue = self.route(tid, report, content)
        if not issue:
            return
        for mid, body in replies:
            if body:
                comment(issue["number"], self.replies, "reply", mid,
                        f"[Discord reply]({link}/{mid})\n\n" + quote(body))
        self.votes[tid] = voters(path, starter, forum)
        if self.live:
            tracking(thread, messages, self.bot, issue, kind, tid in self.links, availability(issue))

    def tally(self):
        for number in set(self.mapping.values()):
            sources = [tid for tid, n in self.mapping.items() if n == number]
            if not all(tid in self.votes for tid in sources):
                continue
            count = len(set().union(*(self.votes[tid] for tid in sources)))
            if self.live and (count or str(number) in self.tallies):
                comment(number, self.tallies, "votes", str(number),
                        f"Discord votes: **{count}** across {len(sources)} linked post(s).")


def roadmap(issues):
    # The configured message must already be owned by this Discord bot.
    mid = os.environ["QUAI_DISCORD_ROADMAP_MESSAGE"]
    if not mid.isdecimal():
        raise ValueError("Invalid roadmap message")
    path = f"{DISCORD}/channels/1587833697619542157/messages/{mid}"
    old = request(path)
    lines = ["**Quai roadmap**"]
    for phase in ("in progress", "planned"):
        lines.append(f"\n**{phase.title()}**")
        rows = [i for i in issues if i["state"] == "open"
                and "roadmap: " + phase in labels(i)]
        for issue in rows[:6]:
            title = clean(issue["title"]).replace("`", "'").replace("\n", " ")[:48]
            lines.append(f"[`{title}`](https://github.com/{REPO}/issues/{issue['number']})")
        if not rows:
            lines.append("—")
    text = "\n".join(lines)
    if old["content"] != text:
        request(path, {"content": text, "allowed_mentions": {"parse": []}}, "PATCH")


def main():
    start = dt.datetime.fromisoformat(os.environ["QUAI_DISCORD_START"])
    if not start.tzinfo:
        raise ValueError("An explicit time zone is required")
    live = (os.getenv("QUAI_DISCORD_LIVE") == "yes"
            and os.getenv("QUAI_DISCORD_MODE", "sync") == "sync")
    bot = request(DISCORD + "/users/@me")["id"]
    forums = {}
    for cid, label in FORUMS.items():
        channel = request(DISCORD + "/channels/" + cid)
        if channel["guild_id"] != GUILD or channel["type"] != 15:
            raise ValueError("Unexpected forum")
        if live and NOTICE not in (channel.get("topic") or ""):
            raise ValueError("Missing public mirroring notice")
        forums[cid] = channel
        request(GITHUB + "/labels/" + label)
    if os.getenv("QUAI_DISCORD_MODE") == "preflight":
        from discord_match import classify
        result = classify({"title": "Widget freezes"}, [{"number": 1, "title": "Widget freezes"}])
        if not isinstance(result, list):
            raise ValueError("Unexpected Copilot response")
        print("Read-only forum, label and model checks passed")
        return
    sync = Sync(list(pages(GITHUB + "/issues?state=all")),
                list(pages(GITHUB + "/issues/comments?sort=created")), bot, live)
    failures = 0
    for thread in threads(start.timestamp() * 1000):
        try:
            sync.mirror(thread, forums[thread["parent_id"]])
        except urllib.error.HTTPError as error:
            if error.code not in (403, 404):
                raise
            print("Inaccessible resource for thread", thread["id"], error.code)
            failures += 1
    sync.tally()
    if failures:
        raise RuntimeError("Review inaccessible discussions or API permissions")
    if os.getenv("QUAI_DISCORD_ROADMAP") == "yes" and live:
        roadmap(sync.issues.values())


if __name__ == "__main__":
    main()
