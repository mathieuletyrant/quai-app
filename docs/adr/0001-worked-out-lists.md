# Worked-out lists

A list the app shows (To fix, the requests waiting, Free up space, For you) is a worked-out list: Quai Home
works it out and keeps it, and every screen reads that one working out, and so does every
notification about it: To fix's. The requests waiting notify from the request flow's own watch, as
alerts do. Worked out each time it was read, with notifications from a
separate check every 10 minutes, a fix could show on To fix minutes before its notification came,
and the app and the notifications could disagree about the same fix.

The rules each worked-out list follows:

1. Its own pace only where something comes from it while nobody looks: every 2 minutes for To fix
   (its notifications), every 10 minutes for Upcoming's own reads (the space back it remembers at
   night). A list that is only shown (the requests waiting, Free up space, For you) has none: it is
   worked out when it is read and the one kept is too old (2 minutes, 15 minutes, an hour), and
   reads nothing while nobody looks. How old a service's answer may be is said by the read itself,
   the same for every list (`Read.keptMs`): a few seconds for what moves (the queues, the torrents),
   a minute by default, 10 minutes for what moves least (the libraries, what's missing, the grabs).
   A pull and an action read it all anew; a service's webhook reads its own anew.
2. One with its own pace is worked out at startup. The app waits for a working out rather than
   seeing an empty list; how long a reader waited is in Quai Home's log.
3. Worked out again right after an action that changes it (Keep, Let it go, hide, the kinds
   watched…). The action answers without waiting for it; whoever reads the list meanwhile does, and never
   gets the one from before the action. A change made from another screen is a write to a service
   (`HomeReads.writtenSoFar`): a list worked out before a write to a service it follows is never
   served again, and its next reader has it worked out. No list names the actions it follows.
4. A pull works it out again, reading the services anew. The other iPhones are notified of what's
   new; the one that pulled isn't: it has just seen it. After a change made from another screen,
   whoever reads the list first has seen what's new: when that is the list's own pace, the iPhone
   that acted is notified like the others of a fix its action brought (a tracker enabled with a
   ratio still low).
5. A service that didn't answer keeps its last items, with since when it is silent, and isn't
   notified again when it answers. A service removed from the configuration loses its items at once.
6. An item is notified when it enters the list, to each iPhone that wants its kind. A planned
   deletion's last-day reminder stays.
7. A list that notifies is worked out even while no iPhone wants a notification; an iPhone that starts wanting one
   starts from the list as it is, without a notification for what is already there.

Upcoming's deletions and stuck removals are the To fix list's, so both screens show the same; its
rows are put together when served, from its own reads and the To fix list as each was last worked
out. A service's webhook no longer has Upcoming read again before its next working out (10
minutes at most): a pull does.

## Considered Options

- **Worked out on each read, notifications from their own check**: what To fix did. Cheap when
  nobody looks, but two workings out of one list, minutes apart.
- **Every list at its own pace** (until issue 563): the requests waiting every 2 minutes, Free up
  space every 15, For you every hour, so their screens opened at once. They notify nothing, so
  they read the services day and night for nobody: a loop is kept only where something comes from it.
- **A watch's snapshot**: alerts already follow the model (a watch keeps what it last saw); they stay
  as they are.
