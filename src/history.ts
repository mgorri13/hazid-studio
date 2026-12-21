// Change log: describes what changed between two states of a study, in words a reviewer can read.
import { uid } from "./defaults";
import { rowRefs } from "./risk";
import { ITEM_LABEL, type ChangeEntry, type Row, type Study, type StudyContent } from "./types";

const ROW_FIELDS: [keyof Row, string][] = [
  ["scenario", "Hazardous scenario"],
  ["mode", "Operating mode"],
  ["hazardId", "Hazard"],
  ["causeId", "Cause"],
  ["consequenceId", "Consequence"],
  ["likelihood", "Likelihood"],
  ["severity", "Severity"],
  ["safeguardId", "Safeguard"],
  ["residualLikelihood", "Residual likelihood"],
  ["residualSeverity", "Residual severity"],
  ["recommendations", "Recommendations"],
  ["owner", "Owner"],
  ["status", "Status"],
  ["comments", "Comments"],
];

const INFO_LABELS: Record<string, string> = {
  title: "Title",
  facility: "Facility",
  reference: "Reference",
  revision: "Revision",
  date: "Date",
  facilitator: "Facilitator",
  scribe: "Scribe",
  scope: "Scope",
};

const MAX_TEXT = 400;
const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s);

/** Content of a study as undo and versions see it. */
export function contentOf(s: Study): StudyContent {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { changelog, versions, ...content } = s;
  return content;
}

/** Short description of a line for the log: its hazard and consequence codes and texts. */
function lineSummary(s: StudyContent, r: Row): string {
  const label = (id: string) => {
    const it = s.items.find((i) => i.id === id);
    return it ? `${it.code} ${it.text}`.trim() : "";
  };
  return [label(r.hazardId), label(r.consequenceId), label(r.safeguardId)].filter(Boolean).join(" · ") || r.scenario;
}

function rowValue(s: StudyContent, row: Row, field: keyof Row): string {
  const v = row[field];
  if (v == null || v === "") return "";
  // Links to items show the code: the item's text has its own log entries.
  if (field.endsWith("Id") && field !== "actionId") {
    const it = s.items.find((i) => i.id === v);
    return it ? `${it.code} ${it.text}`.trim() : "";
  }
  if (field === "likelihood" || field === "residualLikelihood") return s.matrix.likelihood[(v as number) - 1]?.code ?? String(v);
  if (field === "severity" || field === "residualSeverity") return s.matrix.severity[(v as number) - 1]?.code ?? String(v);
  return String(v);
}

type Draft = Omit<ChangeEntry, "id" | "time" | "author">;

const entry = (d: Partial<Draft> & Pick<Draft, "action" | "target">): Draft => ({
  nodeId: "",
  rowId: "",
  field: "",
  before: "",
  after: "",
  ...d,
});

