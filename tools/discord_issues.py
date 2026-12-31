"""Mirror new Quai forum discussions to GitHub. Run from Actions on main."""
import datetime as dt
import json
import os
import re
import urllib.request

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


def mirror(thread, tags, issues, bot, live):
    tid = thread["id"]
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
    names = [clean(tags[k]) for k in thread.get("applied_tags", []) if k in tags]
    content = f"[Discord discussion]({link})\n\nTags: {', '.join(names)}\n\n" + quote(text)
    issue = issues.get(tid)
    if not live:
        print("Preview", tid, "linked" if issue else "new")
        return
    if not issue:
        issue = request(GITHUB + "/issues", {
            "title": title, "body": region("thread", tid, content),
            "labels": [FORUMS[thread["parent_id"]]]})
        issues[tid] = issue
    else:
        update(f"{GITHUB}/issues/{issue['number']}", issue, "thread", tid, content)

    number = issue["number"]
    replies = [m for m in reversed(messages) if m["id"] != tid and human(m)]
    if replies:
        comments = index(pages(f"{GITHUB}/issues/{number}/comments?sort=created"), "reply")
        for reply in replies:
            mid = reply["id"]
            body = clean(reply["content"])
            if not body:
                continue
            content = f"[Discord reply]({link}/{mid})\n\n" + quote(body)
            if mid in comments:
                update(f"{GITHUB}/issues/comments/{comments[mid]['id']}",
                       comments[mid], "reply", mid, content)
            else:
                request(f"{GITHUB}/issues/{number}/comments",
                        {"body": region("reply", mid, content)})

    prefix = f"GitHub #{number} · "
    status = issue["state"]
    if status == "closed" and issue.get("state_reason") == "completed":
        status = "fixed" if FORUMS[thread["parent_id"]] == "bug" else "implemented"
    content = prefix + status + f" · <https://github.com/{REPO}/issues/{number}>"
    previous = next((m for m in messages if m["author"]["id"] == bot
                     and m["content"].startswith(prefix)), None)
    data = {"content": content, "allowed_mentions": {"parse": []}}
    if not previous:
        request(path, data)
    elif previous["content"] != content:
        request(path + "/" + previous["id"], data, "PATCH")


def quote(text):
    # Fence untrusted text, including Markdown links and closing keywords.
    return "~~~~~text\n" + text.replace("~", "～") + "\n~~~~~"


def main():
    start = dt.datetime.fromisoformat(os.environ["QUAI_DISCORD_START"])
    if not start.tzinfo:
        raise ValueError("An explicit time zone is required")
    live = os.getenv("QUAI_DISCORD_LIVE") == "yes"
    bot = request(DISCORD + "/users/@me")["id"]
    tags = {}
    for cid, label in FORUMS.items():
        channel = request(DISCORD + "/channels/" + cid)
        if channel["guild_id"] != GUILD or channel["type"] != 15:
            raise ValueError("Unexpected forum")
        if live and NOTICE not in (channel.get("topic") or ""):
            raise ValueError("Missing public mirroring notice")
        tags[cid] = {tag["id"]: tag["name"] for tag in channel["available_tags"]}
        request(GITHUB + "/labels/" + label)
    issues = index(pages(GITHUB + "/issues?state=all"), "thread")
    threads = request(f"{DISCORD}/guilds/{GUILD}/threads/active")["threads"]
    for thread in threads:
        if eligible(thread, start.timestamp() * 1000):
            mirror(thread, tags[thread["parent_id"]], issues, bot, live)


if __name__ == "__main__":
    main()
