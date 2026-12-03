# Sticky Wall · dsh-sticky-wall

A DeepSeek Harness (DSH) UI plugin: **a sticky-note wall pinned to the left sidebar.** Capture an
idea in one line, color and categorize it, archive it, or turn it into a to-do — and let the agent
read and write the wall through tools.

[![GitHub release](https://img.shields.io/github/v/release/xintingcui/dsh-sticky-wall)](https://github.com/xintingcui/dsh-sticky-wall/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/xintingcui/dsh-sticky-wall/blob/main/LICENSE)
[中文](README.md)

> A fork of [bingomu/dsh-sticky-wall](https://github.com/bingomu/dsh-sticky-wall) that adds **floating notes** —
> notes can float as small cards inside the DSH window, or as real desktop windows.

![Sticky Wall](https://raw.githubusercontent.com/xintingcui/dsh-sticky-wall/main/assets/hero-en-1200x630.png)

| The wall | Composer + to-do |
|---|---|
| ![The wall](https://raw.githubusercontent.com/xintingcui/dsh-sticky-wall/main/assets/shot-wall-overview.png) | ![Composer and to-do](https://raw.githubusercontent.com/xintingcui/dsh-sticky-wall/main/assets/shot-wall-composer.png) |
| **Search** filters the whole wall | **Category chips** narrow it to one list |
| ![Search](https://raw.githubusercontent.com/xintingcui/dsh-sticky-wall/main/assets/shot-wall-search.png) | ![Category filter](https://raw.githubusercontent.com/xintingcui/dsh-sticky-wall/main/assets/shot-wall-filter.png) |

> All four are real DSH screenshots (demo data), not design mockups.

## Features

- **Sidebar entry**: a sticky-note icon in the left rail opens the wall in the main panel.
- **Composer**: one warm-yellow paper card; write a line and press `⌘/Ctrl + Enter` (or “Add to wall”).
  Nine paper colors, optional category. Each new note picks a fresh random color; a manually
  picked color applies to the current note only.
- **To-dos**: the “To-do” toggle at the bottom of the composer turns a new note into a checklist —
  one item per line, with checkboxes and progress. Switch between note and to-do in edit mode.
  Checked state uses stable item ids, so inserting, reordering or rewording keeps it.
- **Category chips**: filter the wall by category (including uncategorized) with counts.
- **Time sections**: Today / This week / Earlier; “Earlier” is collapsed by default. Search or a
  category filter switches to a flat result list.
- **Archive**: put notes away manually and restore or delete them from the Archive view.
- **Undo delete**: 6 seconds to undo; the note comes back with its id, checkmarks and archive state.
- **Agent tools**: ask “put this on my sticky wall” or “what’s on the wall?” and the model can do it.
- **Floating notes**: float a note as a small card — inside the DSH window, or as a real desktop window; up to 10.
- **Local-first**: no network requests, no account; notes live in the DSH storage domain, one JSON document per note.
- UI language follows the host (English / Chinese); light and dark follow the host theme.

## Install

Requires DSH `0.2.1-rc.2` or newer (tested on `0.2.1-rc.5`). The plugin is distributed via GitHub:

```bash
dsh plugin --profile <your-profile> add github:xintingcui/dsh-sticky-wall#main
```

You can also open DSH Settings → Plugins and install from `github:xintingcui/dsh-sticky-wall#main`.
After installing, **restart DSH and refresh the page**; the sticky-note icon in the left rail means it worked.

To ship a tarball instead, publish a release on this repository first (`npm pack` output) and use
`releases/latest/download/dsh-sticky-wall.tgz`.

To upgrade, reinstall from the same address. To uninstall, see below.

## Usage

1. Click the sticky-note icon in the left rail.
2. Write a line in the warm-yellow card, pick a color (optionally a category), and press
   `⌘/Ctrl + Enter` or “Add to wall”.
3. Click a note’s text to edit it in place; the bottom row pins, recolors, archives or tears it off.
4. To turn a note into a to-do: open edit mode and click “To-do” next to the category. One item per
   line; checkboxes remember completion.
5. The search box filters text and categories; category chips narrow the wall; “Archive N” shows
   notes you put away.

## Floating notes

Tear a note off the wall and it floats as its own small card — it stays visible even when the wall panel is closed.

- **Entry**: the leftmost action on a note card. A “Floating n/10” button appears at the top of the wall; click it to unfloat everything.
- **Two display modes** (gear button in the wall header):
  - **In-app layer** (default): a frame-level layer inside the DSH window, no extra process.
  - **Desktop window**: one real frameless, always-on-top, taskbar-less window per note; visible above other apps.
- **Mutually exclusive**: only one mode renders at a time; switching makes the other step aside, never a duplicate.
- **Limit 10**: the 11th note is refused with a hint to unfloat one first.
- **Editable**: click the card body to edit in place; to-do items can be checked; changes sync back to the wall.
- **Kind badge**: each floating card shows “To-do” or “Note” at the left of its header.
- **New of the same kind**: the “＋” button creates a blank card of the card's own kind and floats it immediately.
- **Keep on top**: the “⇧/⇩” button pins the card above other windows. In the in-app layer it stays on top of
  other cards; as a desktop window it stays always-on-top until you switch it off.
- **Auto show**: the “Show after load” setting restores floating notes when DSH starts.
- **Persisted layout**: position, size and collapsed state live in the storage domain, shared by both modes.

Desktop windows need an Electron runtime on the machine. The plugin reuses `~/.dsh/electron/` when present
(dsh-pet and friends install it there), or you can point `DSH_FLOAT_ELECTRON` at one; without it only the in-app layer works.

## Data and privacy

- Data lives in `~/.dsh/storages/sticky_wall/notes/<id>.json` (`DSH_HOME` wins when set).
  One document per note, so editing a note rewrites only that note.
- Storage uses the official DSH storage stack (`ctx.storageDomain`, JSON backend, `per-record`
  layout): atomic writes (temp → fsync → rename), per-record schema validation and version
  compatibility are owned by the host.
- Floating layouts and settings live in the same storage domain (`layouts` / `settings` tables).
- Everything is local; the plugin makes no network requests and never uploads note content.
- The wall holds up to 500 notes; on overflow the oldest unpinned notes are **archived** instead of
  deleted, and can be restored from the Archive view.
- To back up or migrate, copy the whole `~/.dsh/storages/sticky_wall/` directory.
- Upgrading from 1.1.x: the old `~/.dsh/sticky-wall/notes.json` (and the even older
  `~/.dsh/notes/notes.json`) is imported on first start; the old file is renamed to
  `notes.json.migrated` and kept as a backup.

## Agent tools

| Tool | Purpose |
| --- | --- |
| `sticky_wall_add` | Add a note (`text`, optional `color`, `category`, `kind: 'todo'`) |
| `sticky_wall_list` | Read the wall; filter by `query` / `category`, `includeArchived`, `limit` |
| `sticky_wall_remove` | Tear off a note by id |

## Uninstall

```bash
dsh plugin --profile <your-profile> remove dsh-sticky-wall
```

Uninstalling does not delete `~/.dsh/storages/sticky_wall/`; delete that directory to start over.

## Development

See [DEVELOPMENT.md](https://github.com/xintingcui/dsh-sticky-wall/blob/main/DEVELOPMENT.md). Tests and syntax checks:

```bash
npm test
npm run check
```

## License

[MIT](https://github.com/xintingcui/dsh-sticky-wall/blob/main/LICENSE) © 2026 Genzo
