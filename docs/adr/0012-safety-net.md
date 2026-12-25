# 0012: A safety net that keeps the data reachable when the interface fails

Status: Accepted (2026-09)

## Context

Boxy keeps everything in one browser profile and sends nothing anywhere (ADR 0006: no telemetry). That makes
two failure modes worse than in a cloud app: a rendering bug that leaves the shell blank, and a browser profile
that is cleared or lost after months of use. The daily snapshots live in the same IndexedDB as the data, so they
help with mistakes inside Boxy but not with a lost profile. Stray errors (an unhandled promise, a throw in an
event handler) were only visible in the console, so a user who "clicked and nothing happened" had nothing to
report.

## Decision

- `LastResort` (`src/components/shell/LastResort.tsx`) is a class error boundary around the whole tree. It
  renders with inline styles and token variables only, offers reload, "Go to Boxes" and an emergency export
  that imports `backup.ts` on demand and builds the usual full export file without the router or any app
  component. The route-level `RouteError` panel gets the same download button.
- `installErrorReporting` (`src/app/errors.ts`) listens to `unhandledrejection` and `error` and shows one
  error toast per distinct message per session, with the message text so it can be reported. `BoxyError`s,
  aborted actions, clipboard permission refusals and stale chunk loads after a deploy are not reported: their
  callers or the update banner already speak to the user. Nothing leaves the device.
- The backup reminder (`src/app/backup-reminder.ts`, pure; applied by `maybeRemindBackup` in `backup.ts`)
  asks for an export once 30 days have passed since the install date or the last export, provided there are at
  least 10 Cards. Closing the toast snoozes it for 7 days; "Export now" runs the normal full export. Only full
  exports count (`Settings.lastExportAt`), because a Box export or a local snapshot is not a copy of everything
  elsewhere. Devices that predate the field start their clock at their oldest Box so long-standing data is
  covered from the first run of this build.
- Archive Box (`archiveBox` in the Box repository) is the mechanism for shrinking the rail without deleting:
  an archived Box is hidden from the rail and the number shortcuts, listed behind an archive toggle and on the
  Boxes page, and stays searchable through the palette and search. The index route never lands on an archived
  Box.

## Consequences

- The boundary is the only React component that must not import from `@/components/ui` or the router; a
  unit test renders a throwing child through it and exercises the export button with a mocked `backup.ts`.
- The reminder's rule is tested on its own (`backup-reminder.test.ts`), and the flow against a real store
  (`backup.test.ts`); the end-to-end suite rewrites `installedAt` in IndexedDB to make 45 days pass.
- The error toasts will surface bugs that used to be silent. That is intended: a visible message with the
  error text is the only report channel an offline app has.
