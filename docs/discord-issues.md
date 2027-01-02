# Discord issues

Each new eligible post in #bugs or #feature-requests creates one GitHub issue
with the bug or enhancement label. Two posts with the same title and body
create separate issues. Maintainers close duplicates manually on GitHub.

## Enable on main

1. Give the Discord bot Message Content Intent, View Channel, Read Message
   History and Send Messages in Threads for both forums. Give it Manage Threads
   there to restore archived threads after updating the status. Keep the bot
   out of unrelated channels. Check that the two GitHub labels exist.
2. Save the Discord bot token as the Actions repository secret
   `QUAI_DISCORD_TOKEN`. The workflow uses GitHub's built-in token for issues.
3. Include this notice in both forum guidelines before choosing a cutoff.
   The first sentence must match exactly.

   > Posts and replies here are copied to public GitHub issues. Attachments
   > stay on Discord. Never paste private logs, diagnostic reports, credentials
   > or personal details. Editing or deleting a message may leave a public copy.

4. Set the Actions variable `QUAI_DISCORD_START` to an ISO 8601 timestamp
   with timezone after the notices went live. Do not backdate the cutoff.
   Run **Discord issues** in **preflight** to check forum identities and labels.
   Run **preview** to see thread IDs and proposed issue creation or reuse.
   Neither mode writes to GitHub or Discord.
5. Set `QUAI_DISCORD_LIVE=yes` to enable writes. Run **sync** twice and
   check that one eligible post creates only one issue. The scheduled job
   runs every 15 minutes. Unset the live variable and cancel active runs to
   stop writes. Disable the workflow to stop reads.

## Behaviour and limits

- Only public active or archived threads created since the cutoff qualify.
  Pinned guides, bots, webhooks, empty or filtered posts and files are excluded.
  Text filtering is best effort. A report pasted inline may still become public.
- The GitHub issue links to Discord and includes the forum tags. Human replies
  become comments. Edits update managed text blocks. Keep the HTML markers
  and bot tracking message intact. Titles are set once. Deletions do not sync.
- A per-post comment counts unique people using the forum default reaction
  (fallback 👍). Normal and burst reactions from the same person count once.
- The Discord tracking reply links to GitHub and reflects the issue status.
  The bot recognizes the in progress and duplicate labels, plus GitHub state
  reasons for reopened, duplicate, not planned and completed. Completed maps to
  fixed for bugs or implemented for requests. This describes issue status only.
  Locked threads stay locked. An archived thread may briefly reopen for an edit.
- The workflow reads the issue and comment history each run. A list reaching
  10,000 entries stops the job. Inspect failed runs and retry after correcting
  permissions or transient errors. Previously published copies may need manual
  removal after a privacy incident.

Run `python3 -B tools/test_discord_issues.py` with Python 3.11+ for offline tests.
