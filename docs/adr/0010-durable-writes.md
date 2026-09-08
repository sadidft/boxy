# 0010: Repository writes resolve only after IndexedDB has committed

Status: Accepted (2026-09)

## Context

`y-indexeddb` appends every Yjs update to IndexedDB in its own transaction and never exposes when that transaction
completes. A repository call such as `updateTab` therefore resolved as soon as the in-memory doc had changed, while
the write was still queued. Under load (2 vCPU CI runner) a reload or navigation issued right after the promise
resolved unloaded the page before the commit, and the change was gone. The same window existed between a Dexie
write and a navigation, and `removeCard` removed the Card from the doc before the Trash row was written, so an
unload in between lost the Card entirely. The e2e suite showed this as three flaky tests; a user would see it as
"I renamed the Tab, pressed F5, and the old name came back".

## Decision

- `ydoc.ts` registers its own `update` observer after y-indexeddb's and opens an empty readwrite transaction on
  the same object store. IndexedDB starts overlapping readwrite transactions in creation order, so the empty
  transaction completes only after the update before it has committed. The count of open transactions per doc
  drives `whenWritten(boxId)`; `flushProjections` awaits it, and every `withBox` call already ends with
  `flushProjections`. A repository promise now means "on disk".
- Operations that span the two databases write in the safe order: the Trash row (Dexie) first, then the removal
  from the doc (Yjs). An unload in between leaves a duplicate that the next restore or purge resolves, never a hole.
  This applies to `removeCard`, `removeTab` and `bulkTrash`; `removeBox` already stored its snapshot first.
- The storage indicator in the Omnibar turns amber while a commit is outstanding for more than 300 ms and reads
  "Writing to this device." in the tooltip, so a slow disk is visible instead of silent.
- Tests do not sleep before a reload. They wait for the UI signal that follows the resolved promise (dialog
  hidden, toast shown) and then reload, which is exactly what a user does.

## Alternatives considered

- Waiting a fixed time in tests before `reload()`: hides the bug from CI, not from users. Rejected.
- `beforeunload` handlers that flush: unload cannot wait for asynchronous IndexedDB work; a handler cannot make a
  queued transaction commit faster. Rejected.
- Replacing y-indexeddb with a custom persistence layer that returns promises: more code to own for the same
  guarantee; the transaction-ordering rule gives the same signal with one observer. Kept as an option if
  y-indexeddb is replaced for other reasons (for example sharded updates for very large Boxes).
- Writing the Trash row and the doc change in one transaction: impossible across two databases (the doc has its
  own database per Box). Ordering is the practical equivalent.

## Consequences

- Each write costs one extra (empty) IndexedDB transaction, a fraction of a millisecond; measured e2e wall time
  did not change.
- `src/data/durability.test.ts` reads the doc back from IndexedDB after the promise resolves and fails when the
  wait is removed. Cross-database ordering is asserted in the same file.
- The `OpenDoc` record gained `pending` and `waiters`; `pendingWrites()` and `onPendingWrites()` are the public
  read-side for UI.
