// The HAZID worksheet of a node: a spreadsheet-like table with keyboard navigation (Tab, Enter,
// arrows), multi-safeguard cells, "continue hazard" rows, fill-down and autocomplete.
import { useLayoutEffect, useMemo, useRef } from "react";
import { dispatch, useCommands, useKeyMap } from "../bus";
import { newRow, uid } from "../defaults";
import { formatBinding, hint, match } from "../keymap";
import { riskClass, rowRefs } from "../risk";
import { buildIndex, normKey } from "../suggest";
import { STATUSES, type Node, type Row, type Study } from "../types";
import { LevelSelect, RiskBadge } from "./fields";
import { GridText } from "./GridText";

const COLS = [
  "scenario",
  "mode",
  "hazard",
  "cause",
  "consequence",
  "safeguards",
  "likelihood",
  "severity",
  "recommendations",
  "residualLikelihood",
  "residualSeverity",
  "owner",
  "status",
  "comments",
] as const;
type Col = (typeof COLS)[number];
const C = Object.fromEntries(COLS.map((k, i) => [k, i])) as Record<Col, number>;
const LAST = COLS.length - 1;

// Highlights the header of the column holding the focus.
const COLUMN_FOCUS_CSS = COLS.map(
  (_, c) => `.sheet:has([data-c="${c}"]:focus) th[data-c="${c}"]{color:var(--text);box-shadow:inset 0 -2px 0 var(--focus)}`,
).join("\n");

interface Props {
  study: Study;
  node: Node;
  rows: Row[];
  update: (fn: (s: Study) => Study) => void;
  /** Mode given to new rows (the worksheet's mode filter). */
  mode: string;
  highlightId?: string;
  notify: (text: string) => void;
  onOpenRow: (row: Row) => void;
}

type Caret = "start" | "end";

