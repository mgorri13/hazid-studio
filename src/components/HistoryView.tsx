// Change log and named versions of the study.
import { useMemo, useState } from "react";
import { confirmDialog as ask } from "../api";
import { uid } from "../defaults";
import { contentOf, describeChanges, formatTime } from "../history";
import type { ChangeEntry, Study, Version } from "../types";

interface Props {
  study: Study;
  update: (fn: (s: Study) => Study) => void;
  updateMeta: (fn: (s: Study) => Study) => void;
  author: string;
  onAuthor: (name: string) => void;
  onOpenChange: (c: ChangeEntry) => void;
  notify: (text: string) => void;
}

const ACTIONS = ["all", "add", "edit", "delete", "move", "undo", "redo", "restore", "version"];

export function HistoryView(props: Props) {
  const [tab, setTab] = useState<"changes" | "versions">("changes");
  return (
    <div className="page wide history">
      <div className="page-head">
        <h1>History</h1>
        <div className="head-tools">
          <label className="author-field" title="Name recorded with your changes">
            <span className="muted">Your name</span>
            <input value={props.author} placeholder="Name for the change log" onChange={(e) => props.onAuthor(e.target.value)} />
          </label>
          <div className="segmented">
            <button className={tab === "changes" ? "active" : ""} onClick={() => setTab("changes")}>
              Changes <span className="count">{props.study.changelog.length}</span>
            </button>
            <button className={tab === "versions" ? "active" : ""} onClick={() => setTab("versions")}>
              Versions <span className="count">{props.study.versions.length}</span>
            </button>
          </div>
        </div>
      </div>
      {tab === "changes" ? <Changes {...props} /> : <Versions {...props} />}
    </div>
  );
}

