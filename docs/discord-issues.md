# Connecting the Quai forums to GitHub

The **Discord issues** workflow runs offline tests on pull requests. After merge,
the scheduled job runs on main every 15 minutes when QUAI_DISCORD_START is set.
Preview sends filtered text to Copilot but writes nothing to either service.
Use preflight before sending real reports to Copilot.

## Rollout

1. Give a dedicated Discord bot Message Content Intent, View Channel, Read Message
   History and Send Messages in Threads on the bugs and feature-requests forums.
   For archived updates give it Manage Threads there. Check inherited permissions.
   Do not grant Administrator. Confirm GitHub has bug and enhancement labels.
2. Store QUAI_DISCORD_TOKEN and QUAI_COPILOT_TOKEN as Actions secrets. Use a
   dedicated Copilot Requests token. Issue writes use the job token. Set
   QUAI_DISCORD_MODEL to a model available to that account if needed.
3. Put the following disclosure in **both** forum guidelines before setting
   QUAI_DISCORD_START. Keep the first sentence verbatim.

   > Posts and replies here are copied to public GitHub issues. GitHub Copilot
   > processes text to identify duplicates. Attachments stay on Discord.
   > Never paste private logs, diagnostic reports, credentials or personal data.
   > Editing or deleting your message may leave a public copy.

4. Set QUAI_DISCORD_START to an ISO 8601 timestamp with timezone after the
   notices went live. Do not backdate it. Run preflight (synthetic matching
   request), then preview. A preview uses real text and may consume Copilot quota.
   Check the model, permissions and a new test discussion before enabling writes.
5. Set QUAI_DISCORD_LIVE to yes when approved. Run sync twice and verify a single
   issue, a single tracking reply and no duplicated comments. To stop writes,
   remove this variable and cancel any active run. Disable the workflow to stop
   processing entirely. Keep the original cutoff for already linked discussions.

## Routing

New public posts are compared with open and closed issues in batches of 30.
Unlabelled issues are candidates too. Copilot sees the title, filtered post,
tags, time, recent replies and public issue excerpts. Its subprocess gets no
Discord or issue write token. Model errors stop routing. Review failures before
retrying. An uncertain or ambiguous match creates a separate issue with links.
An earlier report can match a closed issue only when judged historical and posted
no later than closure. Regressions create a separate issue. The bot never closes
or reopens an issue. A match can be wrong, especially with incomplete version
information. Review the proposed routing in preview.

Keep the bot's HTML markers intact. Reports linked to a pre-existing issue go
into comments. Edits replace only managed blocks. GitHub discussions stay on
GitHub. Deletions and renamed Discord titles do not propagate. For a privacy
incident, pause sync and remove all copies manually, including history where
possible. Secret filtering is best effort. Attachments are never downloaded.

Votes use the forum's default reaction or 👍. Normal and burst votes count once
per person per issue. If a linked post is missing the previous count is retained.
Locked discussions are left locked. A changed tracking reply may temporarily
unarchive an unlocked thread, then restore it. No delivery is inferred from
closure. Reopened status depends on GitHub returning the reopened state reason.

## Optional release tracking and roadmap

For Apple checks use a separate read-only App Store Connect key. Store its
PEM as QUAI_ASC_PRIVATE_KEY, set variables QUAI_ASC_KEY_ID and QUAI_ASC_ISSUER,
then set QUAI_DISCORD_DELIVERY to yes. On a completed issue, maintainers attest
to inclusion with exactly one label of the form `quai: 3.60 (202612311230)`.
Remove the label when reopening or superseding a fix. The bot checks the exact
version and build against the current App Store listing or the active public
Quai TestFlight group. No match means no announcement. Verification covers the
first 50 store versions and 100 groups/builds per response. Apple availability
does not establish which commits a build contains. Each linked thread receives
a separate announcement once per verified channel and build while its receipt
remains present. No automatic archival of active discussions.

For a short board, provide the ID of an existing dedicated bot message in
#roadmap as QUAI_DISCORD_ROADMAP_MESSAGE and set QUAI_DISCORD_ROADMAP to yes.
It replaces that message only. The first six open issues per phase carrying
`roadmap: planned` or `roadmap: in progress` appear. Do not apply both.
Other issue labels or model suggestions cannot establish a roadmap commitment.

## Checks

Run `python3 -B tools/test_discord_issues.py` with Python 3.11 or newer.
The tests use synthetic API responses. Check the first live run for access,
rate limits and model output. Each run reads issue and comment history and
eligible active and archived threads. A list reaching 10,000 entries stops
the job. Re-run after transient errors. The next run rebuilds mappings from
GitHub receipts. Do not run competing writers.