/** The changes between two states, most significant first. */
export function describeChanges(prev: StudyContent, next: StudyContent): Draft[] {
  const out: Draft[] = [];
  if (prev === next) return out;

  if (prev.info !== next.info) {
    for (const k of Object.keys(INFO_LABELS) as (keyof typeof prev.info)[]) {
      if (prev.info[k] !== next.info[k]) {
        out.push(entry({ action: "edit", target: `Study · ${INFO_LABELS[k]}`, field: `info.${k}`, before: clip(prev.info[k]), after: clip(next.info[k]) }));
      }
    }
  }

  if (prev.team !== next.team) {
    const before = new Map(prev.team.map((m) => [m.id, m]));
    const after = new Map(next.team.map((m) => [m.id, m]));
    for (const m of next.team) {
      const old = before.get(m.id);
      if (!old) out.push(entry({ action: "add", target: "Team member", field: `team.${m.id}`, after: m.name }));
      else if (old !== m && [old.name, old.role, old.organisation].join("|") !== [m.name, m.role, m.organisation].join("|")) {
        const text = (x: typeof m) => [x.name, x.role, x.organisation].filter(Boolean).join(" · ");
        out.push(entry({ action: "edit", target: `Team · ${m.name || old.name || "member"}`, field: `team.${m.id}`, before: text(old), after: text(m) }));
      }
    }
    for (const m of prev.team) if (!after.has(m.id)) out.push(entry({ action: "delete", target: "Team member", field: `team.${m.id}`, before: m.name }));
  }

  if (prev.nodes !== next.nodes) {
    const before = new Map(prev.nodes.map((n) => [n.id, n]));
    const after = new Map(next.nodes.map((n) => [n.id, n]));
    for (const n of next.nodes) {
      const old = before.get(n.id);
      if (!old) {
        out.push(entry({ action: "add", target: `Node “${n.name}”`, nodeId: n.id, field: `node.${n.id}` }));
        continue;
      }
      if (old === n) continue;
      const label = n.name || old.name || "Unnamed";
      if (old.name !== n.name) out.push(entry({ action: "edit", target: `Node · Name`, nodeId: n.id, field: `node.${n.id}.name`, before: old.name, after: n.name }));
      if (old.description !== n.description)
        out.push(entry({ action: "edit", target: `Node “${label}” · Description`, nodeId: n.id, field: `node.${n.id}.description`, before: clip(old.description), after: clip(n.description) }));
      if (old.drawings !== n.drawings)
        out.push(entry({ action: "edit", target: `Node “${label}” · Drawings`, nodeId: n.id, field: `node.${n.id}.drawings`, before: old.drawings, after: n.drawings }));
      if (old.modes.join("|") !== n.modes.join("|"))
        out.push(entry({ action: "edit", target: `Node “${label}” · Operating modes`, nodeId: n.id, field: `node.${n.id}.modes`, before: old.modes.join(", "), after: n.modes.join(", ") }));
    }
    for (const n of prev.nodes) if (!after.has(n.id)) out.push(entry({ action: "delete", target: `Node “${n.name}”`, nodeId: n.id, field: `node.${n.id}` }));
    const order = (ns: typeof prev.nodes) => ns.filter((n) => before.has(n.id) && after.has(n.id)).map((n) => n.id).join("|");
    if (order(prev.nodes) !== order(next.nodes)) out.push(entry({ action: "move", target: "Node order", field: "nodes.order" }));
  }

  if (prev.rows !== next.rows) {
    const refsBefore = rowRefs(prev);
    const refsAfter = rowRefs(next);
    const before = new Map(prev.rows.map((r) => [r.id, r]));
    const after = new Map(next.rows.map((r) => [r.id, r]));
    for (const r of next.rows) {
      const old = before.get(r.id);
      const ref = refsAfter.get(r.id) ?? "";
      if (!old) {
        out.push(entry({ action: "add", target: `Row ${ref}`, nodeId: r.nodeId, rowId: r.id, field: `row.${r.id}`, after: lineSummary(next, r) }));
        continue;
      }
      if (old === r) continue;
      for (const [f, label] of ROW_FIELDS) {
        if (old[f] === r[f]) continue;
        const a = rowValue(prev, old, f);
        const b = rowValue(next, r, f);
        if (a !== b) out.push(entry({ action: "edit", target: `Row ${ref} · ${label}`, nodeId: r.nodeId, rowId: r.id, field: `row.${r.id}.${f}`, before: clip(a), after: clip(b) }));
      }
    }
    for (const r of prev.rows) {
      if (!after.has(r.id)) {
        out.push(entry({ action: "delete", target: `Row ${refsBefore.get(r.id) ?? ""}`, nodeId: r.nodeId, rowId: r.id, field: `row.${r.id}`, before: lineSummary(prev, r) }));
      }
    }
    const kept = (rs: Row[]) => rs.filter((r) => before.has(r.id) && after.has(r.id)).map((r) => r.id).join("|");
    if (kept(prev.rows) !== kept(next.rows)) out.push(entry({ action: "move", target: "Row order", field: "rows.order" }));
  }

  if (prev.items !== next.items) {
    const before = new Map(prev.items.map((i) => [i.id, i]));
    const after = new Set(next.items.map((i) => i.id));
    for (const it of next.items) {
      const old = before.get(it.id);
      if (old && old.text !== it.text) {
        out.push(entry({ action: "edit", target: `${it.code} · ${ITEM_LABEL[it.kind]}`, field: `item.${it.id}`, before: clip(old.text), after: clip(it.text) }));
      }
    }
    for (const it of prev.items) {
      if (!after.has(it.id)) out.push(entry({ action: "delete", target: `${it.code} · ${ITEM_LABEL[it.kind]}`, field: `item.${it.id}`, before: clip(it.text) }));
    }
  }

  if (prev.attachments !== next.attachments) {
    const before = new Set(prev.attachments.map((a) => a.id));
    const after = new Set(next.attachments.map((a) => a.id));
    for (const a of next.attachments) {
      if (!before.has(a.id)) out.push(entry({ action: "add", target: a.kind === "pid" ? "P&ID" : "Attachment", nodeId: a.nodeId, field: `att.${a.id}`, after: a.name }));
    }
    for (const a of prev.attachments) {
      if (!after.has(a.id)) out.push(entry({ action: "delete", target: a.kind === "pid" ? "P&ID" : "Attachment", nodeId: a.nodeId, field: `att.${a.id}`, before: a.name }));
    }
  }

  if (prev.markups !== next.markups) {
    const nodeName = (id: string) => next.nodes.find((n) => n.id === id)?.name ?? prev.nodes.find((n) => n.id === id)?.name ?? "";
    const before = new Map(prev.markups.map((m) => [m.id, m]));
    const after = new Set(next.markups.map((m) => m.id));
    for (const m of next.markups) {
      const old = before.get(m.id);
      if (!old) out.push(entry({ action: "add", target: `P&ID markup · ${nodeName(m.nodeId)}`, nodeId: m.nodeId, field: `markup.${m.id}`, after: m.note }));
      else if (old.note !== m.note || old.nodeId !== m.nodeId)
        out.push(entry({ action: "edit", target: `P&ID markup · ${nodeName(m.nodeId)}`, nodeId: m.nodeId, field: `markup.${m.id}.note`, before: old.note, after: m.note }));
      else if (old.x !== m.x || old.y !== m.y || old.w !== m.w || old.h !== m.h || old.page !== m.page || old.color !== m.color)
        out.push(entry({ action: "move", target: `P&ID markup · ${nodeName(m.nodeId)}`, nodeId: m.nodeId, field: `markup.${m.id}.box` }));
    }
    for (const m of prev.markups) if (!after.has(m.id)) out.push(entry({ action: "delete", target: `P&ID markup · ${nodeName(m.nodeId)}`, nodeId: m.nodeId, field: `markup.${m.id}`, before: m.note }));
  }

  if (prev.modes !== next.modes && prev.modes.join("|") !== next.modes.join("|")) {
    out.push(entry({ action: "edit", target: "Operating modes", field: "modes", before: prev.modes.join(", "), after: next.modes.join(", ") }));
  }
  // Compared by value: versions hold copies, so equal content can be a different object.
  const differ = (a: unknown, b: unknown) => a !== b && JSON.stringify(a) !== JSON.stringify(b);
  if (differ(prev.categories, next.categories)) out.push(entry({ action: "edit", target: "Study risk database", field: "categories" }));
  if (differ(prev.matrix, next.matrix)) out.push(entry({ action: "edit", target: "Study risk matrix", field: "matrix" }));
  return out;
}