function Changes({ study, onOpenChange }: Props) {
  const [query, setQuery] = useState("");
  const [action, setAction] = useState("all");
  const [limit, setLimit] = useState(300);
  const q = query.trim().toLowerCase();
  const list = useMemo(
    () =>
      study.changelog
        .filter((c) => action === "all" || c.action === action)
        .filter((c) => !q || `${c.target} ${c.before} ${c.after} ${c.author}`.toLowerCase().includes(q))
        .reverse(),
    [study.changelog, action, q],
  );

  // Group by day, newest first.
  const groups: { day: string; items: ChangeEntry[] }[] = [];
  for (const c of list.slice(0, limit)) {
    const day = new Date(c.time).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    if (groups[groups.length - 1]?.day !== day) groups.push({ day, items: [] });
    groups[groups.length - 1].items.push(c);
  }

  return (
    <>
      <div className="history-filters">
        <input className="search" placeholder="Search changes…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={action} onChange={(e) => setAction(e.target.value)}>
          {ACTIONS.map((a) => (
            <option key={a} value={a}>
              {a === "all" ? "All actions" : a[0].toUpperCase() + a.slice(1)}
            </option>
          ))}
        </select>
        <span className="muted">{list.length} change(s) · edits to one field within a few minutes are merged</span>
      </div>
      {list.length === 0 && <p className="empty-note">No changes recorded{q || action !== "all" ? " for this filter" : " yet"}.</p>}
      {groups.map((g) => (
        <section key={g.day} className="chg-day">
          <div className="chg-day-head">{g.day}</div>
          {g.items.map((c) => {
            const linked = !!(c.rowId && study.rows.some((r) => r.id === c.rowId)) || !!(c.nodeId && study.nodes.some((n) => n.id === c.nodeId));
            return (
              <div key={c.id} className={`chg ${linked ? "clickable" : ""}`} onClick={linked ? () => onOpenChange(c) : undefined}>
                <span className="chg-time">{new Date(c.time).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
                <span className={`chg-action ${c.action}`}>{c.action}</span>
                <span className="chg-body">
                  <span className="chg-target">{c.target}</span>
                  {(c.before || c.after) && (
                    <span className="chg-diff">
                      {c.before && <del>{c.before}</del>}
                      {c.before && c.after && <span className="muted"> → </span>}
                      {c.after && <ins>{c.after}</ins>}
                    </span>
                  )}
                </span>
                <span className="chg-author muted">{c.author}</span>
              </div>
            );
          })}
        </section>
      ))}
      {list.length > limit && (
        <button className="link-btn" onClick={() => setLimit((l) => l + 500)}>
          Show older changes ({list.length - limit} more)
        </button>
      )}
    </>
  );
}

function Versions({ study, update, updateMeta, author, notify }: Props) {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [comparing, setComparing] = useState<string | null>(null);

  const snapshot = (label: string, text = ""): Version => ({
    id: uid(),
    name: label,
    note: text,
    created: new Date().toISOString(),
    author,
    snapshot: structuredClone(contentOf(study)),
  });

  const logEntry = (target: string, after = "", action = "version"): ChangeEntry => ({
    id: uid(),
    time: new Date().toISOString(),
    author,
    action,
    target,
    nodeId: "",
    rowId: "",
    field: "",
    before: "",
    after,
  });

  const create = () => {
    const label = name.trim() || `Version ${study.versions.length + 1}`;
    const v = snapshot(label, note.trim());
    updateMeta((s) => ({ ...s, versions: [...s.versions, v], changelog: [...s.changelog, logEntry(`Saved version “${label}”`, note.trim())] }));
    setName("");
    setNote("");
    notify(`Saved version “${label}”`);
  };

  const restore = async (v: Version) => {
    const ok = await ask(
      `Restore the study to “${v.name}” (${formatTime(v.created)})?\n\nThe current state is saved as a version first, and you can undo the restore. Attached files and P&IDs stay as they are now.`,
      { title: "Restore version", kind: "warning", okLabel: "Restore", cancelLabel: "Cancel" },
    );
    if (!ok) return;
    const backup = snapshot(`Before restoring “${v.name}”`);
    updateMeta((s) => ({ ...s, versions: [...s.versions, backup] }));
    update((s) => {
      const snap = structuredClone(v.snapshot);
      const files = new Set(s.attachments.map((a) => a.id));
      return {
        ...s,
        ...snap,
        // Files are not part of versions: keep today's, and boxes only on drawings that still exist.
        attachments: s.attachments,
        markups: (snap.markups ?? []).filter((m) => files.has(m.attachmentId)),
        nextAction: Math.max(s.nextAction, snap.nextAction ?? 1),
      };
    });
    updateMeta((s) => ({ ...s, changelog: [...s.changelog, logEntry(`Restored version “${v.name}”`, "", "restore")] }));
    notify(`Restored “${v.name}”`);
  };

  const remove = async (v: Version) => {
    const ok = await ask(`Delete the version “${v.name}”? This cannot be undone.`, {
      title: "Delete version",
      kind: "warning",
      okLabel: "Delete",
      cancelLabel: "Cancel",
    });
    if (ok) updateMeta((s) => ({ ...s, versions: s.versions.filter((x) => x.id !== v.id), changelog: [...s.changelog, logEntry(`Deleted version “${v.name}”`)] }));
  };

  return (
    <>
      <div className="version-form card">
        <input placeholder={`Version ${study.versions.length + 1} — e.g. “After session 2”`} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
        <input placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
        <button className="btn primary" onClick={create}>Save version</button>
      </div>
      <p className="muted">A version is a named snapshot of the worksheets, nodes, criteria and markups, kept inside the .hazid file.</p>
      {study.versions.length === 0 && <p className="empty-note">No versions yet.</p>}
      {[...study.versions].reverse().map((v) => {
        const diff = comparing === v.id ? describeChanges(v.snapshot, contentOf(study)) : null;
        return (
          <div key={v.id} className="version card">
            <div className="version-head">
              <div>
                <div className="version-name">{v.name}</div>
                <div className="muted">
                  {formatTime(v.created)}
                  {v.author && ` · ${v.author}`} · {v.snapshot.nodes?.length ?? 0} nodes, {v.snapshot.rows?.length ?? 0} scenarios
                </div>
                {v.note && <div className="version-note">{v.note}</div>}
              </div>
              <div className="head-tools">
                <button className="btn" onClick={() => setComparing(comparing === v.id ? null : v.id)}>
                  {comparing === v.id ? "Hide changes" : "Changes since"}
                </button>
                <button className="btn" onClick={() => restore(v)}>Restore</button>
                <button className="icon-btn danger" title="Delete version" onClick={() => remove(v)}>×</button>
              </div>
            </div>
            {diff && (
              <div className="version-diff">
                {diff.length === 0 && <p className="muted">No differences with the current study.</p>}
                {diff.slice(0, 200).map((d, i) => (
                  <div key={i} className="chg">
                    <span className={`chg-action ${d.action}`}>{d.action}</span>
                    <span className="chg-body">
                      <span className="chg-target">{d.target}</span>
                      {(d.before || d.after) && (
                        <span className="chg-diff">
                          {d.before && <del>{d.before}</del>}
                          {d.before && d.after && <span className="muted"> → </span>}
                          {d.after && <ins>{d.after}</ins>}
                        </span>
                      )}
                    </span>
                  </div>
                ))}
                {diff.length > 200 && <p className="muted">…and {diff.length - 200} more.</p>}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