export function Worksheet({ study, node, rows, update, mode, highlightId, notify, onOpenRow }: Props) {
  const km = useKeyMap();
  const table = useRef<HTMLTableElement>(null);
  const pending = useRef<{ cellId: string; caret: Caret } | null>(null);
  const refs = useMemo(() => rowRefs(study), [study.nodes, study.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const index = useMemo(() => buildIndex(study), [study.nodes, study.rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = study.matrix;
  const allScenarios = study.categories.flatMap((c) => c.scenarios);

  // Hazards also assessed in other nodes, to point at them from this worksheet.
  const elsewhere = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const r of study.rows) {
      if (r.nodeId === node.id || !r.hazard.trim()) continue;
      const k = normKey(r.hazard);
      map.set(k, [...(map.get(k) ?? []), r]);
    }
    return map;
  }, [study.rows, node.id]);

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

  // ---- Edits ----

  const setRow = (id: string, patch: Partial<Row>) =>
    update((s) => ({ ...s, rows: s.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));

  /** Inserts `row` after `afterId`, or after the node's last row. */
  const insert = (row: Row, afterId?: string) =>
    update((s) => {
      let at = afterId ? s.rows.findIndex((r) => r.id === afterId) + 1 : 0;
      if (!afterId || at === 0) {
        const last = s.rows.map((r) => r.nodeId).lastIndexOf(node.id);
        at = last === -1 ? s.rows.length : last + 1;
      }
      return { ...s, rows: [...s.rows.slice(0, at), row, ...s.rows.slice(at)] };
    });

  const addRow = (afterId?: string, focusCol: Col = "hazard") => {
    const after = afterId ? study.rows.find((r) => r.id === afterId) : undefined;
    const row = newRow(node.id, "", mode || after?.mode || "");
    insert(row, afterId);
    focusLater(`${row.id}:${focusCol}`);
  };

  /** New row below with the same scenario, hazard, cause and consequence, ready for another safeguard set. */
  const continueRow = (fromId?: string) => {
    const from = study.rows.find((r) => r.id === fromId) ?? rows[rows.length - 1];
    if (!from) return addRow();
    const row: Row = { ...newRow(node.id, from.scenario, from.mode), hazard: from.hazard, cause: from.cause, consequence: from.consequence };
    insert(row, from.id);
    focusLater(`${row.id}:safeguards:0`);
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
    if (neighbour && col) focusLater(`${neighbour.id}:${col.startsWith("safeguards") ? "safeguards:0" : col}`);
    const undoKey = km.undo?.[0];
    notify(`Row ${refs.get(id) ?? ""} deleted${undoKey ? ` — ${formatBinding(undoKey)} to undo` : ""}`);
  };

  /** Swaps a row with the visible row above or below. */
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

  /** Copies the cell above (in this worksheet) into a row. */
  const fillDown = (id: string, col: Col) => {
    const i = rows.findIndex((r) => r.id === id);
    const above = rows[i - 1];
    if (!above) return notify("No row above to copy from");
    const value = above[col];
    setRow(id, { [col]: Array.isArray(value) ? [...value] : value } as Partial<Row>);
  };

  /** Uses a hazard from another row and copies its description into the empty cells of this one. */
  const fillRowFrom = (targetId: string, sourceId: string, hazard: string) => {
    const src = study.rows.find((r) => r.id === sourceId);
    if (!src) return;
    update((s) => ({
      ...s,
      rows: s.rows.map((r) => {
        if (r.id !== targetId) return r;
        const hasSafeguards = r.safeguards.some((x) => x.trim());
        return {
          ...r,
          hazard,
          scenario: r.scenario || src.scenario,
          cause: r.cause || src.cause,
          consequence: r.consequence || src.consequence,
          safeguards: hasSafeguards ? r.safeguards : [...src.safeguards],
          likelihood: r.likelihood ?? src.likelihood,
          severity: r.severity ?? src.severity,
        };
      }),
    }));
    notify(`Filled from row ${refs.get(sourceId)}`);
  };

  // ---- Keyboard ----

  const cellAt = (r: number, c: number, item: "first" | "last" | number = "first") => {
    const els = table.current?.querySelectorAll<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`);
    if (!els || els.length === 0) return null;
    if (item === "first") return els[0];
    if (item === "last") return els[els.length - 1];
    return els[Math.min(item, els.length - 1)];
  };

  const go = (from: HTMLElement, how: "next" | "prev" | "down" | "up"): boolean => {
    const r = Number(from.dataset.r);
    const c = Number(from.dataset.c);
    const i = from.dataset.i != null ? Number(from.dataset.i) : undefined;
    const items = table.current?.querySelectorAll(`[data-r="${r}"][data-c="${c}"]`).length ?? 1;
    let target: HTMLElement | null = null;
    if (how === "next") target = c < LAST ? cellAt(r, c + 1) : cellAt(r + 1, 0);
    if (how === "prev") target = c > 0 ? cellAt(r, c - 1, "last") : cellAt(r - 1, LAST, "last");
    if (how === "down") target = i != null && i < items - 1 ? cellAt(r, c, i + 1) : cellAt(r + 1, c, "first");
    if (how === "up") target = i != null && i > 0 ? cellAt(r, c, i - 1) : cellAt(r - 1, c, "last");
    if (!target) {
      // Tab past the last cell starts a new row, as in a word-processor table.
      if (how === "next" && r === rows.length - 1) {
        addRow(rows[r].id, "scenario");
        return true;
      }
      return false;
    }
    focusEl(target, how === "prev" ? "end" : "end");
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
    if (cmd && cmd !== "ws-newline" && cmd !== "ws-cancel") {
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
    const rowId = inSheet ? el.closest<HTMLElement>("[data-rowid]")?.dataset.rowid : undefined;
    const col = inSheet ? (el.dataset.cellid ?? "").split(":").slice(1).join(":") : "";
    const colKey = COLS[Number(el?.dataset.c)] as Col | undefined;
    switch (id) {
      case "ws-add-row":
        addRow(rowId);
        return true;
      case "ws-continue":
        continueRow(rowId);
        return true;
    }
    if (!rowId || !colKey) return id === "ws-fill-down" || id === "ws-delete-row" ? (notify("Select a cell in the worksheet first"), true) : false;
    switch (id) {
      case "ws-fill-down":
        fillDown(rowId, colKey);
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
    if (e.target !== e.currentTarget) return;
    const editors = e.currentTarget.querySelectorAll<HTMLElement>("[data-c]");
    const el = editors[editors.length - 1];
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

  const fillHint = formatBinding(km["ws-fill-down"]?.[0] ?? "Mod+D");
  const sameAsAbove = (r: Row, prev: Row | undefined, col: Col) =>
    !!prev && prev.hazard.trim() !== "" && prev.hazard === r.hazard && prev.scenario === r.scenario && prev[col] === r[col];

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
            <th className="c-sg" data-c={C.safeguards}>Existing safeguards</th>
            <th className="c-lvl" title="Likelihood" data-c={C.likelihood}>L</th>
            <th className="c-lvl" title="Severity" data-c={C.severity}>S</th>
            <th className="c-risk">Risk</th>
            <th data-c={C.recommendations}>Recommendations</th>
            <th className="c-lvl" title="Residual likelihood" data-c={C.residualLikelihood}>Res. L</th>
            <th className="c-lvl" title="Residual severity" data-c={C.residualSeverity}>Res. S</th>
            <th className="c-risk">Res. risk</th>
            <th className="c-owner" data-c={C.owner}>Owner</th>
            <th className="c-status" data-c={C.status}>Status</th>
            <th data-c={C.comments}>Comments</th>
            <th className="c-tools" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => {
            const prev = rows[ri - 1];
            const continued = sameAsAbove(r, prev, "hazard");
            const id = (col: string) => `${r.id}:${col}`;
            const text = (col: "hazard" | "cause" | "consequence" | "recommendations" | "owner" | "comments") => (
              <GridText
                cellId={id(col)}
                r={ri}
                c={C[col]}
                rowId={r.id}
                value={r[col]}
                onChange={(v) => setRow(r.id, { [col]: v })}
                entries={index[col]}
                placeholder={
                  prev && prev[col].trim() && !r[col] && (col === "hazard" || col === "cause" || col === "consequence")
                    ? `${fillHint} copies: ${prev[col].slice(0, 80)}`
                    : undefined
                }
                onFillRow={col === "hazard" ? (src, t) => fillRowFrom(r.id, src, t) : undefined}
              />
            );
            const others = r.hazard.trim() ? elsewhere.get(normKey(r.hazard)) : undefined;
            return (
              <tr
                key={r.id}
                id={`row-${r.id}`}
                data-rowid={r.id}
                className={`${r.id === highlightId ? "highlight" : ""} ${continued ? "continued" : ""}`}
              >
                <td className="c-ref ref" title={continued ? "Continues the hazard of the row above" : undefined}>
                  {refs.get(r.id)}
                  {continued && <span className="cont-mark">↳</span>}
                </td>
                <td className={`c-gw ${sameAsAbove(r, prev, "scenario") ? "same" : ""}`} onMouseDown={onCellMouseDown}>
                  <select
                    value={r.scenario}
                    data-cellid={id("scenario")}
                    data-r={ri}
                    data-c={C.scenario}
                    onChange={(e) => setRow(r.id, { scenario: e.target.value })}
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
                  </select>
                </td>
                <td className="c-mode" onMouseDown={onCellMouseDown}>
                  <select
                    value={r.mode}
                    data-cellid={id("mode")}
                    data-r={ri}
                    data-c={C.mode}
                    title={r.mode || "Applies to every operating mode"}
                    onChange={(e) => setRow(r.id, { mode: e.target.value })}
                  >
                    <option value="">All modes</option>
                    {study.modes.map((md) => (
                      <option key={md} value={md}>
                        {md}
                      </option>
                    ))}
                    {r.mode && !study.modes.includes(r.mode) && <option value={r.mode}>{r.mode}</option>}
                  </select>
                </td>
                <td className={sameAsAbove(r, prev, "hazard") ? "same" : ""} onMouseDown={onCellMouseDown}>
                  {text("hazard")}
                  {others && (
                    <button
                      className="also-in"
                      title={`The same hazard is assessed in ${others.map((o) => refs.get(o.id)).join(", ")}. Click to open the first.`}
                      onClick={() => onOpenRow(others[0])}
                    >
                      Also in {others.slice(0, 3).map((o) => refs.get(o.id)).join(", ")}
                      {others.length > 3 && ` +${others.length - 3}`}
                    </button>
                  )}
                </td>
                <td className={sameAsAbove(r, prev, "cause") ? "same" : ""} onMouseDown={onCellMouseDown}>{text("cause")}</td>
                <td className={sameAsAbove(r, prev, "consequence") ? "same" : ""} onMouseDown={onCellMouseDown}>{text("consequence")}</td>
                <td className="c-sg" onMouseDown={onCellMouseDown}>
                  <Safeguards
                    row={r}
                    ri={ri}
                    entries={index.safeguards}
                    onChange={(items) => setRow(r.id, { safeguards: items })}
                    focusLater={focusLater}
                    newlineKey={formatBinding(km["ws-newline"]?.[0] ?? "Alt+Enter")}
                  />
                </td>
                <td className="c-lvl">
                  <LevelSelect
                    title="Likelihood"
                    levels={m.likelihood}
                    value={r.likelihood}
                    onChange={(v) => setRow(r.id, { likelihood: v })}
                    cell={{ cellId: id("likelihood"), r: ri, c: C.likelihood }}
                  />
                </td>
                <td className="c-lvl">
                  <LevelSelect
                    title="Severity"
                    levels={m.severity}
                    value={r.severity}
                    onChange={(v) => setRow(r.id, { severity: v })}
                    cell={{ cellId: id("severity"), r: ri, c: C.severity }}
                  />
                </td>
                <td className="c-risk"><RiskBadge cls={riskClass(m, r.likelihood, r.severity)} /></td>
                <td className="c-rec" onMouseDown={onCellMouseDown}>
                  {r.actionId && r.recommendations.trim() && <span className="action-id" title="Action identifier">{r.actionId}</span>}
                  {text("recommendations")}
                </td>
                <td className="c-lvl">
                  <LevelSelect
                    title="Residual likelihood"
                    levels={m.likelihood}
                    value={r.residualLikelihood}
                    onChange={(v) => setRow(r.id, { residualLikelihood: v })}
                    cell={{ cellId: id("residualLikelihood"), r: ri, c: C.residualLikelihood }}
                  />
                </td>
                <td className="c-lvl">
                  <LevelSelect
                    title="Residual severity"
                    levels={m.severity}
                    value={r.residualSeverity}
                    onChange={(v) => setRow(r.id, { residualSeverity: v })}
                    cell={{ cellId: id("residualSeverity"), r: ri, c: C.residualSeverity }}
                  />
                </td>
                <td className="c-risk"><RiskBadge cls={riskClass(m, r.residualLikelihood, r.residualSeverity)} /></td>
                <td className="c-owner" onMouseDown={onCellMouseDown}>{text("owner")}</td>
                <td className="c-status" onMouseDown={onCellMouseDown}>
                  <select
                    value={r.status}
                    data-cellid={id("status")}
                    data-r={ri}
                    data-c={C.status}
                    onChange={(e) => setRow(r.id, { status: e.target.value })}
                  >
                    {STATUSES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                    {!STATUSES.includes(r.status as never) && <option>{r.status}</option>}
                  </select>
                </td>
                <td onMouseDown={onCellMouseDown}>{text("comments")}</td>
                <td className="c-tools row-tools">
                  <button className="icon-btn" tabIndex={-1} title={`Move up${hint(km, "ws-move-up")}`} disabled={ri === 0} onClick={() => move(r.id, -1)}>↑</button>
                  <button className="icon-btn" tabIndex={-1} title={`Move down${hint(km, "ws-move-down")}`} disabled={ri === rows.length - 1} onClick={() => move(r.id, 1)}>↓</button>
                  <button className="icon-btn" tabIndex={-1} title={`Continue this hazard in a new row${hint(km, "ws-continue")}`} onClick={() => continueRow(r.id)}>⤵</button>
                  <button className="icon-btn" tabIndex={-1} title={`Insert blank row below${hint(km, "ws-add-row")}`} onClick={() => addRow(r.id)}>+</button>
                  <button className="icon-btn danger" tabIndex={-1} title={`Delete row${hint(km, "ws-delete-row")}`} onClick={() => remove(r.id)}>×</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="empty-note">No scenarios yet. Pick a hazardous scenario above or add a blank row.</p>}
      <div className="sheet-foot">
        <button className="link-btn" onClick={() => addRow(rows[rows.length - 1]?.id)}>
          + Add row <span className="kbd-hint">{hint(km, "ws-add-row").trim()}</span>
        </button>
        {rows.length > 0 && (
          <button className="link-btn" onClick={() => continueRow(rows[rows.length - 1].id)}>
            ⤵ Continue last hazard <span className="kbd-hint">{hint(km, "ws-continue").trim()}</span>
          </button>
        )}
        <span className="muted sheet-tips">
          <kbd>{formatBinding("Tab")}</kbd> / <kbd>{formatBinding("Enter")}</kbd> move · <kbd>{formatBinding(km["ws-newline"]?.[0] ?? "Alt+Enter")}</kbd> new line or safeguard · <kbd>{fillHint}</kbd> copy from row above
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

/** One editable line per safeguard; Alt+Enter adds the next one. */
function Safeguards(props: {
  row: Row;
  ri: number;
  entries: ReturnType<typeof buildIndex>["safeguards"];
  onChange: (items: string[]) => void;
  focusLater: (cellId: string, caret?: Caret) => void;
  newlineKey: string;
}) {
  const km = useKeyMap();
  const { row } = props;
  const items = row.safeguards.length ? row.safeguards : [""];
  const cellId = (i: number) => `${row.id}:safeguards:${i}`;
  const many = items.filter((s) => s.trim()).length > 1;

  const set = (i: number, v: string) => props.onChange(items.map((x, j) => (j === i ? v : x)));
  const insertAfter = (i: number) => {
    props.onChange([...items.slice(0, i + 1), "", ...items.slice(i + 1)]);
    props.focusLater(cellId(i + 1));
  };

  return (
    <div
      className="sg-list"
      onBlur={(e) => {
        // Leaving the cell drops empty safeguards.
        if (e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) return;
        const kept = items.filter((s) => s.trim());
        if (kept.length !== row.safeguards.length) props.onChange(kept);
      }}
    >
      {items.map((v, i) => (
        <div key={i} className="sg-item">
          {many && <span className="sg-num">{i + 1}</span>}
          <GridText
            cellId={cellId(i)}
            r={props.ri}
            c={C.safeguards}
            i={i}
            rowId={row.id}
            value={v}
            entries={props.entries}
            placeholder={i === items.length - 1 ? `${props.newlineKey} adds another safeguard` : undefined}
            onChange={(x) => set(i, x)}
            onKey={(e) => {
              const cmd = match(km, e, "worksheet");
              if (cmd === "ws-newline") {
                e.preventDefault();
                e.stopPropagation();
                insertAfter(i);
                return true;
              }
              if (e.key === "Backspace" && v === "" && items.length > 1) {
                e.preventDefault();
                e.stopPropagation();
                props.onChange(items.filter((_, j) => j !== i));
                props.focusLater(cellId(Math.max(0, i - 1)));
                return true;
              }
              return false;
            }}
          />
        </div>
      ))}
      <button className="sg-add" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => insertAfter(items.length - 1)}>
        + safeguard
      </button>
    </div>
  );
}
