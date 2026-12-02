# Verify the Live Activity pushes

**The promise.** Once every push is sent, the iPhone shows a Live Activity exactly while the
engine runs it (`ActivityWhileRunning`), at the engine's latest change (`LatestShown`), and
never two of the same key (`OneActivity`).

**The harm.** A download that the lock screen shows as still running long after it ended, a
new one that never appears, or a step older than the real one, until the next push.

## Run it

```sh
.claude/skills/verify/live-activity-pushes/verify.sh
```

It needs Java 11+, and takes a few seconds. It downloads TLA+'s `tla2tools.jar` v1.7.4 once
into `~/.cache/quai/` and checks its SHA-256 (or uses `TLA2TOOLS_JAR=<path>`, unchecked). A new
TLA+ version means a new `version` and `sha256` in `verify.sh`, and this table seen unchanged. It checks each invariant on two designs and
compares each result with the one expected today:

| Design (`SendUnderLock`) | `OneActivity` | `ActivityWhileRunning` | `LatestShown` |
| --- | --- | --- | --- |
| `TRUE`: the code as it is, pushes sent holding the permit | pass | pass | pass |
| `FALSE`: sent after the permit is released (the code before `71db126`) | pass | **fail** | **fail** |

The `FALSE` row is the check's own proof that it can fail: it must keep failing.

Exit 0: nothing changed. Exit 1: a result differs from that table, marked `!!`, with TLC's
counterexample. Exit 2: TLC didn't run (a syntax error in the model).
`LiveActivityPushes.cfg` (the code as it is) and `Before.cfg`, next to this file, can be run by hand:
`java -jar tla2tools.jar -deadlock -config Before.cfg LiveActivityPushes.tla`.

## What it found, and the fix

Before `71db126`, `Activities.run` computed the pushes under its one-permit `Semaphore`, and the
Hub sent them after the permit was released. Two fibers do this: the event fiber
(`Hub.layerFed`: `handle` → `apply`) and the heartbeat (`Hub.layer`: `beat`, every 5 s). Their
pushes could reach APNs in the opposite order, and `apnsBody` stamps each push at send time, so
iOS kept whichever arrived last:

1. `LatestShown`: Start (v1, events) then Update (v2, heartbeat); v2 sent first, v1 after: the
   iPhone shows v1 until the next push.
2. `ActivityWhileRunning`: the heartbeat ends an expired activity while an event about the same
   key goes out first as an Update to the old token; the End follows and ends what the engine
   runs again. The other order leaves an activity on the iPhone that never gets its End.

The fix: `Activities.handle(event, send)` and `tick(send)` run `send` (the Hub passes
`notifier.send`) before releasing the permit. Its unit test is "pushes leave in the order the
engine made them, even from two fibers" in `apps/cloud/test/flows/engine.test.ts`: it fails when
the send moves out of the permit. Cost: the permit is held during APNs sends, so events wait for
them (`apns.send` has its own timeout).

## Reading a result

- **A real bug.** The trace's steps exist in the code: each `Compute(f)` is an
  `Activities.run` (under the permit), each `Deliver(f)` is one `Notifier.one` for one iPhone,
  and the order between them is free because nothing orders the two fibers. Tell it as steps
  in those words. If the `/statechart` skill is available, use it to read a TLA+ trace or draw
  the states.
- **A modeling error.** A step the code can't take: a fiber computing while its previous
  pushes are still unsent (each fiber is sequential: `pending[f] = <<>>` guards that), the
  heartbeat starting an activity (onTick never starts one), or an atomic step split where the
  code has no yield. Fix the model, not the property.

## What is covered, and what isn't

Covered, at the sync commit:

| Code | Model |
| --- | --- |
| `packages/domain/src/flows/Activities.ts`: `run` (permit around compute and `send`) | `Compute`, `lock` |
| `packages/domain/src/integrations/Hub.ts`: `apply`, `beat`, `layerFed`, `layer` | the two fibers, `EventChange`/`TickChange` |
| `packages/domain/src/push/Notifier.ts`: `one` (deliveryFor, `channels.startOn`/`apns.broadcast`, `track`'s `closeChannel`) | `Deliver`, `shown` |
| `packages/domain/src/flows/Targeting.ts`: `deliveryFor`, no swipe, a push-to-start token | `Deliver`'s branches |
| `packages/domain/src/flows/Engine.ts`: which pushes `onEvent`/`onTick` can make | `EventChange`, `TickChange` |

Bounds and assumptions: one activity key, one iPhone with its push-to-start token known, Apple
taking every start (its channel then open), no swipe (`dismissed`), at most 7 engine runs for the code as it is and 5 for the design
before the fix. In the code as it is, a fiber's `Deliver` steps happen while it holds the
permit. APNs delivers to one device in the order it receives. Expiry timing is not modeled:
the heartbeat may end a running activity at any step.

Not covered: several iPhones or keys, swiped-away activities, `Notifier.sendTo` (test
buttons), a start Apple refused, channels closed by `Channels.sweep`, timeouts and retries of `apns.send`, Quai Home disconnecting mid-push, and the
iPhone's own play/pause shown at once (`PendingPlayback`).

**Sync commit: `4b199b0`.** The verification describes the files above as they are at this
commit. Before trusting a pass, run
`git diff 4b199b0 -- packages/domain/src/flows/Activities.ts packages/domain/src/push/Notifier.ts packages/domain/src/integrations/Hub.ts packages/domain/src/flows/Targeting.ts packages/domain/src/flows/Engine.ts`.
If one of those diffs touches what the table maps, update the model, then move this commit
forward only after checking the model describes the code at the new commit.

## Changing the model

`LiveActivityPushes.tla`, next to this file. Its header says which code each part stands
for: keep it true. A new property gets a line in `checks` in `verify.sh`, and it is shown failing
on a broken variant first (e.g. setting `shown' = TRUE` on End, like dropping the `closeChannel`
in `Notifier.track`, flips every result). A check never seen failing proves nothing.
