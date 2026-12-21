// The HAZID worksheet of a node. Each line is one hazard, cause, consequence and safeguard, all
// coded (H-, CA-, CO-, SG-). Consecutive lines that refer to the same hazard, cause and
// consequence are shown as merged groups, like a spreadsheet with merged cells:
//
//   H-001 │ CA-001 │ CO-001  L S risk │ SG-001  res. risk │ recommendation …
//         │        │                  │ SG-002  res. risk │
//         │ CA-002 │ CO-001  L S risk │ SG-002  res. risk │
//
// Keyboard: Tab/Enter/arrows move as in a spreadsheet, Alt+Enter adds a line under the hazard,
// cause or consequence of the current column, ⌘D makes a cell the same as the line above.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { dispatch, useCommands, useKeyMap } from "../bus";
import { newRow, uid } from "../defaults";
import { createItem, groupStarts, spanOf, usage, type Level } from "../groups";
import { formatBinding, hint, match } from "../keymap";
import { riskClass, rowRefs } from "../risk";
import { buildIndex, normKey, type Entry } from "../suggest";
import { ITEM_FIELD, ITEM_LABEL, STATUSES, type Item, type ItemKind, type Node, type Row, type Study } from "../types";
import { LevelSelect, RiskBadge } from "./fields";
import { GridText } from "./GridText";

