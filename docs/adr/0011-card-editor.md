# 0011: CodeMirror 6 for Card text, with a pure linter for the template language

Status: Accepted (2026-09)

## Context

Card text mixes Markdown with Boxy's template language (`{{name|filter}}`). A `<textarea>` cannot colour the
variables, cannot complete them, and cannot point at a typo such as `{{nmae}}`; the previous Boxy left those
mistakes to be discovered at copy time, when the fill dialog asked for a value that did not exist. The plan asked
for an editor that highlights variables, completes `{{` from variables already in use, warns about typos, and
works on a phone keyboard.

## Decision

- The text editor is CodeMirror 6 (`src/components/editor/CodeEditor.tsx`), loaded as its own chunk through
  `React.lazy`. While the chunk loads, and whenever the "Simple editor" setting is on, a plain textarea bound to
  the same draft is shown instead, so nothing depends on the editor being present (screen reader users can opt
  out for good). The chunk is about 125 KB gzip; it is precached by the service worker and loads once.
- Markdown awareness comes from `@codemirror/lang-markdown`'s language and keymap only (list continuation on
  Enter, marker removal on Backspace). The HTML, CSS and JavaScript grammars that the full `markdown()` bundle
  pulls in are not imported; Boxy never renders raw HTML, so they would be dead weight.
- The template language lives in one extension (`src/components/editor/cm/template.ts`):
  - decorations mark every `{{ }}` span, valid ones in the accent colour, invalid ones muted with a dotted line;
  - completion opens after `{{` with the variables of this Card, then variables used by other Cards of the Box
    (most used first), the built-ins, the `global:` and `counter:` scopes and known global or counter names;
    after `|` it lists the filters and a few `fmt:` patterns. Accepting a name also inserts the closing braces
    when they are missing, and typing `}` in front of an automatic closer steps over it;
  - diagnostics come from `lintTemplate` in `src/core/template/lint.ts`, a pure, position based function that
    returns codes with parameters and an optional fix (`{ from, to, insert }`). The editor turns them into
    CodeMirror diagnostics with a one-click action; the UI translates the codes (`editor.lint*` in both
    languages). Keeping the linter out of the editor keeps it unit testable and reusable (the fill dialog or
    an import report can use the same checks).
- The typo rule compares a name used once against names used more often in the same Card, then against names
  from other Cards, then against built-ins, using edit distance 1 (2 for names of six characters or more).
  Case-only differences are reported as one variable spelt twice. Nothing is reported for the span the cursor
  is in while the editor has focus, so a half-typed name does not flash red; the hint appears when the cursor
  leaves it.
- Everything the extension needs from the app (other Cards' variables, global and counter names, translated
  strings) arrives through one facet that the component reconfigures in a compartment. The inputs are keyed by
  content, so the routine Card list refresh after each autosave does not reconfigure the editor or replace open
  tooltips.
- Keyboard: Tab inserts two spaces (indents a multi-line selection), Shift+Tab leaves the editor unless lines
  are selected, Ctrl/Cmd+B and I wrap the selection, Ctrl/Cmd+Shift+V inserts a variable and opens completion,
  Ctrl/Cmd+Enter copies (handled inside the editor so the shell does not see it twice), Escape is left to the
  shell. The formatting toolbar (bold, italic, code, list, link, variable) is the same on desktop and mobile and
  stays visible while the editor scrolls.
- The editor saves on the same 500 ms debounce as before, flushes on blur, on `visibilitychange`, on
  `pagehide` and on unmount, and adopts external changes (history restore, undo, another device) only when
  there is no unsaved draft.

## Alternatives considered

- Keep the textarea and lint in a side panel: no inline underline, no fix at the spot, no completion. Rejected.
- Monaco: several megabytes and poor on mobile. Rejected in the plan.
- A contenteditable of our own: the amount of IME, selection and undo work is exactly what CodeMirror already
  solved. Rejected.
- Lint only at copy time (in the fill dialog): catches the mistake after the Card is used, not while it is
  written. The fill dialog may reuse the linter later, but the editor is the first line.

## Consequences

- Playwright tests target `.cm-content` through the `editorBody` helper (`fill`, `pressSequentially`,
  `innerText`); `toHaveValue` does not apply to contenteditable.
- Focus guards that check `isContentEditable` already treat the editor as "typing" for shell shortcuts.
- A Card over 100,000 characters is coloured per viewport and not linted, to keep typing smooth.
