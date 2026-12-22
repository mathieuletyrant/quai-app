# Worked-out lists

A list the app shows (To fix, the requests waiting, Free up space) is a worked-out list: Quai Home
works it out on its own and keeps it, and every screen reads that one working out, and so does every
notification about it: To fix's. The requests waiting notify from the request flow's own watch, as
alerts do. Worked out each time it was read, with notifications from a
separate check every 10 minutes, a fix could show on To fix minutes before its notification came,
and the app and the notifications could disagree about the same fix.

The rules each worked-out list follows:

1. Its own pace, chosen by what it costs to read and how fast it moves: every 2 minutes for To fix
   and the requests waiting, every 10 minutes for Upcoming's own reads, every 15 minutes for Free up
   space. Within a list, what moves least (To fix's libraries, what's missing, the grabs) is read
   again every 10 minutes only. A pull and an action read it all anew; a service's webhook reads its own anew.
2. Worked out at startup; the app waits for that first working out rather than seeing an empty list.
3. Worked out again right after an action that changes it (Keep, Let it go, hide, the kinds
   watched…). The action answers without waiting for it; whoever reads the list meanwhile does, and never
   gets the one from before the action.
4. A pull works it out again, reading the services anew. The other iPhones are notified of what's
   new; the one that pulled isn't: it has just seen it.
5. A service that didn't answer keeps its last items, with since when it is silent, and isn't
   notified again when it answers. A service removed from the configuration loses its items at once.
6. An item is notified when it enters the list, to each iPhone that wants its kind. A planned
   deletion's last-day reminder stays.
7. It is worked out even while no iPhone wants a notification; an iPhone that starts wanting one
   starts from the list as it is, without a notification for what is already there.

Upcoming's deletions and stuck removals are the To fix list's, so both screens show the same; its
rows are put together when served, from its own reads and the To fix list as each was last worked
out. A service's webhook no longer has Upcoming read again before its next working out (10
minutes at most): a pull does.

## Considered Options

- **Worked out on each read, notifications from their own check**: what To fix did. Cheap when
  nobody looks, but two workings out of one list, minutes apart.
- **A watch's snapshot**: alerts already follow the model (a watch keeps what it last saw); they stay
  as they are.
