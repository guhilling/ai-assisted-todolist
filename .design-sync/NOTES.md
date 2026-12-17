# design-sync notes — ai-assisted-todolist

Repo-specific gotchas for future syncs. See `conventions.md` for the README the design agent is
given, and `components.json` for the cards and their groups.

## Since 2026-12-06 the system is a Design System artifact in Claude

Standalone Claude Design (claude.ai/design) closes on 2026-12-14, and the system moved into
Claude as the Design System artifact
[ai-assisted-todolist](https://claude.ai/artifact/2DCog7H3CKWQyL3CKXGzce) (private) (#167).
`/design-sync` and its `DesignSync` tool wrote to the old project, so they no longer apply; the
sections further down that name them are kept for what they explain about the previews.

**A re-sync is `.design-sync/build/sync.sh`**, then a Claude session publishing the result:

1. `sync.sh` runs `npm run build:ds`, then `build/build.mjs` (rolldown, from
   `frontend/node_modules`: React 19 has no UMD build, so `components/lib/react.js` and
   `react-dom.js` are built from the installed packages, and the library becomes one classic
   script assigning `window.TodoBoard`), then `build/generate.py` (tokens, fonts, the stylesheet,
   types, each card's guide and preview), then `build/render-check.cjs`, which renders every card
   in both themes into `ds-bundle/shots/` and fails on an error. It also fails when a colour pair
   loses its contrast. Without `e2e/node_modules`, point `PLAYWRIGHT` at another checkout's
   `e2e/node_modules/playwright`.
2. Look at the screenshots, then publish `ds-bundle/project/` to the artifact with the Artifact
   tool, `design-system.json` last, after updating its `lastChange` and, when React moved, its
   `libraries` versions. Files that are not rewritten are moved aside to `archived/`, never
   deleted: the type's `craft.md` says so.
3. Add a card by adding the component to `components.json` and its stories to `previews/`.

`build/test_generate.py` pins down what no screenshot shows: the dark-theme rewrite below, the
contrast check and the types copied into `index.d.ts`. CI's Script tests job runs it.

**The stylesheet follows the page's theme switch.** The app's dark scheme is
`prefers-color-scheme`; `generate.py` rewrites those rules to `[data-theme=dark]`, because the
system's pages set `data-theme`. Only Google's and Apple's button pictures still follow the
operating system.

**The published `tokens.json`, `tokens.css` and `fonts/*Variable-*.woff2` are the claude.ai
chat's** (2026-12-06), which set the system up before the first re-sync: the same values, with
shorter hex codes, richer usage notes and a font-size scale. The generator's own are equivalent;
the first re-sync that changes a token publishes the generator's and moves the chat's aside.

## This repo is an application, not a component library

The sync works because a library build was added for it, not because one already existed:

- `frontend/src/design-system.ts` is the library entry; `npm run build:ds` produces
  `frontend/dist-ds/` (the ES bundle, the combined stylesheet, and the `.d.ts` tree), which
  `build.mjs` and `generate.py` read. `sync.sh` runs it first.
- The app's own `frontend/dist/` is a bundled SPA and exports nothing. Never point the
  build at it.
- `frontend` is `private: true` and stays unpublished. The `module`/`types`/`exports` keys
  exist only so a bundler can resolve the entry.

## Playwright came from the repo, not from an install

The render check needs chromium. `e2e/node_modules` already has playwright pinned to the same
chromium build as the local cache (1243), and `sync.sh` uses it. If a sync fails with
`Executable doesn't exist`, re-check that the e2e pin and `~/Library/Caches/ms-playwright/`
still agree before installing anything.

## Fixed elements stay in their cells

- **`UndoToast` is `position: fixed`.** Each preview cell has a `transform`, which makes the cell
  the containing block, so both of its stories render inside the card. (The old converter flagged
  it as `[GRID_OVERFLOW]` regardless; the warning was false.)

## Preview decisions worth keeping

- **`AddTaskRow` has one story.** The row is collapsed until clicked, and `saving` is only
  visible once expanded — which a static card cannot reach. A second export rendered
  identically and tripped `[RENDER_THIN]`; dropping it was the honest fix.
- **`CompletedSection` is a `<details>` with no prop to open it.** The `Expanded` story sets
  the `open` attribute on mount via a ref, so the card shows the composition rather than a
  one-line summary. `Collapsed` shows the default.
- **`TaskRow` renders an `<li>`** and every story wraps it in `<ul className="task-list">`.
- **`UserAvatar`'s picture story uses a data URI.** The component falls back to initials when
  an image fails, so a real avatar URL would render the fallback offline and quietly claim to
  show the picture case.
- **Previews fix `today` and the due dates together.** The app's own fixtures compute dates
  from the real today on purpose (the board groups by distance); a preview wants both sides
  fixed so the words it prints never change.
- **`TaskEditor` is shown in its editing row**, `<li class="task-row task-row--editing">` in a
  `.task-list`, the only place the app puts it. Its attachment stories pass `attachments`
  actions that do nothing; without them the editor offers no files at all.
- **`DueDateField`'s calendar is opened by clicking its button on mount.** There is no prop for
  it. The calendar is lazy-loaded, which still resolves in the card because the library build
  keeps `CalendarPanel` in the one bundle (the `[INEFFECTIVE_DYNAMIC_IMPORT]` line of
  `npm run build:ds` says so). If that build ever splits it into a chunk of its own, the
  `WithEarliestDay` cell will show "Loading calendar" or nothing.
- **A card opens one popover at most.** Opening a second calendar or dialog closes the first
  (#588), so `DueDateField` and `AccountMenu` each have a single opened story.
- **`FilePreview` is a modal `<dialog>`** and covers its whole card, as it covers the board's
  window; one story only.
- **`CalendarPanel` is wrapped in `.date-field` and `.date-field-popover`.** Its colours come
  from react-day-picker's CSS variables, which `App.css` sets under `.date-field`; outside it
  the calendar would wear the library's defaults. The popover is made static and inline-block so
  it sits in the card at the month's width.
- **`AttachmentList`'s image is a data URI**, for the same reason as `UserAvatar`'s: the list
  asks for a link and shows an empty box until one loads.
- **A row due today or tomorrow prints no date** (#337, #476): the board's Today and Tomorrow
  headings say it. A preview that puts such a task under another heading, as `TaskSection`'s
  "This week" once did, shows a row with a dot and nothing else. Keep preview dates in their
  section's range.
- **`TaskRow` shows a due time only floating.** A zoned time is converted to the viewer's own
  clock, so its words would depend on the machine that renders the card.
- **`AccountMenu` and `AccountDeletion` are opened by clicks on mount**, like `DueDateField`. The
  menu's stage is a header row (the popover's containing block in the app) inside a taller box
  with a `transform`, which also holds the narrow-screen fixed popover. `AccountDeletion` is shown
  inline, with `onAsking` given, as the menu uses it; nothing else renders it.
- **`I18nProvider` stays on the floor card.** It is the wrapper, with nothing of its own to show.
- **Not shown, because only an interaction reaches them:** an upload's progress bar, a refused
  file's sentence (both in `AttachmentPicker`), and `FileDrop` while a file is dragged over it.

## Before 2026-12-06: the sync could not run in CI, and that was upstream

Whether a session in CI can publish to the artifact has not been tried; what follows is about
the old `DesignSync` tool.

Checked rather than assumed, 2026-09-30:
[anthropics/claude-code#91063](https://github.com/anthropics/claude-code/issues/91063) — open,
no maintainer response, several teams asking for the same thing.

`/design-login` **requires an interactive terminal**, and a session with nothing else to
authorize the `DesignSync` tool is blocked without one -- a GitHub Actions runner, a scheduled
job, an agent sandbox.

**A claude.ai login is the other way in, and it needs no terminal.** Corrected 2026-10-12: a
session on Gunnar's Mac, steered remotely and with no TTY, read and wrote the project through
the claude.ai login it was signed in with, and `/design-login` was never run. So what decides is
the login the session has, not the terminal. A CI runner has neither, so the conclusion below
stands; it was not tried again.

**But the upload's approval does not reach a remote steerer.** In that same session the reads
worked and `finalize_plan` was rejected twice without Gunnar ever seeing a prompt, so nothing
could be written. Build and verify remotely if convenient, but approve the upload at the Mac
itself.

Two consequences worth knowing before anyone tries again:

- **`@claude re-sync the design system` did not work either**, while `claude.yml` answered
  `@claude` (it went with #806). It ran on an Actions runner, which is exactly the blocked case.
  It looks like a workaround and is not one.
- **The read methods are blocked too**, not only the writes. That closes the obvious split of
  verifying in CI and uploading from a terminal: the headless half cannot read the project's
  `_ds_sync.json` anchor, so the converter loses its incremental scope and re-captures the whole
  library. The split pipeline costs more than the manual one.

The fix suggested upstream is for the `user:design:*` scopes to ride on the long-lived token
`claude setup-token` already mints, or to be provisionable as an environment secret. Neither
exists today. **Re-check that issue before attempting automation again** — if it closes, a
push-triggered sync becomes possible and the guards below already cover the inputs.

What *is* automated lives in the repository, from #86: the library entry is checked for
completeness by `design-system.test.ts`, `npm run build:ds` runs in *CI: Website*, and
`npm run check:conventions` fails the build when this system's header names a token, class or
component that no longer exists.

## Re-sync risks

- **The library build can drift from the app.** `design-system.ts` re-exports by hand, so a new
  component under `frontend/src/components/` is invisible to the sync until it is added there.
  Nothing fails — the component is simply absent. Once it is there, `generate.py` fails until
  `components.json` lists it too, and `build.mjs` until it has stories in `previews/`.
- **Preview dates are hardcoded to 2026-03-16.** They are internally consistent and will not
  rot, but they will look dated eventually; they are not tied to the real clock.
- **The conventions header enumerates real class and token names.** `npm run check:conventions`
  now fails the build when one stops resolving, so this is guarded rather than remembered — but
  it checks `dist-ds/frontend.css`, so it only means anything after `npm run build:ds`.
