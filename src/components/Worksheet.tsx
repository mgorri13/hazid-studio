// The HAZID worksheet of a node. Each line is one cause, consequence and safeguard of a hazardous
// scenario; causes, consequences and safeguards are coded (CA-, CO-, SG-). Consecutive lines with
// the same scenario and mode, cause and consequence are shown as merged groups, like merged cells
// in a spreadsheet:
//
//   Loss of cooling │ CA-001 │ CO-001  L S risk │ SG-001  res. risk │ recommendation …
//                   │        │                  │ SG-002  res. risk │
//                   │ CA-002 │ CO-001  L S risk │ SG-002  res. risk │
//
// Keyboard: Tab/Enter/arrows move as in a spreadsheet, Alt+Enter adds a line under the scenario,
// cause or consequence of the current column, ⌘D makes a cell the same as the line above.
// Mouse: drag over cells (or click the Ref column) to select; ⌘C/⌘X/⌘V copy, cut and paste,
// also to and from Excel. Columns can be hidden and resized from their headers.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { dispatch, useCommands, useKeyMap } from "../bus";
import { isGrid, parseTsv, recall, remember, toTsv, type CellValue, type Clip } from "../clipboard";
import { newRow, uid } from "../defaults";
import { ADDED_CATEGORY, createItem, findScenario, groupStarts, spanOf, usage, withScenario, type Level } from "../groups";
import { formatBinding, hint, isMac, match } from "../keymap";
import { riskClass, rowRefs } from "../risk";
import { load, store } from "../settings";
import { buildIndex, normKey, type Entry } from "../suggest";
import { ITEM_FIELD, ITEM_LABEL, STATUSES, type Item, type ItemKind, type Node, type RiskCategory, type Row, type Study } from "../types";
import { LevelSelect, RiskBadge } from "./fields";
import { GridText } from "./GridText";

/** Editable columns, in order; a cell's `data-c` is its index here. */
const COLS = [
  "scenario",
  "mode",
  "cause",
  "consequence",
  "likelihood",
  "severity",
  "safeguard",
  "residualLikelihood",
  "residualSeverity",
  "recommendations",
  "owner",
  "status",
  "comments",
] as const;
type Col = (typeof COLS)[number];
const C = Object.fromEntries(COLS.map((k, i) => [k, i])) as Record<Col, number>;

/** Group level a column belongs to; 3 = the line itself. */
const LEVEL: Record<Col, Level | 3> = {
  scenario: 0,
  mode: 0,
  cause: 1,
  consequence: 2,
  likelihood: 2,
  severity: 2,
  safeguard: 3,
  residualLikelihood: 3,
  residualSeverity: 3,
  recommendations: 3,
  owner: 3,
  status: 3,
  comments: 3,
};

const KIND_OF: Partial<Record<Col, ItemKind>> = { cause: "cause", consequence: "consequence", safeguard: "safeguard" };

/** What a new line at each level adds, and the cell it opens. */
const ADD_LABEL: Record<Level | 3, string> = { 0: "scenario", 1: "cause", 2: "consequence", 3: "safeguard" };
const FOCUS_AFTER_ADD: Record<Level | 3, Col> = { 0: "scenario", 1: "cause", 2: "consequence", 3: "safeguard" };

/** Every column that can be shown, hidden and resized (Ref and the line tools always show). */
type DCol = Col | "risk" | "resRisk";
const DISPLAY: { key: DCol; label: string; title?: string; width: number }[] = [
  { key: "scenario", label: "Hazardous scenario", width: 190 },
  { key: "mode", label: "Mode", width: 120 },
  { key: "cause", label: "Cause", width: 210 },
  { key: "consequence", label: "Consequence", width: 210 },
  { key: "likelihood", label: "L", title: "Initial likelihood", width: 58 },
  { key: "severity", label: "S", title: "Initial severity", width: 58 },
  { key: "risk", label: "Risk", title: "Initial risk, before safeguards", width: 86 },
  { key: "safeguard", label: "Safeguard", width: 230 },
  { key: "residualLikelihood", label: "Res. L", title: "Residual likelihood with this safeguard", width: 62 },
  { key: "residualSeverity", label: "Res. S", title: "Residual severity with this safeguard", width: 62 },
  { key: "resRisk", label: "Res. risk", title: "Residual risk with this safeguard", width: 86 },
  { key: "recommendations", label: "Recommendations", width: 250 },
  { key: "owner", label: "Owner", width: 120 },
  { key: "status", label: "Status", width: 112 },
  { key: "comments", label: "Comments", width: 210 },
];
const REF_WIDTH = 52;
const TOOLS_WIDTH = 100;

interface ColumnPrefs {
  hidden: DCol[];
  widths: Partial<Record<DCol, number>>;
}

interface Props {
  study: Study;
  node: Node;
  rows: Row[];
  update: (fn: (s: Study) => Study) => void;
  /** Mode given to new lines (the worksheet's mode filter). */
  mode: string;
  highlightId?: string;
  notify: (text: string) => void;
  onOpenItem: (itemId: string) => void;
  /** A hazardous scenario written here that was not in the database: also add it to the shared database. */
  onNewScenario: (name: string) => void;
  /** Suggested hazards (the shared database); offered while typing only when `showSuggested`. */
  library: RiskCategory[];
  showSuggested: boolean;
}

type Caret = "start" | "end";
/** A cell position: line index and position among the visible columns. */
type Pos = { r: number; v: number };
type Range = { a: Pos; b: Pos; lines: boolean };

const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

