# 0014: Markdown and CSV as reading formats next to the JSON backup

Status: Accepted (2026-09)

## Context

The JSON export (format 2) is the round-trip format: ids, order keys, version history, variable memory, raw
formulas, a checksum. It is the wrong format for two things people ask of their data: reading it somewhere
else (a text editor, Obsidian, a git repository, a spreadsheet) and bringing notes in from somewhere else. A
JSON file full of fractional order keys is not a document, and nobody has their existing notes in Boxy's
schema.

## Decision

- **Markdown export** is a zip with one `.md` file per Card under `Box/Tab/Card.md`, a short front matter
  block (`title`, `id`, `type`, `tags`, `label`, `pinned`, `created`, `updated`) and the Card text. Table
  Cards become Markdown tables with their formulas evaluated. A `README.md` at the root lists every Box and
  Tab, Smart Tabs with their query, since a Smart Tab has no files of its own. Names are made safe for every
  file system and duplicates get ` (2)`; the `id` in the front matter, not the file name, is what identifies
  a Card.
- **CSV export** is one row per Card (`box, tab, title, type, tags, label, pinned, text, created, updated,
id`), RFC 4180 quoting, CRLF, UTF-8 with a byte order mark so Excel opens it correctly. Tables are written
  as Markdown tables inside the `text` cell and read back as tables.
- **Import** accepts a zip or folder of Markdown files, single Markdown files, and CSV or TSV. Both become one
  plan (`src/data/import/external.ts`): Boxes from the first folder level or the `box` column, Tabs from the
  rest of the path or the `tab` column, defaults ("Imported" / "General") when there is neither. Headers from
  other tools are recognised (`Name`, `Content`, `Keywords`, `Folder`, ...), a semicolon or tab separator is
  detected from the header line, and a CSV without a header uses its first column as the title and the last
  as the text. A zip made from a folder keeps a wrapper folder; it is stripped when every file shares it.
- **Matching, not duplicating.** Boxes and Tabs are matched by name (case-insensitive); Cards by `id` within
  the Box. A Card from the file replaces the local one only when the file's `updated` is newer, so local
  edits win like in a JSON merge. An id that belongs to a Card in another Box is never reused. Importing
  Boxy's own Markdown export straight back reports every Card as "already up to date".
- The user chooses where the import lands: the Boxes and Tabs named in the file, or one existing Box (Tabs
  are still matched or created by name inside it).
- The zip code (`fflate`, already a dependency of the build) is loaded on demand, so neither export nor the
  import panel pays for it until someone picks a zip.

## Consequences

- Markdown and CSV lose what JSON keeps: history, variable memory, raw formulas (only their results survive),
  copy counts, Smart Tabs as objects. The Settings copy says so and the JSON button stays first.
- The front matter is a small YAML subset written and read by Boxy's own code (no YAML library): plain
  scalars, JSON-quoted strings where YAML would misread them, flow and block lists. Other tools' front
  matter is read on a best-effort basis and unknown keys are ignored.
- `MigrationLog.kind` gained `markdown`; the import history and counts show created / updated / unchanged.
