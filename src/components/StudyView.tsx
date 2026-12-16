import { useEffect, useState } from "react";
import { uid } from "../defaults";
import type { Study, StudyInfo, TeamMember } from "../types";
import { Field } from "./fields";

export function StudyView({ study, update }: { study: Study; update: (fn: (s: Study) => Study) => void }) {
  const setInfo = (key: keyof StudyInfo) => (v: string) =>
    update((s) => ({ ...s, info: { ...s.info, [key]: v } }));

  const setMember = (id: string, patch: Partial<TeamMember>) =>
    update((s) => ({ ...s, team: s.team.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));

  const i = study.info;
  return (
    <div className="page">
      <h1>Study details</h1>
      <div className="form-grid">
        <Field label="Study title" value={i.title} onChange={setInfo("title")} />
        <Field label="Facility" value={i.facility} onChange={setInfo("facility")} />
        <Field label="Document reference" value={i.reference} onChange={setInfo("reference")} />
        <Field label="Revision" value={i.revision} onChange={setInfo("revision")} />
        <Field label="Date" type="date" value={i.date} onChange={setInfo("date")} />
        <Field label="Facilitator" value={i.facilitator} onChange={setInfo("facilitator")} />
        <Field label="Scribe" value={i.scribe} onChange={setInfo("scribe")} />
      </div>
      <Field label="Scope and objectives" multiline value={i.scope} onChange={setInfo("scope")} />

      <h2>Operating modes</h2>
      <p className="muted section-note">
        Modes in which the facility is assessed. Each node chooses the modes that apply, and each worksheet row can be assigned
        to one.
      </p>
      <ModesEditor study={study} update={update} />

      <h2>Team</h2>
      <table className="simple-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Role / discipline</th>
            <th>Organisation</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {study.team.map((m) => (
            <tr key={m.id}>
              <td><input value={m.name} onChange={(e) => setMember(m.id, { name: e.target.value })} /></td>
              <td><input value={m.role} onChange={(e) => setMember(m.id, { role: e.target.value })} /></td>
              <td><input value={m.organisation} onChange={(e) => setMember(m.id, { organisation: e.target.value })} /></td>
              <td className="row-tools">
                <button
                  className="icon-btn"
                  title="Remove"
                  onClick={() => update((s) => ({ ...s, team: s.team.filter((x) => x.id !== m.id) }))}
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button
        className="link-btn"
        onClick={() =>
          update((s) => ({ ...s, team: [...s.team, { id: uid(), name: "", role: "", organisation: "" }] }))
        }
      >
        + Add team member
      </button>
    </div>
  );
}

function ModesEditor({ study, update }: { study: Study; update: (fn: (s: Study) => Study) => void }) {
  const [draft, setDraft] = useState("");
  const used = (md: string) => study.rows.filter((r) => r.mode === md).length;

  const rename = (old: string, name: string) =>
    update((s) => ({
      ...s,
      modes: s.modes.map((m) => (m === old ? name : m)),
      nodes: s.nodes.map((n) => ({ ...n, modes: n.modes.map((m) => (m === old ? name : m)) })),
      rows: s.rows.map((r) => (r.mode === old ? { ...r, mode: name } : r)),
    }));

  const remove = (md: string) =>
    update((s) => ({
      ...s,
      modes: s.modes.filter((m) => m !== md),
      nodes: s.nodes.map((n) => ({ ...n, modes: n.modes.filter((m) => m !== md) })),
    }));

  const move = (i: number, dir: -1 | 1) =>
    update((s) => {
      const j = i + dir;
      if (j < 0 || j >= s.modes.length) return s;
      const modes = [...s.modes];
      [modes[i], modes[j]] = [modes[j], modes[i]];
      return { ...s, modes };
    });

  const add = () => {
    const name = draft.trim();
    if (!name || study.modes.includes(name)) return;
    update((s) => ({ ...s, modes: [...s.modes, name] }));
    setDraft("");
  };

  return (
    <table className="simple-table modes-table">
      <tbody>
        {study.modes.map((md, i) => (
          <tr key={i}>
            <td>
              <RenameInput value={md} onCommit={(v) => v && v !== md && !study.modes.includes(v) && rename(md, v)} />
            </td>
            <td className="muted modes-used">{used(md) ? `${used(md)} row(s)` : ""}</td>
            <td className="row-tools">
              <button className="icon-btn" title="Move up" onClick={() => move(i, -1)}>↑</button>
              <button className="icon-btn" title="Move down" onClick={() => move(i, 1)}>↓</button>
              <button
                className="icon-btn danger"
                title={used(md) ? "Rows keep this mode; it is listed in their worksheet until changed" : "Remove"}
                onClick={() => remove(md)}
              >
                ×
              </button>
            </td>
          </tr>
        ))}
        <tr>
          <td>
            <input placeholder="Add a mode, e.g. Refuelling outage" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          </td>
          <td />
          <td className="row-tools">
            <button className="icon-btn" title="Add" onClick={add}>+</button>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/** Text input that applies its value when it loses focus or Enter is pressed (renames touch many rows). */
function RenameInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onCommit(v.trim())}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}