const COLS = [
  "scenario",
  "mode",
  "hazard",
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
const LAST = COLS.length - 1;

/** Group level a column belongs to; 3 = the line itself. */
const LEVEL: Record<Col, Level | 3> = {
  scenario: 0,
  mode: 0,
  hazard: 0,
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

const KIND_OF: Partial<Record<Col, ItemKind>> = { hazard: "hazard", cause: "cause", consequence: "consequence", safeguard: "safeguard" };

/** What a new line at each level adds. */
const ADD_LABEL: Record<Level | 3, ItemKind> = { 0: "hazard", 1: "cause", 2: "consequence", 3: "safeguard" };

// Highlights the header of the column holding the focus.
const COLUMN_FOCUS_CSS = COLS.map(
  (_, c) => `.sheet:has([data-c="${c}"]:focus) th[data-c="${c}"]{color:var(--text);box-shadow:inset 0 -2px 0 var(--focus)}`,
).join("\n");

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
}

type Caret = "start" | "end";

export function Worksheet({ study, node, rows, update, mode, highlightId, notify, onOpenItem }: Props) {
  const km = useKeyMap();
  const table = useRef<HTMLTableElement>(null);
  const pending = useRef<{ cellId: string; caret: Caret } | null>(null);
  const refs = useMemo(() => rowRefs(study), [study.nodes, study.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const index = useMemo(() => buildIndex(study), [study.nodes, study.rows, study.items]); // eslint-disable-line react-hooks/exhaustive-deps
  const uses = useMemo(() => usage(study), [study.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = useMemo(() => new Map(study.items.map((i) => [i.id, i])), [study.items]);
  const starts = useMemo(() => groupStarts(rows), [rows]);
  const m = study.matrix;
  const allScenarios = study.categories.flatMap((c) => c.scenarios);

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

  /** Inserts `row` in the study right after the line with id `afterId` (or after the node's last line). */
  const insert = (row: Row, afterId?: string) =>
    update((s) => {
      let at = afterId ? s.rows.findIndex((r) => r.id === afterId) + 1 : 0;
      if (!afterId || at === 0) {
        const last = s.rows.map((r) => r.nodeId).lastIndexOf(node.id);
        at = last === -1 ? s.rows.length : last + 1;
      }
      return { ...s, rows: [...s.rows.slice(0, at), row, ...s.rows.slice(at)] };
    });

  /**
   * A new line below the group at `level` of line `i`: another hazard (0), cause (1), consequence (2)
   * or safeguard (3). It copies what it shares with the group above, so it joins it.
   */
  const newLine = (level: Level | 3, i?: number) => {
    if (i == null || !rows[i]) {
      const row = newRow(node.id, "", mode);
      insert(row);
      focusLater(`${row.id}:hazard`);
      return;
    }
    const src = rows[i];
    const end = span(level, i)[1] - 1;
    const row = newRow(node.id, "", mode || src.mode);
    if (level >= 1) Object.assign(row, { scenario: src.scenario, mode: src.mode, hazardId: src.hazardId });
    if (level >= 2) row.causeId = src.causeId;
    if (level >= 3) Object.assign(row, { consequenceId: src.consequenceId, likelihood: src.likelihood, severity: src.severity });
    insert(row, rows[end].id);
    focusLater(`${row.id}:${ADD_LABEL[level]}`);
  };

  const duplicate = (id: string, col: string) => {
    const from = study.rows.find((r) => r.id === id);
    if (!from) return;
    const row: Row = { ...structuredClone(from), id: uid(), actionId: "" };
    insert(row, id);
    focusLater(`${row.id}:${col}`);
  };

  const remove = (id: string, col?: string) => {
    const i = rows.findIndex((r) => r.id === id);
    const neighbour = rows[i + 1] ?? rows[i - 1];
    update((s) => ({ ...s, rows: s.rows.filter((r) => r.id !== id) }));
    if (neighbour && col) focusLater(`${neighbour.id}:${col}`);
    const undoKey = km.undo?.[0];
    notify(`Line ${refs.get(id) ?? ""} deleted${undoKey ? ` — ${formatBinding(undoKey)} to undo` : ""}`);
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

  // ---- Keyboard ----

  /** The cell of column `c` that covers line `r` (merged cells cover several lines). */
  const cellAt = (r: number, c: number): HTMLElement | null => {
    const els = table.current?.querySelectorAll<HTMLElement>(`[data-c="${c}"]`) ?? [];
    for (const el of els) {
      const r0 = Number(el.dataset.r);
      if (r >= r0 && r < r0 + Number(el.dataset.span ?? 1)) return el;
    }
    return null;
  };
  /** First cell that starts on line `r` (skipping merged cells that began above). */
  const firstOnLine = (r: number) => {
    for (let c = 0; c <= LAST; c++) {
      const el = cellAt(r, c);
      if (el && Number(el.dataset.r) === r) return el;
    }
    return null;
  };

  const go = (from: HTMLElement, how: "next" | "prev" | "down" | "up"): boolean => {
    const r = Number(from.dataset.r);
    const n = Number(from.dataset.span ?? 1);
    const c = Number(from.dataset.c);
    let target: HTMLElement | null = null;
    if (how === "next") target = c < LAST ? cellAt(r, c + 1) : firstOnLine(r + n);
    if (how === "prev") target = c > 0 ? cellAt(r, c - 1) : cellAt(r - 1, LAST);
    if (how === "down") target = cellAt(r + n, c);
    if (how === "up") target = cellAt(r - 1, c);
    if (!target) {
      // Tab past the last cell starts a new hazard line, as in a word-processor table.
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

  useCommands((id) => {
    if (!id.startsWith("ws-")) return false;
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
        remove(rowId, col);
        return true;
    }
    return false;
  });

  /** A click on a cell's empty area edits the cell, like clicking the cell in a spreadsheet. */
  const onCellMouseDown = (e: React.MouseEvent<HTMLTableCellElement>) => {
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

  /** A merged cell for a group level: rendered on the group's first line only. */
  const groupCell = (level: Level, i: number, className: string, children: React.ReactNode, key: string) => {
    if (!starts[level][i]) return null;
    const [a, b] = spanOf(starts[level], i);
    return (
      <td key={key} rowSpan={b - a} className={`${className} grp grp-${level}`} onMouseDown={onCellMouseDown}>
        {children}
      </td>
    );
  };

  const itemCell = (kind: ItemKind, i: number) => {
    const r = rows[i];
    const level = LEVEL[kind];
    const [a, b] = span(level, i);
    const id = r[ITEM_FIELD[kind]];
    const item = items.get(id);
    const inGroup = new Set(rows.slice(a, b).map((x) => x.id));
    const elsewhere = item ? (uses.get(item.id) ?? []).filter((x) => !inGroup.has(x.id)).map((x) => refs.get(x.id) ?? "") : [];
    const above = rows[a - 1];
    const aboveItem = above && !item ? items.get(above[ITEM_FIELD[kind]]) : undefined;
    return (
      <ItemCell
        kind={kind}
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

  return (
    <div className="sheet-wrap">
      <style>{COLUMN_FOCUS_CSS}</style>
      <table className="sheet worksheet" ref={table} onKeyDown={onKeyDown}>
        <thead>
          <tr>
            <th className="c-ref">Ref</th>
            <th className="c-gw" data-c={C.scenario}>Hazardous scenario</th>
            <th className="c-mode" data-c={C.mode}>Mode</th>
            <th data-c={C.hazard}>Hazard</th>
            <th data-c={C.cause}>Cause</th>
            <th data-c={C.consequence}>Consequence</th>
            <th className="c-lvl" title="Initial likelihood" data-c={C.likelihood}>L</th>
            <th className="c-lvl" title="Initial severity" data-c={C.severity}>S</th>
            <th className="c-risk" title="Initial risk, before safeguards">Risk</th>
            <th className="c-sg" data-c={C.safeguard}>Safeguard</th>
            <th className="c-lvl" title="Residual likelihood with this safeguard" data-c={C.residualLikelihood}>Res. L</th>
            <th className="c-lvl" title="Residual severity with this safeguard" data-c={C.residualSeverity}>Res. S</th>
            <th className="c-risk" title="Residual risk with this safeguard">Res. risk</th>
            <th data-c={C.recommendations}>Recommendations</th>
            <th className="c-owner" data-c={C.owner}>Owner</th>
            <th className="c-status" data-c={C.status}>Status</th>
            <th data-c={C.comments}>Comments</th>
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
            // The last line of a hazard group gets a stronger bottom border.
            const groupEnd = i + 1 < rows.length && starts[0][i + 1];
            return (
              <tr
                key={r.id}
                id={`row-${r.id}`}
                data-rowid={r.id}
                className={`${r.id === highlightId ? "highlight" : ""} ${groupEnd ? "group-end" : ""}`}
              >
                <td className="c-ref ref">{refs.get(r.id)}</td>
                {groupCell(
                  0,
                  i,
                  "c-gw",
                  <select
                    value={r.scenario}
                    data-cellid={id("scenario")}
                    data-r={hSpan[0]}
                    data-span={hSpan[1] - hSpan[0]}
                    data-c={C.scenario}
                    onChange={(e) => setCol("scenario", i, { scenario: e.target.value })}
                  >
                    <option value="">–</option>
                    {study.categories.map((cat) => (
                      <optgroup key={cat.id} label={cat.name}>
                        {cat.scenarios.map((sc) => (
                          <option key={sc.id} value={sc.name}>
                            {sc.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                    {r.scenario && !allScenarios.some((sc) => sc.name === r.scenario) && <option value={r.scenario}>{r.scenario}</option>}
                  </select>,
                  "scenario",
                )}
                {groupCell(
                  0,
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
                  "mode",
                )}
                {groupCell(0, i, "c-item", itemCell("hazard", i), "hazard")}
                {groupCell(1, i, "c-item", itemCell("cause", i), "cause")}
                {groupCell(2, i, "c-item", itemCell("consequence", i), "consequence")}
                {groupCell(
                  2,
                  i,
                  "c-lvl",
                  <LevelSelect
                    title="Initial likelihood"
                    levels={m.likelihood}
                    value={r.likelihood}
                    onChange={(v) => setCol("likelihood", i, { likelihood: v })}
                    cell={{ cellId: id("likelihood"), r: qSpan[0], span: qSpan[1] - qSpan[0], c: C.likelihood }}
                  />,
                  "l",
                )}
                {groupCell(
                  2,
                  i,
                  "c-lvl",
                  <LevelSelect
                    title="Initial severity"
                    levels={m.severity}
                    value={r.severity}
                    onChange={(v) => setCol("severity", i, { severity: v })}
                    cell={{ cellId: id("severity"), r: qSpan[0], span: qSpan[1] - qSpan[0], c: C.severity }}
                  />,
                  "s",
                )}
                {starts[2][i] && (
                  <td className="c-risk grp" rowSpan={qSpan[1] - qSpan[0]}>
                    <RiskBadge cls={riskClass(m, r.likelihood, r.severity)} />
                  </td>
                )}
                <td className="c-sg c-item" onMouseDown={onCellMouseDown}>
                  {itemCell("safeguard", i)}
                </td>
                <td className="c-lvl">
                  <LevelSelect
                    title="Residual likelihood with this safeguard"
                    levels={m.likelihood}
                    value={r.residualLikelihood}
                    onChange={(v) => patchRows(new Set([r.id]), { residualLikelihood: v })}
                    cell={{ cellId: id("residualLikelihood"), r: i, c: C.residualLikelihood }}
                  />
                </td>
                <td className="c-lvl">
                  <LevelSelect
                    title="Residual severity with this safeguard"
                    levels={m.severity}
                    value={r.residualSeverity}
                    onChange={(v) => patchRows(new Set([r.id]), { residualSeverity: v })}
                    cell={{ cellId: id("residualSeverity"), r: i, c: C.residualSeverity }}
                  />
                </td>
                <td className="c-risk"><RiskBadge cls={riskClass(m, r.residualLikelihood, r.residualSeverity)} /></td>
                <td className="c-rec" onMouseDown={onCellMouseDown}>
                  {r.actionId && r.recommendations.trim() && <span className="action-id" title="Action identifier">{r.actionId}</span>}
                  {text("recommendations")}
                </td>
                <td className="c-owner" onMouseDown={onCellMouseDown}>{text("owner")}</td>
                <td className="c-status" onMouseDown={onCellMouseDown}>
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
                  </select>
                </td>
                <td onMouseDown={onCellMouseDown}>{text("comments")}</td>
                <td className="c-tools row-tools">
                  <button className="icon-btn" tabIndex={-1} title={`Move line up${hint(km, "ws-move-up")}`} disabled={i === 0} onClick={() => move(r.id, -1)}>↑</button>
                  <button className="icon-btn" tabIndex={-1} title={`Move line down${hint(km, "ws-move-down")}`} disabled={i === rows.length - 1} onClick={() => move(r.id, 1)}>↓</button>
                  <button className="icon-btn" tabIndex={-1} title={`Another safeguard for this consequence${hint(km, "ws-continue")}`} onClick={() => newLine(3, i)}>+</button>
                  <button className="icon-btn danger" tabIndex={-1} title={`Delete line${hint(km, "ws-delete-row")}`} onClick={() => remove(r.id)}>×</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="empty-note">No lines yet. Pick a hazardous scenario above or add a hazard.</p>}
      <div className="sheet-foot">
        <button className="link-btn" onClick={() => newLine(0, rows.length - 1)}>
          + New hazard <span className="kbd-hint">{hint(km, "ws-add-row").trim()}</span>
        </button>
        <span className="muted sheet-tips">
          One line = one cause, consequence and safeguard · <kbd>{newLineKey}</kbd> another cause / consequence / safeguard in the
          same group · <kbd>{fillKey}</kbd> same as the line above · lines with the same codes are grouped
        </span>
      </div>
    </div>
  );
}

function focusEl(el: HTMLElement, caret: Caret) {
  el.focus({ preventScroll: false });
  if (el instanceof HTMLTextAreaElement) {
    const at = caret === "start" ? 0 : el.value.length;
    el.setSelectionRange(at, at);
  }
}

/** A coded hazard, cause, consequence or safeguard: code, shared-use marker and its text. */
function ItemCell(props: {
  kind: ItemKind;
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
              <span
                className="shared-mark"
                title={`Also used in line(s) ${props.elsewhere.join(", ")}: editing the text changes it everywhere`}
              >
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