/** Consecutive edits of one field by one author within this time are merged into one entry. */
const COALESCE_MS = 5 * 60 * 1000;

/** Appends changes to a log, merging an edit into the previous entry for the same field. */
export function appendChanges(log: ChangeEntry[], drafts: Draft[], author: string, now = new Date()): ChangeEntry[] {
  if (drafts.length === 0) return log;
  const next = [...log];
  const time = now.toISOString();
  for (const d of drafts) {
    const last = next[next.length - 1];
    const mergeable =
      last &&
      d.action === "edit" &&
      last.action === "edit" &&
      last.field === d.field &&
      last.author === author &&
      now.getTime() - new Date(last.time).getTime() < COALESCE_MS;
    if (mergeable) {
      // A field edited back to where it started is no change at all.
      if (last.before === d.after) next.pop();
      else next[next.length - 1] = { ...last, after: d.after, target: d.target, time };
    } else {
      next.push({ ...d, id: uid(), time, author });
    }
  }
  // Keep files a sensible size: the oldest entries go first.
  return next.length > 20000 ? next.slice(next.length - 20000) : next;
}

/** Gives every row with a recommendation and no action id the next id (A-001, A-002…). */
export function assignActionIds<T extends StudyContent>(s: T): T {
  if (!s.rows.some((r) => !r.actionId && r.recommendations.trim())) return s;
  let n = s.nextAction;
  const rows = s.rows.map((r) => (!r.actionId && r.recommendations.trim() ? { ...r, actionId: `A-${String(n++).padStart(3, "0")}` } : r));
  return { ...s, rows, nextAction: n };
}

/** "16 Dec 2026, 14:08" in the user's locale. */
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** "just now", "5 min ago", "3 h ago", or the date. */
export function relativeTime(iso: string, now = Date.now()): string {
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return formatTime(iso);
}
