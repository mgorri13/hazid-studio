# HAZID Studio

Desktop application for running HAZID (Hazard Identification) studies, oriented to the nuclear sector.

Stack: Tauri 2 (Rust) + React + TypeScript. Each study is stored as a single `.hazid` file (SQLite). Export to Excel (`.xlsx`).

The risk database (categories of hazardous scenarios) and the default risk matrix are shared by all studies on the
computer, stored as `risk-database.json` and `risk-matrix.json` in the app data folder (`~/Library/Application Support/com.hazidstudio.app/` on macOS,
`%APPDATA%\com.hazidstudio.app\` on Windows). Each study keeps its own copy of both inside the `.hazid` file.

## Features

- **Dashboard** (start page): progress, risk profile (current vs residual), open actions, highest risks, coverage of
  nodes, operating modes and the hazardous-scenario checklist, recent changes.
- **Hazards**: a new study starts with none. Write them in the worksheet, or press **Show suggested hazards** in a node
  to pick from the shared list on this computer (250 to start with, plus those written in other studies).
- **Traceability**: every cause, consequence and safeguard gets a study-wide code (`CA-001`, `CO-001`, `SG-001`)
  that never changes. Each worksheet line is one cause, one consequence and one safeguard of a hazardous scenario;
  consecutive lines with the same scenario (and mode), cause and consequence are shown as merged groups. A hazardous
  scenario can be typed in the worksheet: a new one is added to the study's hazards and to the suggested ones
  (category "Added from worksheet"). Picking an existing item
  from the autocomplete (or typing exactly its text) links to the same code, so the **Traceability** view shows, for
  example, how many different consequences one safeguard protects against. Initial risk is rated per
  cause–consequence scenario; residual risk per safeguard line. The Excel export has the same merged layout and a
  register sheet per kind.
- **Worksheet** per node that works like a spreadsheet: <kbd>Tab</kbd>/<kbd>Enter</kbd>/arrow keys move between cells,
  clicking anywhere in a cell edits it, <kbd>Esc</kbd> reverts the cell, <kbd>Alt</kbd>+<kbd>Enter</kbd> adds a line
  (or another safeguard).
  - Drag over cells (or click the Ref column for whole lines) and copy, cut and paste with
    <kbd>⌘/Ctrl</kbd>+<kbd>C</kbd>/<kbd>X</kbd>/<kbd>V</kbd>, also to and from Excel. Pasted lines keep their codes.
  - Columns can be hidden (eye icon, or the Columns menu) and resized by dragging their edge; long texts wrap.
  - <kbd>Alt</kbd>+<kbd>Enter</kbd> adds a line under the scenario, cause or consequence of the current column
    (another cause, consequence or safeguard); <kbd>⌘/Ctrl</kbd>+<kbd>D</kbd> makes a cell the same as the line above
    (same code, so the lines group).
  - **Autocomplete** from the coded items of the study, with an inline preview, the code and the lines where each
    is used.
  - **Operating modes** (normal operation, maintenance…): a list per study, the modes assessed per node, a mode per
    row and mode tabs in the worksheet.
  - **Automatic action ids** (A-001, A-002…) for every recommendation, never reused.
- **P&ID viewer** (PDF or image), which remembers the zoom and position of each drawing: zoom and pan, box the area of each node and add a note; clicking a box opens that
  node's worksheet. The marked-up page can be exported as PNG.
- **Undo/redo** of every edit, a **change log** (who changed what, before → after) and named **versions** that can be
  compared with the current study and restored.
- **Autosave** to the study file and a crash-recovery copy of unsaved work.
- **Keyboard shortcuts** listed and editable from the top bar (⌨, <kbd>⌘/Ctrl</kbd>+<kbd>K</kbd>); menu accelerators
  follow the user's choices.
- Collapsible, resizable sidebar (<kbd>⌘/Ctrl</kbd>+<kbd>B</kbd>).

Files from earlier versions are converted when opened: a hazard becomes the line's hazardous scenario when it had none
(otherwise its text goes to the comments), identical texts share one code, a row with several safeguards
becomes one line per safeguard (its recommendation and action stay on the first line), and existing recommendations
receive action ids.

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