export function Worksheet({ study, node, rows, update, mode, highlightId, notify, onOpenItem, onNewScenario, library, showSuggested }: Props) {
  const km = useKeyMap();
  const table = useRef<HTMLTableElement>(null);
  const sink = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<{ cellId: string; caret: Caret } | null>(null);
  const refs = useMemo(() => rowRefs(study), [study.nodes, study.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const index = useMemo(() => buildIndex(study), [study.nodes, study.rows, study.items]); // eslint-disable-line react-hooks/exhaustive-deps
  const uses = useMemo(() => usage(study), [study.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = useMemo(() => new Map(study.items.map((i) => [i.id, i])), [study.items]);
  const starts = useMemo(() => groupStarts(rows), [rows]);
  const m = study.matrix;

  // Hazardous scenarios of the study's database, for the scenario cell's suggestions.
  const scenarioEntries: Entry[] = useMemo(
    () => {
      const names = [...study.categories, ...(showSuggested ? library : [])].flatMap((c) => c.scenarios.map((s) => s.name));
      const byKey = new Map(names.filter((n) => n.trim()).reverse().map((n) => [normKey(n), n]));
      return [...byKey].reverse().map(([key, text]) => ({ text, key, sources: [], itemId: `scn:${text}` }));
    },
    [study.categories, library, showSuggested],
  );

  // ---- Columns: shown or hidden, and their widths (kept on this computer) ----

  const [cols, setCols] = useState<ColumnPrefs>(() => ({ hidden: [], widths: {}, ...load<Partial<ColumnPrefs>>("worksheet.columns", {}) }));
  const [showColumns, setShowColumns] = useState(false);
  useEffect(() => store("worksheet.columns", cols), [cols]);
  const hidden = new Set(cols.hidden);
  const shown = (k: DCol) => !hidden.has(k);
  const width = (k: DCol) => cols.widths[k] ?? DISPLAY.find((d) => d.key === k)!.width;
  const visible = DISPLAY.filter((d) => shown(d.key));
  /** Editable columns that are shown, in order (navigation and selection follow these). */
  const vis = COLS.map((_, i) => i).filter((i) => shown(COLS[i]));
  const visPos = new Map(vis.map((c, i) => [c, i]));
  const toggleColumn = (k: DCol) =>
    setCols((p) => ({ ...p, hidden: p.hidden.includes(k) ? p.hidden.filter((x) => x !== k) : [...p.hidden, k] }));

  const startResize = (k: DCol, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = width(k);
    const move = (ev: PointerEvent) => {
      const w = Math.max(44, Math.min(900, Math.round(w0 + ev.clientX - x0)));
      setCols((p) => ({ ...p, widths: { ...p.widths, [k]: w } }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const resetWidth = (k: DCol) =>
    setCols((p) => {
      const widths = { ...p.widths };
      delete widths[k];
      return { ...p, widths };
    });
  const tableWidth = REF_WIDTH + TOOLS_WIDTH + visible.reduce((n, d) => n + width(d.key), 0);

  // Focus requested by an edit, once the new state is rendered.
  useLayoutEffect(() => {
    const p = pending.current;
    if (!p || !table.current) return;
    const el = table.current.querySelector<HTMLElement>(`[data-cellid="${CSS.escape(p.cellId)}"]`);
    if (el) {
      pending.current = null;
      focusEl(el, p.caret);
    }
  });

  const focusLater = (cellId: string, caret: Caret = "end") => (pending.current = { cellId, caret });

  /** Lines [a, b) of the group at `level` around visible line `i` (just the line for level 3). */
  const span = (level: Level | 3, i: number): [number, number] => (level === 3 ? [i, i + 1] : spanOf(starts[level], i));
  const spanIds = (level: Level | 3, i: number) => {
    const [a, b] = span(level, i);
    return new Set(rows.slice(a, b).map((r) => r.id));
  };

  // ---- Edits ----

  const patchRows = (ids: Set<string>, patch: Partial<Row>) =>
    update((s) => ({ ...s, rows: s.rows.map((r) => (ids.has(r.id) ? { ...r, ...patch } : r)) }));

  /** Sets a column for the line, or for its whole group when the column belongs to a group. */
  const setCol = (col: Col, i: number, patch: Partial<Row>) => patchRows(spanIds(LEVEL[col], i), patch);

  /** Typing in a coded cell that has an item edits it, everywhere it is used. */
  const setItemText = (kind: ItemKind, i: number, text: string) => {
    const id = rows[i][ITEM_FIELD[kind]];
    update((s) => ({ ...s, items: s.items.map((it) => (it.id === id ? { ...it, text } : it)) }));
  };

  /**
   * Text typed in an empty coded cell, when the cell is left: an existing item with the same text is
   * linked (same thing, same code); otherwise a new item gets the next code.
   */
  const commitNew = (kind: ItemKind, i: number, text: string) => {
    if (!text.trim() || !rows[i]) return;
    const field = ITEM_FIELD[kind];
    const ids = spanIds(LEVEL[kind], i);
    const same = study.items.find((it) => it.kind === kind && normKey(it.text) === normKey(text));
    if (same) {
      patchRows(ids, { [field]: same.id } as Partial<Row>);
      notify(`Linked to ${same.code} (same ${ITEM_LABEL[kind].toLowerCase()})`);
      return;
    }
    update((s) => {
      const [next, item] = createItem(s, kind, text.trim());
      return { ...next, rows: next.rows.map((r) => (ids.has(r.id) ? { ...r, [field]: item.id } : r)) };
    });
  };

  /** Sets the hazardous scenario of a group; a new name is added to the risk databases. */
  const commitScenario = (i: number, text: string) => {
    if (!rows[i]) return;
    const name = findScenario(study.categories, text) ?? findScenario(library, text) ?? text.trim();
    const ids = spanIds(0, i);
    const isNew = !!name && !findScenario(study.categories, name);
    update((s) => ({
      ...s,
      categories: isNew ? withScenario(s.categories, name, library) : s.categories,
      rows: s.rows.map((r) => (ids.has(r.id) ? { ...r, scenario: name } : r)),
    }));
    if (isNew && !findScenario(library, name)) {
      onNewScenario(name);
      notify(`“${name}” added to this study and to the suggested hazards (${ADDED_CATEGORY})`);
    }
  };

  /** Links the line (or its group) to an existing item. */
  const link = (kind: ItemKind, i: number, itemId: string) => {
    setCol(kind, i, { [ITEM_FIELD[kind]]: itemId } as Partial<Row>);
    focusLater(`${rows[span(LEVEL[kind], i)[0]].id}:${kind}`);
  };

  /** Gives this group its own copy of a shared item (new code), so editing it no longer changes the others. */
  const separate = (kind: ItemKind, i: number) => {
    const field = ITEM_FIELD[kind];
    const old = items.get(rows[i][field]);
    if (!old) return;
    const ids = spanIds(LEVEL[kind], i);
    let code = "";
    update((s) => {
      const [next, item] = createItem(s, kind, old.text);
      code = item.code;
      return { ...next, rows: next.rows.map((r) => (ids.has(r.id) ? { ...r, [field]: item.id } : r)) };
    });
    notify(`Now ${code}, separate from ${old.code}`);
  };

  /** Leaving a coded cell empty removes the link (an unused item is dropped). */
  const blurItem = (kind: ItemKind, i: number) => {
    const field = ITEM_FIELD[kind];
    const item = items.get(rows[i]?.[field] ?? "");
    if (item && !item.text.trim()) setCol(kind, i, { [field]: "" } as Partial<Row>);
  };

  /** Inserts lines in the study right after the line with id `afterId` (or after the node's last line). */
  const insert = (added: Row[], afterId?: string) =>
    update((s) => {
      let at = afterId ? s.rows.findIndex((r) => r.id === afterId) + 1 : 0;
      if (!afterId || at === 0) {
        const last = s.rows.map((r) => r.nodeId).lastIndexOf(node.id);
        at = last === -1 ? s.rows.length : last + 1;
      }
      return { ...s, rows: [...s.rows.slice(0, at), ...added, ...s.rows.slice(at)] };
    });

  /**
   * A new line below the group at `level` of line `i`: another scenario (0), cause (1), consequence
   * (2) or safeguard (3). It copies what it shares with the group above, so it joins it.
   */
  const newLine = (level: Level | 3, i?: number) => {
    if (i == null || !rows[i]) {
      const row = newRow(node.id, "", mode);
      insert([row]);
      focusLater(`${row.id}:scenario`);
      return;
    }
    const src = rows[i];
    const end = span(level, i)[1] - 1;
    const row = newRow(node.id, "", mode || src.mode);
    if (level >= 1) Object.assign(row, { scenario: src.scenario, mode: src.mode });
    if (level >= 2) row.causeId = src.causeId;
    if (level >= 3) Object.assign(row, { consequenceId: src.consequenceId, likelihood: src.likelihood, severity: src.severity });
    insert([row], rows[end].id);
    focusLater(`${row.id}:${FOCUS_AFTER_ADD[level]}`);
  };

  const duplicate = (id: string, col: string) => {
    const from = study.rows.find((r) => r.id === id);
    if (!from) return;
    const row: Row = { ...structuredClone(from), id: uid(), actionId: "" };
    insert([row], id);
    focusLater(`${row.id}:${col}`);
  };

  const remove = (ids: string[], col?: string) => {
    if (ids.length === 0) return;
    const set = new Set(ids);
    const at = ids.map((id) => rows.findIndex((r) => r.id === id));
    const neighbour = rows[Math.max(...at) + 1] ?? rows[Math.min(...at) - 1];
    update((s) => ({ ...s, rows: s.rows.filter((r) => !set.has(r.id)) }));
    if (neighbour && col) focusLater(`${neighbour.id}:${col}`);
    const undoKey = km.undo?.[0];
    const what = ids.length === 1 ? `Line ${refs.get(ids[0]) ?? ""}` : `${ids.length} lines`;
    notify(`${what} deleted${undoKey ? ` — ${formatBinding(undoKey)} to undo` : ""}`);
  };

  /** Swaps a line with the visible line above or below. */
  const move = (id: string, dir: -1 | 1, col?: string) => {
    const i = rows.findIndex((r) => r.id === id);
    const other = rows[i + dir];
    if (!other) return;
    update((s) => {
      const a = s.rows.findIndex((r) => r.id === id);
      const b = s.rows.findIndex((r) => r.id === other.id);
      const next = [...s.rows];
      [next[a], next[b]] = [next[b], next[a]];
      return { ...s, rows: next };
    });
    if (col) focusLater(`${id}:${col}`);
  };

  /** Makes a cell the same as the line above its group: a coded cell links the same item. */
  const fillDown = (i: number, col: Col) => {
    const [a] = span(LEVEL[col], i);
    const above = rows[a - 1];
    if (!above) return notify("No line above to copy from");
    const kind = KIND_OF[col];
    if (kind) return link(kind, i, above[ITEM_FIELD[kind]]);
    const patch: Partial<Row> =
      col === "likelihood" || col === "severity"
        ? { likelihood: above.likelihood, severity: above.severity }
        : col === "residualLikelihood" || col === "residualSeverity"
          ? { residualLikelihood: above.residualLikelihood, residualSeverity: above.residualSeverity }
          : ({ [col]: above[col as keyof Row] } as Partial<Row>);
    setCol(col, i, patch);
  };

  // ---- Cell values as text (copy) and from text (paste) ----

  const levelCode = (axis: "likelihood" | "severity", v: number | null) => (v != null ? (m[axis][v - 1]?.code ?? "") : "");

  const cellValue = (r: Row, col: Col): CellValue => {
    const kind = KIND_OF[col];
    if (kind) {
      const it = items.get(r[ITEM_FIELD[kind]]);
      return { text: it?.text ?? "", itemId: it?.id };
    }
    if (col === "likelihood") return { text: levelCode("likelihood", r.likelihood) };
    if (col === "severity") return { text: levelCode("severity", r.severity) };
    if (col === "residualLikelihood") return { text: levelCode("likelihood", r.residualLikelihood) };
    if (col === "residualSeverity") return { text: levelCode("severity", r.residualSeverity) };
    return { text: String(r[col as keyof Row] ?? "") };
  };

  const parseLevel = (axis: "likelihood" | "severity", text: string): number | null => {
    const t = text.trim().toLowerCase();
    if (!t) return null;
    const i = m[axis].findIndex((l) => l.code.toLowerCase() === t || l.label.toLowerCase() === t || `${l.code} · ${l.label}`.toLowerCase() === t);
    if (i !== -1) return i + 1;
    const n = Number(t);
    return Number.isInteger(n) && n >= 1 && n <= m[axis].length ? n : null;
  };

  /**
   * Writes values into lines: `grid[i][j]` goes to line `r0 + i` (new lines are added past the end)
   * and to the `v0 + j`-th visible column. One undo step.
   */
  const writeGrid = (grid: CellValue[][], r0: number, v0: number) => {
    const ids = rows.map((r) => r.id);
    const newScenarios: string[] = [];
    update((s0) => {
      let s = s0;
      const added: Row[] = [];
      const patches = new Map<string, Partial<Row>>();
      grid.forEach((line, i) => {
        let id = ids[r0 + i];
        if (!id) {
          const row = newRow(node.id, "", mode);
          added.push(row);
          id = row.id;
        }
        const patch: Partial<Row> = {};
        line.forEach((value, j) => {
          const c = vis[v0 + j];
          if (c == null) return;
          const col = COLS[c];
          const text = value.text.replace(/\r/g, "");
          const kind = KIND_OF[col];
          if (kind) {
            const field = ITEM_FIELD[kind];
            if (value.itemId && s.items.some((it) => it.id === value.itemId)) patch[field] = value.itemId;
            else if (!text.trim()) patch[field] = "";
            else {
              const same = s.items.find((it) => it.kind === kind && normKey(it.text) === normKey(text));
              if (same) patch[field] = same.id;
              else {
                const [next, item] = createItem(s, kind, text.trim());
                s = next;
                patch[field] = item.id;
              }
            }
          } else if (col === "scenario") {
            const name = findScenario(s.categories, text) ?? findScenario(library, text) ?? text.trim();
            if (name && !findScenario(s.categories, name)) {
              s = { ...s, categories: withScenario(s.categories, name, library) };
              newScenarios.push(name);
            }
            patch.scenario = name;
          } else if (col === "mode") {
            const t = text.trim();
            patch.mode = /^all modes$/i.test(t) ? "" : (study.modes.find((md) => md.toLowerCase() === t.toLowerCase()) ?? t);
          } else if (col === "likelihood" || col === "residualLikelihood") {
            patch[col] = parseLevel("likelihood", text);
          } else if (col === "severity" || col === "residualSeverity") {
            patch[col] = parseLevel("severity", text);
          } else if (col === "status") {
            patch.status = STATUSES.find((st) => st.toLowerCase() === text.trim().toLowerCase()) ?? (text.trim() || "Open");
          } else {
            (patch as Record<string, unknown>)[col] = text;
          }
        });
        patches.set(id, { ...(patches.get(id) ?? {}), ...patch });
      });
      const apply = (r: Row) => (patches.has(r.id) ? { ...r, ...patches.get(r.id) } : r);
      let all = s.rows.map(apply);
      if (added.length) {
        const lastId = ids[ids.length - 1];
        const at = lastId ? all.findIndex((r) => r.id === lastId) + 1 : all.length;
        all = [...all.slice(0, at), ...added.map(apply), ...all.slice(at)];
      }
      return { ...s, rows: all };
    });
    for (const n of newScenarios) onNewScenario(n);
    if (newScenarios.length) notify(`Added to this study and to the suggested hazards: ${newScenarios.join(", ")}`);
  };

  // ---- Selection of cells and lines ----

  const [range, setRange] = useState<Range | null>(null);
  const drag = useRef<{ from: Pos; lines: boolean } | null>(null);
  const norm = (rg: Range) => ({
    r0: Math.min(rg.a.r, rg.b.r),
    r1: Math.max(rg.a.r, rg.b.r),
    v0: rg.lines ? 0 : Math.min(rg.a.v, rg.b.v),
    v1: rg.lines ? vis.length - 1 : Math.max(rg.a.v, rg.b.v),
  });
  const sel = range ? norm(range) : null;
  const selected = (r0: number, n: number, c: number) => {
    if (!sel) return false;
    const v = visPos.get(c);
    return v != null && v >= sel.v0 && v <= sel.v1 && r0 <= sel.r1 && r0 + n - 1 >= sel.r0;
  };

  /** The block under the selection, for the clipboard. */
  const clipOf = (rg: Range): Clip => {
    const { r0, r1, v0, v1 } = norm(rg);
    const lines = rows.slice(r0, r1 + 1);
    const cells = lines.map((r) => vis.slice(v0, v1 + 1).map((c) => cellValue(r, COLS[c])));
    const text = toTsv(cells.map((line) => line.map((v) => v.text)));
    return rg.lines ? { kind: "rows", rows: structuredClone(lines), text } : { kind: "cells", cells, text };
  };

  // While cells are selected, a hidden text box holds their text and the focus, so the app's (and
  // the system's) Copy, Cut and Paste act on them.
  useLayoutEffect(() => {
    const el = sink.current;
    if (!range || !el) return;
    el.value = clipOf(range).text || " ";
    el.focus({ preventScroll: true });
    el.select();
  }, [range]); // eslint-disable-line react-hooks/exhaustive-deps

  const posOf = (el: Element | null): Pos | null => {
    const td = el?.closest<HTMLElement>("td[data-cell], td[data-line]");
    if (!td || !table.current?.contains(td)) return null;
    if (td.dataset.line != null) return { r: Number(td.dataset.line), v: -1 };
    const v = visPos.get(Number(td.dataset.cell));
    return v == null ? null : { r: Number(td.dataset.row), v };
  };

  /** The cell of column `c` that covers line `r` (merged cells cover several lines). */
  const cellAt = (r: number, c: number): HTMLElement | null => {
    const els = table.current?.querySelectorAll<HTMLElement>(`[data-c="${c}"]`) ?? [];
    for (const el of els) {
      const r0 = Number(el.dataset.r);
      if (r >= r0 && r < r0 + Number(el.dataset.span ?? 1)) return el;
    }
    return null;
  };

  const clearSelection = (focus?: Pos) => {
    setRange(null);
    if (focus && vis[focus.v] != null) {
      const el = cellAt(focus.r, vis[focus.v]);
      if (el) focusEl(el, "end");
    }
  };

  const onMouseDown = (e: React.MouseEvent<HTMLTableElement>) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest("button, .col-resize, th")) return;
    const p = posOf(t);
    if (!p) return;
    const lines = p.v === -1;
    const from = lines ? { r: p.r, v: 0 } : p;
    // Shift+click extends from the focused cell (or the current selection).
    const focused = posOf(document.activeElement);
    const anchor = range?.a ?? (focused && focused.v !== -1 ? focused : null);
    if (e.shiftKey && anchor) {
      e.preventDefault();
      setRange({ a: anchor, b: from, lines: lines || !!range?.lines });
      return;
    }
    if (lines) {
      e.preventDefault();
      setRange({ a: from, b: from, lines: true });
    } else if (range) setRange(null);
    drag.current = { from, lines };
  };

  const onMouseOver = (e: React.MouseEvent<HTMLTableElement>) => {
    const d = drag.current;
    if (!d || !(e.buttons & 1)) return;
    const p = posOf(e.target as HTMLElement);
    if (!p) return;
    const to = p.v === -1 ? { r: p.r, v: 0 } : p;
    if (!d.lines && to.r === d.from.r && to.v === d.from.v && !range) return;
    window.getSelection()?.removeAllRanges();
    setRange({ a: d.from, b: to, lines: d.lines });
  };

  // At the end of a drag the clipboard box takes the focus again (a drag that began in a cell's
  // text can leave it elsewhere).
  const rangeRef = useRef(range);
  rangeRef.current = range;
  useEffect(() => {
    const up = () => {
      const dragged = drag.current;
      drag.current = null;
      if (dragged && rangeRef.current && sink.current && document.activeElement !== sink.current) {
        sink.current.focus({ preventScroll: true });
        sink.current.select();
      }
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);

  const pasteText = (text: string, at: Pos, asLines: boolean) => {
    const clip = recall(text);
    if (clip?.kind === "rows") {
      // Whole lines are added below, with every field (and the same codes).
      const target = rows[Math.min(at.r, rows.length - 1)];
      const copies = clip.rows.map((r) => ({ ...structuredClone(r), id: uid(), nodeId: node.id, actionId: "" }));
      insert(copies, target?.id);
      const first = Math.min(at.r, rows.length - 1) + 1;
      setRange({ a: { r: first, v: 0 }, b: { r: first + copies.length - 1, v: 0 }, lines: true });
      notify(`${copies.length} line${copies.length === 1 ? "" : "s"} pasted`);
      return;
    }
    const grid: CellValue[][] = clip?.kind === "cells" ? clip.cells : parseTsv(text).map((line) => line.map((t) => ({ text: t })));
    const v0 = asLines ? 0 : at.v;
    writeGrid(grid, at.r, v0);
    const w = Math.max(...grid.map((l) => l.length));
    setRange({ a: { r: at.r, v: v0 }, b: { r: at.r + grid.length - 1, v: Math.min(vis.length - 1, v0 + w - 1) }, lines: false });
  };

  const clearCells = (rg: Range) => {
    const { r0, r1, v0, v1 } = norm(rg);
    writeGrid(
      rows.slice(r0, r1 + 1).map(() => vis.slice(v0, v1 + 1).map((c) => ({ text: COLS[c] === "status" ? "Open" : "" }))),
      r0,
      v0,
    );
  };

  const onSinkCopy = (e: React.ClipboardEvent<HTMLTextAreaElement>, cut: boolean) => {
    if (!range) return;
    e.preventDefault();
    const clip = clipOf(range);
    e.clipboardData.setData("text/plain", clip.text);
    remember(clip);
    if (cut) {
      const { r0, r1 } = norm(range);
      if (range.lines) {
        remove(rows.slice(r0, r1 + 1).map((r) => r.id));
        setRange(null);
      } else clearCells(range);
    } else notify(`Copied ${range.lines ? "lines" : "cells"}`);
  };

  const onSinkPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!range) return;
    e.preventDefault();
    const { r0, r1, v0 } = norm(range);
    pasteText(e.clipboardData.getData("text/plain"), { r: range.lines ? r1 : r0, v: v0 }, range.lines);
  };

  const onSinkKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!range) return;
    const { r0, r1, v0, v1 } = norm(range);
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const clamp = (p: Pos): Pos => ({ r: Math.max(0, Math.min(rows.length - 1, p.r)), v: Math.max(0, Math.min(vis.length - 1, p.v)) });
    if (e.key === "Escape") {
      e.preventDefault();
      clearSelection({ r: r0, v: v0 });
    } else if (range.lines && (e.key === "Delete" || e.key === "Backspace") && !mod) {
      // Selected lines: Delete removes them (undo brings them back).
      e.preventDefault();
      remove(rows.slice(r0, r1 + 1).map((r) => r.id));
      setRange(null);
    } else if ((e.key === "Delete" || e.key === "Backspace") && !mod) {
      e.preventDefault();
      clearCells(range);
    } else if (ARROWS[e.key]) {
      e.preventDefault();
      const [dr, dv] = ARROWS[e.key];
      if (e.shiftKey) setRange({ ...range, lines: false, b: clamp({ r: range.b.r + dr, v: range.b.v + dv }) });
      else clearSelection(clamp({ r: r0 + dr, v: v0 + dv }));
    } else if (e.key === "Enter" || e.key === "Tab" || e.key === "F2") {
      e.preventDefault();
      clearSelection({ r: r0, v: v0 });
    } else if (mod && e.code === "KeyA") {
      e.preventDefault();
      setRange({ a: { r: 0, v: 0 }, b: { r: rows.length - 1, v: vis.length - 1 }, lines: false });
    } else if (!mod && !e.altKey && e.key.length === 1) {
      // Typing over one selected cell edits it, as in a spreadsheet.
      if (r0 === r1 && v0 === v1) clearSelection({ r: r0, v: v0 });
      else e.preventDefault();
    }
  };

  // ---- Keyboard ----

  /** First visible cell that starts on line `r` (skipping merged cells that began above). */
  const firstOnLine = (r: number) => {
    for (const c of vis) {
      const el = cellAt(r, c);
      if (el && Number(el.dataset.r) === r) return el;
    }
    return null;
  };

  const go = (from: HTMLElement, how: "next" | "prev" | "down" | "up"): boolean => {
    const r = Number(from.dataset.r);
    const n = Number(from.dataset.span ?? 1);
    const c = Number(from.dataset.c);
    const v = visPos.get(c) ?? 0;
    let target: HTMLElement | null = null;
    if (how === "next") target = v < vis.length - 1 ? cellAt(r, vis[v + 1]) : firstOnLine(r + n);
    if (how === "prev") target = v > 0 ? cellAt(r, vis[v - 1]) : cellAt(r - 1, vis[vis.length - 1]);
    if (how === "down") target = cellAt(r + n, c);
    if (how === "up") target = cellAt(r - 1, c);
    if (!target) {
      // Tab past the last cell starts a new scenario line, as in a word-processor table.
      if (how === "next" && r + n >= rows.length) {
        newLine(0, rows.length - 1);
        return true;
      }
      return false;
    }
    focusEl(target, "end");
    return true;
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTableElement>) => {
    const el = e.target as HTMLElement;
    if (el.dataset.c == null || e.defaultPrevented) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    // ⌘C / ⌘X with no text selected, and ⌘V on a list, act on the whole cell: selecting it moves the
    // focus to the clipboard box before the copy or paste happens.
    if (mod && !e.altKey && !e.shiftKey && (e.code === "KeyC" || e.code === "KeyX" || e.code === "KeyV")) {
      const ta = el instanceof HTMLTextAreaElement ? el : null;
      const whole = ta ? e.code !== "KeyV" && ta.selectionStart === ta.selectionEnd : true;
      const p = posOf(el);
      if (whole && p) {
        setRange({ a: p, b: p, lines: false });
        return;
      }
    }
    const cmd = match(km, e, "worksheet");
    const nav: Record<string, "next" | "prev" | "down" | "up"> = {
      "ws-next-cell": "next",
      "ws-prev-cell": "prev",
      "ws-down": "down",
      "ws-up": "up",
    };
    if (cmd && nav[cmd]) {
      e.preventDefault();
      go(el, nav[cmd]);
      return;
    }
    // Alt+Enter on a rating or list cell adds a line at that column's level (text cells handle it themselves).
    if (cmd === "ws-newline" && el instanceof HTMLSelectElement) {
      e.preventDefault();
      newLine(LEVEL[COLS[Number(el.dataset.c)]], Number(el.dataset.r));
      return;
    }
    if (cmd && cmd !== "ws-newline" && cmd !== "ws-cancel" && cmd !== "ws-linebreak") {
      e.preventDefault();
      dispatch(cmd, "key");
      return;
    }
    // Shift+arrows from a cell whose text is empty or fully selected start selecting cells.
    if (e.shiftKey && !mod && !e.altKey && ARROWS[e.key]) {
      const ta = el instanceof HTMLTextAreaElement ? el : null;
      const whole = !ta || ta.value === "" || (ta.selectionStart === 0 && ta.selectionEnd === ta.value.length);
      const p = posOf(el);
      if (whole && p) {
        e.preventDefault();
        const [dr, dv] = ARROWS[e.key];
        const b = { r: Math.max(0, Math.min(rows.length - 1, p.r + dr)), v: Math.max(0, Math.min(vis.length - 1, p.v + dv)) };
        setRange({ a: p, b, lines: false });
      }
      return;
    }
    // Arrow keys leave a cell when the caret is already at its edge.
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const isText = el instanceof HTMLTextAreaElement;
    const ta = el as HTMLTextAreaElement;
    const collapsed = !isText || ta.selectionStart === ta.selectionEnd;
    let how: "next" | "prev" | "down" | "up" | null = null;
    if (e.key === "ArrowRight" && (!isText || (collapsed && ta.selectionEnd === ta.value.length))) how = "next";
    if (e.key === "ArrowLeft" && (!isText || (collapsed && ta.selectionStart === 0))) how = "prev";
    if (isText && e.key === "ArrowDown" && collapsed && ta.value.indexOf("\n", ta.selectionEnd) === -1) how = "down";
    if (isText && e.key === "ArrowUp" && collapsed && ta.value.lastIndexOf("\n", ta.selectionStart - 1) === -1) how = "up";
    if (how && go(el, how)) e.preventDefault();
  };

  /**
   * Pasting into a cell being edited: several cells (from the app or Excel) fill the cells from there;
   * whole lines are added below; a code copied from another cell links the same item.
   */
  const onPaste = (e: React.ClipboardEvent<HTMLTableElement>) => {
    const el = e.target as HTMLElement;
    const p = posOf(el);
    if (!p || p.v === -1 || el.dataset.c == null) return;
    const text = e.clipboardData.getData("text/plain");
    const clip = recall(text);
    const kind = KIND_OF[COLS[Number(el.dataset.c)]];
    const linkOne = clip?.kind === "cells" && clip.cells.length === 1 && clip.cells[0].length === 1 && !!kind && !!clip.cells[0][0].itemId;
    if (isGrid(text) || clip?.kind === "rows" || linkOne) {
      e.preventDefault();
      pasteText(text, p, false);
    }
  };

  useCommands((id) => {
    if (!id.startsWith("ws-")) return false;
    if (range && id === "ws-delete-row") {
      const { r0, r1 } = norm(range);
      remove(rows.slice(r0, r1 + 1).map((r) => r.id));
      setRange(null);
      return true;
    }
    const el = document.activeElement as HTMLElement | null;
    const inSheet = !!el && !!table.current?.contains(el) && el.dataset.c != null;
    const i = inSheet ? Number(el.dataset.r) : -1;
    const rowId = inSheet ? rows[i]?.id : undefined;
    const col = inSheet ? (COLS[Number(el.dataset.c)] as Col) : undefined;
    switch (id) {
      case "ws-add-row":
        newLine(0, rowId ? i : rows.length - 1);
        return true;
      case "ws-continue":
        if (rowId) newLine(3, i);
        else if (rows.length) newLine(3, rows.length - 1);
        else newLine(0);
        return true;
    }
    if (!rowId || !col) return id === "ws-fill-down" || id === "ws-delete-row" ? (notify("Select a cell in the worksheet first"), true) : false;
    switch (id) {
      case "ws-fill-down":
        fillDown(i, col);
        return true;
      case "ws-duplicate":
        duplicate(rowId, col);
        return true;
      case "ws-move-up":
        move(rowId, -1, col);
        return true;
      case "ws-move-down":
        move(rowId, 1, col);
        return true;
      case "ws-delete-row":
        remove([rowId], col);
        return true;
    }
    return false;
  });

  /** A click on a cell's empty area edits the cell, like clicking the cell in a spreadsheet. */
  const onCellMouseDown = (e: React.MouseEvent<HTMLTableCellElement>) => {
    if (e.shiftKey) return;
    const t = e.target as HTMLElement;
    if (t !== e.currentTarget && !t.classList.contains("cell-pad") && !t.classList.contains("item-cell")) return;
    const el = e.currentTarget.querySelector<HTMLElement>("[data-c]");
    if (!el) return;
    e.preventDefault();
    focusEl(el, "end");
    if (el instanceof HTMLSelectElement) {
      try {
        (el as HTMLSelectElement & { showPicker?: () => void }).showPicker?.();
      } catch {
        // Not supported: the select is focused and opens with the keyboard.
      }
    }
  };

  const fillKey = formatBinding(km["ws-fill-down"]?.[0] ?? "Mod+D");
  const newLineKey = formatBinding(km["ws-newline"]?.[0] ?? "Alt+Enter");

  /** A cell of column `col`, merged over its group when the column belongs to one. */
  const cell = (col: DCol, i: number, className: string, children: React.ReactNode) => {
    if (!shown(col)) return null;
    const level: Level | 3 = col === "risk" ? 2 : col === "resRisk" ? 3 : LEVEL[col];
    if (level !== 3 && !starts[level][i]) return null;
    const [a, b] = level === 3 ? [i, i + 1] : spanOf(starts[level], i);
    const c = col === "risk" || col === "resRisk" ? undefined : C[col];
    return (
      <td
        key={col}
        rowSpan={b - a}
        data-cell={c}
        data-row={a}
        className={`${className} ${level !== 3 ? `grp grp-${level}` : ""} ${c != null && selected(a, b - a, c) ? "in-range" : ""}`}
        onMouseDown={c != null ? onCellMouseDown : undefined}
      >
        {children}
      </td>
    );
  };

  const itemCell = (kind: ItemKind, i: number) => {
    const r = rows[i];
    const level = LEVEL[kind];
    const [a, b] = span(level, i);
    const item = items.get(r[ITEM_FIELD[kind]]);
    const inGroup = new Set(rows.slice(a, b).map((x) => x.id));
    const elsewhere = item ? (uses.get(item.id) ?? []).filter((x) => !inGroup.has(x.id)).map((x) => refs.get(x.id) ?? "") : [];
    const above = rows[a - 1];
    const aboveItem = above && !item ? items.get(above[ITEM_FIELD[kind]]) : undefined;
    return (
      <ItemCell
        item={item}
        elsewhere={elsewhere}
        cellId={`${r.id}:${kind}`}
        r={a}
        span={b - a}
        c={C[kind]}
        rowId={r.id}
        entries={index[kind]}
        placeholder={aboveItem ? `${fillKey}: same as above (${aboveItem.code})` : `Type, or pick an existing ${ITEM_LABEL[kind].toLowerCase()}`}
        onText={(t) => setItemText(kind, i, t)}
        onCommitNew={(t) => commitNew(kind, i, t)}
        onPick={(e) => e.itemId && link(kind, i, e.itemId)}
        onBlur={() => blurItem(kind, i)}
        onNewLine={() => newLine(level, i)}
        onSeparate={() => separate(kind, i)}
        onOpen={() => item && onOpenItem(item.id)}
        addLabel={ADD_LABEL[level]}
        newLineKey={newLineKey}
      />
    );
  };

  const header = (d: (typeof DISPLAY)[number]) => {
    const c = d.key === "risk" || d.key === "resRisk" ? undefined : C[d.key];
    return (
      <th key={d.key} data-c={c} title={d.title}>
        <span className="th-label">{d.label}</span>
        <button className="th-hide" tabIndex={-1} title={`Hide “${d.title ?? d.label}”`} onClick={() => toggleColumn(d.key)}>
          <EyeIcon />
        </button>
        <span
          className="col-resize"
          title="Drag to resize · double-click for the default width"
          onPointerDown={(e) => startResize(d.key, e)}
          onDoubleClick={() => resetWidth(d.key)}
        />
      </th>
    );
  };

  return (
    <div className="sheet-wrap">
      <style>{columnFocusCss(vis)}</style>
      <div className="sheet-bar">
        <div className="columns-menu">
          <button className="btn small" onClick={() => setShowColumns((v) => !v)} aria-expanded={showColumns}>
            <EyeIcon /> Columns{hidden.size > 0 && ` · ${hidden.size} hidden`}
          </button>
          {showColumns && (
            <div className="columns-pop" onMouseLeave={() => setShowColumns(false)}>
              {DISPLAY.map((d) => (
                <label key={d.key} className="columns-item">
                  <input type="checkbox" checked={shown(d.key)} onChange={() => toggleColumn(d.key)} />
                  <span>{d.title ?? d.label}</span>
                </label>
              ))}
              <div className="columns-actions">
                <button className="link-btn inline" onClick={() => setCols((p) => ({ ...p, hidden: [] }))}>Show all</button>
                <button className="link-btn inline" onClick={() => setCols((p) => ({ ...p, widths: {} }))}>Default widths</button>
              </div>
            </div>
          )}
        </div>
        <span className="muted sheet-bar-tip">
          Drag over cells, or click Ref, to select · <kbd>{formatBinding("Mod+C")}</kbd> <kbd>{formatBinding("Mod+X")}</kbd>{" "}
          <kbd>{formatBinding("Mod+V")}</kbd> copy, cut and paste (also with Excel) · drag a column edge to resize
        </span>
      </div>
      <textarea
        ref={sink}
        className="clip-sink"
        aria-hidden="true"
        tabIndex={-1}
        onCopy={(e) => onSinkCopy(e, false)}
        onCut={(e) => onSinkCopy(e, true)}
        onPaste={onSinkPaste}
        onKeyDown={onSinkKey}
        onBlur={(e) => {
          // Moving the focus to another control outside the worksheet ends the selection.
          const to = e.relatedTarget as HTMLElement | null;
          if (to && !table.current?.contains(to)) setRange(null);
        }}
      />
      <table
        className={`sheet worksheet ${range ? "selecting" : ""}`}
        ref={table}
        style={{ width: tableWidth, minWidth: tableWidth }}
        onKeyDown={onKeyDown}
        onMouseDown={onMouseDown}
        onMouseOver={onMouseOver}
        onPaste={onPaste}
      >
        <colgroup>
          <col style={{ width: REF_WIDTH }} />
          {visible.map((d) => (
            <col key={d.key} style={{ width: width(d.key) }} />
          ))}
          <col style={{ width: TOOLS_WIDTH }} />
        </colgroup>
        <thead>
          <tr>
            <th className="c-ref">Ref</th>
            {visible.map(header)}
            <th className="c-tools" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const id = (col: string) => `${r.id}:${col}`;
            const hSpan = span(0, i);
            const qSpan = span(2, i);
            const text = (col: "recommendations" | "owner" | "comments") => (
              <GridText
                cellId={id(col)}
                r={i}
                c={C[col]}
                rowId={r.id}
                value={r[col]}
                onChange={(v) => patchRows(new Set([r.id]), { [col]: v })}
                entries={index[col]}
              />
            );
            // The last line of a scenario group gets a stronger bottom border.
            const groupEnd = i + 1 < rows.length && starts[0][i + 1];
            const lineSelected = !!sel && !!range?.lines && i >= sel.r0 && i <= sel.r1;
            return (
              <tr
                key={r.id}
                id={`row-${r.id}`}
                data-rowid={r.id}
                className={`${r.id === highlightId ? "highlight" : ""} ${groupEnd ? "group-end" : ""} ${lineSelected ? "line-selected" : ""}`}
              >
                <td className="c-ref ref" data-line={i} title="Click to select the line, Shift+click or drag for several">
                  {refs.get(r.id)}
                </td>
                {cell(
                  "scenario",
                  i,
                  "c-gw c-item",
                  <ScenarioCell
                    value={r.scenario}
                    cellId={id("scenario")}
                    r={hSpan[0]}
                    span={hSpan[1] - hSpan[0]}
                    c={C.scenario}
                    rowId={r.id}
                    entries={scenarioEntries}
                    known={!r.scenario || !!findScenario(study.categories, r.scenario)}
                    onCommit={(t) => commitScenario(i, t)}
                    onNewLine={() => newLine(0, i)}
                    newLineKey={newLineKey}
                  />,
                )}
                {cell(
                  "mode",
                  i,
                  "c-mode",
                  <select
                    value={r.mode}
                    data-cellid={id("mode")}
                    data-r={hSpan[0]}
                    data-span={hSpan[1] - hSpan[0]}
                    data-c={C.mode}
                    title={r.mode || "Applies to every operating mode"}
                    onChange={(e) => setCol("mode", i, { mode: e.target.value })}
                  >
                    <option value="">All modes</option>
                    {study.modes.map((md) => (
                      <option key={md} value={md}>
                        {md}
                      </option>
                    ))}
                    {r.mode && !study.modes.includes(r.mode) && <option value={r.mode}>{r.mode}</option>}
                  </select>,
                )}
                {cell("cause", i, "c-item", itemCell("cause", i))}
                {cell("consequence", i, "c-item", itemCell("consequence", i))}
                {cell(
                  "likelihood",
                  i,
                  "c-lvl",
                  <LevelSelect
                    title="Initial likelihood"
                    levels={m.likelihood}
                    value={r.likelihood}
                    onChange={(v) => setCol("likelihood", i, { likelihood: v })}
                    cell={{ cellId: id("likelihood"), r: qSpan[0], span: qSpan[1] - qSpan[0], c: C.likelihood }}
                  />,
                )}
                {cell(
                  "severity",
                  i,
                  "c-lvl",
                  <LevelSelect
                    title="Initial severity"
                    levels={m.severity}
                    value={r.severity}
                    onChange={(v) => setCol("severity", i, { severity: v })}
                    cell={{ cellId: id("severity"), r: qSpan[0], span: qSpan[1] - qSpan[0], c: C.severity }}
                  />,
                )}
                {cell("risk", i, "c-risk", <RiskBadge cls={riskClass(m, r.likelihood, r.severity)} />)}
                {cell("safeguard", i, "c-sg c-item", itemCell("safeguard", i))}
                {cell(
                  "residualLikelihood",
                  i,
                  "c-lvl",
                  <LevelSelect
                    title="Residual likelihood with this safeguard"
                    levels={m.likelihood}
                    value={r.residualLikelihood}
                    onChange={(v) => patchRows(new Set([r.id]), { residualLikelihood: v })}
                    cell={{ cellId: id("residualLikelihood"), r: i, c: C.residualLikelihood }}
                  />,
                )}
                {cell(
                  "residualSeverity",
                  i,
                  "c-lvl",
                  <LevelSelect
                    title="Residual severity with this safeguard"
                    levels={m.severity}
                    value={r.residualSeverity}
                    onChange={(v) => patchRows(new Set([r.id]), { residualSeverity: v })}
                    cell={{ cellId: id("residualSeverity"), r: i, c: C.residualSeverity }}
                  />,
                )}
                {cell("resRisk", i, "c-risk", <RiskBadge cls={riskClass(m, r.residualLikelihood, r.residualSeverity)} />)}
                {cell(
                  "recommendations",
                  i,
                  "c-rec",
                  <>
                    {r.actionId && r.recommendations.trim() && <span className="action-id" title="Action identifier">{r.actionId}</span>}
                    {text("recommendations")}
                  </>,
                )}
                {cell("owner", i, "c-owner", text("owner"))}
                {cell(
                  "status",
                  i,
                  "c-status",
                  <select
                    value={r.status}
                    data-cellid={id("status")}
                    data-r={i}
                    data-c={C.status}
                    onChange={(e) => patchRows(new Set([r.id]), { status: e.target.value })}
                  >
                    {STATUSES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                    {!STATUSES.includes(r.status as never) && <option>{r.status}</option>}
                  </select>,
                )}
                {cell("comments", i, "", text("comments"))}
                <td className="c-tools row-tools">
                  <button className="icon-btn" tabIndex={-1} title={`Move line up${hint(km, "ws-move-up")}`} disabled={i === 0} onClick={() => move(r.id, -1)}>↑</button>
                  <button className="icon-btn" tabIndex={-1} title={`Move line down${hint(km, "ws-move-down")}`} disabled={i === rows.length - 1} onClick={() => move(r.id, 1)}>↓</button>
                  <button className="icon-btn" tabIndex={-1} title={`Another safeguard for this consequence${hint(km, "ws-continue")}`} onClick={() => newLine(3, i)}>+</button>
                  <button className="icon-btn danger" tabIndex={-1} title={`Delete line${hint(km, "ws-delete-row")}`} onClick={() => remove([r.id])}>×</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="empty-note">No lines yet. Pick a hazardous scenario above or add a line.</p>}
      <div className="sheet-foot">
        <button className="link-btn" onClick={() => newLine(0, rows.length - 1)}>
          + New scenario line <span className="kbd-hint">{hint(km, "ws-add-row").trim()}</span>
        </button>
        <span className="muted sheet-tips">
          One line = one cause, consequence and safeguard · <kbd>{newLineKey}</kbd> another cause / consequence / safeguard in the
          same group · <kbd>{fillKey}</kbd> same as the line above · lines with the same scenario and codes are grouped
        </span>
      </div>
    </div>
  );
}

/** Highlights the header of the column holding the focus. */
const columnFocusCss = (vis: number[]) =>
  vis.map((c) => `.sheet:has([data-c="${c}"]:focus) th[data-c="${c}"]{color:var(--text);box-shadow:inset 0 -2px 0 var(--focus)}`).join("\n");

function focusEl(el: HTMLElement, caret: Caret) {
  el.focus({ preventScroll: false });
  if (el instanceof HTMLTextAreaElement) {
    const at = caret === "start" ? 0 : el.value.length;
    el.setSelectionRange(at, at);
  }
}

function EyeIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
      <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  );
}

/**
 * The hazardous scenario of a group: typed or picked from the risk database. The text applies when
 * the cell is left, so the worksheet does not regroup on every key.
 */
function ScenarioCell(props: {
  value: string;
  cellId: string;
  r: number;
  span: number;
  c: number;
  rowId: string;
  entries: Entry[];
  /** False for a scenario that is not in the study's database. */
  known: boolean;
  onCommit: (text: string) => void;
  onNewLine: () => void;
  newLineKey: string;
}) {
  const km = useKeyMap();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft != null && draft.trim() !== props.value) props.onCommit(draft);
    setDraft(null);
  };
  return (
    <div className="item-cell">
      <GridText
        cellId={props.cellId}
        r={props.r}
        span={props.span}
        c={props.c}
        rowId={props.rowId}
        itemId={`scn:${props.value}`}
        value={draft ?? props.value}
        onChange={setDraft}
        onPick={(e) => {
          setDraft(null);
          props.onCommit(e.text);
        }}
        entries={props.entries}
        placeholder="Type a hazardous scenario"
        onBlur={commit}
        onKey={(e) => {
          if (match(km, e, "worksheet") === "ws-newline") {
            e.preventDefault();
            e.stopPropagation();
            commit();
            props.onNewLine();
            return true;
          }
          return false;
        }}
      />
      {!props.known && <span className="scenario-new" title="Not in this study's list of hazards">not in the list</span>}
      <span className="cell-pad" />
      <button className="group-add" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={props.onNewLine} title={`New line with another scenario (${props.newLineKey})`}>
        + scenario
      </button>
    </div>
  );
}

/** A coded cause, consequence or safeguard: code, shared-use marker and its text. */
function ItemCell(props: {
  item?: Item;
  /** References of the lines outside this group that use the same item. */
  elsewhere: string[];
  cellId: string;
  r: number;
  span: number;
  c: number;
  rowId: string;
  entries: Entry[];
  placeholder: string;
  onText: (t: string) => void;
  /** Text typed in the empty cell, when the cell is left (creates or links the item). */
  onCommitNew: (t: string) => void;
  onPick: (e: Entry) => void;
  onBlur: () => void;
  onNewLine: () => void;
  onSeparate: () => void;
  onOpen: () => void;
  addLabel: string;
  newLineKey: string;
}) {
  const km = useKeyMap();
  const { item } = props;
  // Text of a new item, kept here until the cell is left so picking a suggestion uses no code.
  const [draft, setDraft] = useState("");
  const commit = () => {
    if (!item && draft.trim()) props.onCommitNew(draft);
    setDraft("");
  };
  return (
    <div className="item-cell">
      {item && (
        <div className="item-head">
          <button className="code-chip" tabIndex={-1} title={`${item.code}: show where it is used`} onMouseDown={(e) => e.preventDefault()} onClick={props.onOpen}>
            {item.code}
          </button>
          {props.elsewhere.length > 0 && (
            <>
              <span className="shared-mark" title={`Also used in line(s) ${props.elsewhere.join(", ")}: editing the text changes it everywhere`}>
                also in {props.elsewhere.slice(0, 2).join(", ")}
                {props.elsewhere.length > 2 && ` +${props.elsewhere.length - 2}`}
              </span>
              <button className="separate-btn" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={props.onSeparate} title="Give this group its own copy with a new code">
                Make separate
              </button>
            </>
          )}
        </div>
      )}
      <GridText
        cellId={props.cellId}
        r={props.r}
        span={props.span}
        c={props.c}
        rowId={props.rowId}
        itemId={item?.id}
        value={item ? item.text : draft}
        onChange={item ? props.onText : setDraft}
        onPick={(e) => {
          setDraft("");
          props.onPick(e);
        }}
        entries={props.entries}
        placeholder={props.placeholder}
        onBlur={() => {
          commit();
          props.onBlur();
        }}
        onKey={(e) => {
          if (match(km, e, "worksheet") === "ws-newline") {
            e.preventDefault();
            e.stopPropagation();
            commit();
            props.onNewLine();
            return true;
          }
          return false;
        }}
      />
      <span className="cell-pad" />
      <button className="group-add" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={props.onNewLine} title={`New line with another ${props.addLabel} (${props.newLineKey})`}>
        + {props.addLabel}
      </button>
    </div>
  );
}
