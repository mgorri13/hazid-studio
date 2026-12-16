# HAZID Studio

Desktop application for running HAZID (Hazard Identification) studies, oriented to the nuclear sector.

Stack: Tauri 2 (Rust) + React + TypeScript. Each study is stored as a single `.hazid` file (SQLite). Export to Excel (`.xlsx`).

The risk database (categories of hazardous scenarios) and the default risk matrix are shared by all studies on the
computer, stored as `risk-database.json` and `risk-matrix.json` in the app data folder (`~/Library/Application Support/com.hazidstudio.app/` on macOS,
`%APPDATA%\com.hazidstudio.app\` on Windows). Each study keeps its own copy of both inside the `.hazid` file.

## Features

- **Dashboard** (start page): progress, risk profile (current vs residual), open actions, highest risks, coverage of
  nodes, operating modes and the hazardous-scenario checklist, recent changes.
- **Worksheet** per node that works like a spreadsheet: <kbd>Tab</kbd>/<kbd>Enter</kbd>/arrow keys move between cells,
  clicking anywhere in a cell edits it, <kbd>Esc</kbd> reverts the cell, <kbd>Alt</kbd>+<kbd>Enter</kbd> adds a line
  (or another safeguard).
  - Several **safeguards** per row.
  - **Continue hazard** (<kbd>⌘/Ctrl</kbd>+<kbd>⇧</kbd>+<kbd>Enter</kbd>) adds a row below with the same scenario, hazard,
    cause and consequence; **fill down** (<kbd>⌘/Ctrl</kbd>+<kbd>D</kbd>) copies the cell above.
  - **Autocomplete** from texts already used in the study, with an inline preview and the rows each suggestion comes
    from; a hazard can fill the rest of the row from the row it was taken from. Hazards also assessed in other nodes
    are linked.
  - **Operating modes** (normal operation, maintenance…): a list per study, the modes assessed per node, a mode per
    row and mode tabs in the worksheet.
  - **Automatic action ids** (A-001, A-002…) for every recommendation, never reused.
- **P&ID viewer** (PDF or image): zoom and pan, box the area of each node and add a note; clicking a box opens that
  node's worksheet. The marked-up page can be exported as PNG.
- **Undo/redo** of every edit, a **change log** (who changed what, before → after) and named **versions** that can be
  compared with the current study and restored.
- **Autosave** to the study file and a crash-recovery copy of unsaved work.
- **Keyboard shortcuts** listed and editable from the top bar (⌨, <kbd>⌘/Ctrl</kbd>+<kbd>K</kbd>); menu accelerators
  follow the user's choices.
- Collapsible, resizable sidebar (<kbd>⌘/Ctrl</kbd>+<kbd>B</kbd>).

Files from earlier versions open unchanged: safeguards written one per line become separate safeguards, and existing
recommendations receive action ids.

## Development

```bash
npm install
npm run tauri dev
```

## Build installers

```bash
npm run tauri build
```

Installers are written to `src-tauri/target/release/bundle/`. Builds are currently unsigned.

### Installers from GitHub

Windows and macOS installers are built by GitHub Actions (`.github/workflows/release.yml`) and published as a GitHub
release. To publish a new version: bump `version` in `src-tauri/tauri.conf.json` (and `package.json`,
`src-tauri/Cargo.toml`), push, then push a tag `vX.Y.Z` (or run the **Release** workflow from the Actions tab).

- **macOS**: a universal `.dmg` (Apple Silicon and Intel). The app is not signed by Apple, so the first time it is
  opened with right-click → Open.
- **Windows**: an `.msi`, a per-user `-setup.exe` and a portable `.exe`.

## License

[MIT](LICENSE)
