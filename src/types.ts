// Mirrors src-tauri/src/model.rs. Keep both in sync.

export interface Study {
  info: StudyInfo;
  team: TeamMember[];
  nodes: Node[];
  rows: Row[];
  /** The study's own copy of the risk database. */
  categories: RiskCategory[];
  matrix: RiskMatrix;
  /** Metadata only; the files themselves are held by the backend while the study is open. */
  attachments: Attachment[];
  /** Operating modes assessed in this study (normal operation, maintenance…). */
  modes: string[];
  /** Boxes drawn on P&IDs, each linking an area of a drawing to a node. */
  markups: Markup[];
  /** Next number for automatic action ids (A-001…). Numbers are never reused. */
  nextAction: number;
  /** Every modification, oldest first. */
  changelog: ChangeEntry[];
  /** Named snapshots of the study. */
  versions: Version[];
}

/** Study content that undo, redo and versions act on (everything but the log and the versions). */
export type StudyContent = Omit<Study, "changelog" | "versions">;

/** A rectangle on a page of a P&ID, in fractions (0–1) of the page size. */
export interface Markup {
  id: string;
  attachmentId: string;
  /** 1-based page for PDFs; 1 for images. */
  page: number;
  nodeId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  note: string;
  color: string;
}

export interface ChangeEntry {
  id: string;
  /** ISO 8601 date-time. */
  time: string;
  author: string;
  action: "add" | "edit" | "delete" | "move" | "restore" | string;
  /** What was changed, e.g. "Row 2.3 · Hazard". */
  target: string;
  nodeId: string;
  rowId: string;
  field: string;
  before: string;
  after: string;
}

export interface Version {
  id: string;
  name: string;
  note: string;
  /** ISO 8601 date-time. */
  created: string;
  author: string;
  snapshot: StudyContent;
}

export interface Attachment {
  id: string;
  nodeId: string;
  name: string;
  mime: string;
  size: number;
  /** ISO 8601 date-time. */
  added: string;
  /** "" for a node document, "pid" for a P&ID shown in the drawing viewer. */
  kind: string;
}

export interface StudyInfo {
  title: string;
  facility: string;
  reference: string;
  revision: string;
  date: string;
  facilitator: string;
  scribe: string;
  scope: string;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  organisation: string;
}

export interface Node {
  id: string;
  name: string;
  description: string;
  drawings: string;
  /** Operating modes assessed for this node. */
  modes: string[];
}

export type Status = "Open" | "In progress" | "Closed";
export const STATUSES: Status[] = ["Open", "In progress", "Closed"];

export interface Row {
  id: string;
  nodeId: string;
  /** Name of a hazardous scenario from the risk database. */
  scenario: string;
  hazard: string;
  cause: string;
  consequence: string;
  /** One entry per safeguard. */
  safeguards: string[];
  likelihood: number | null;
  severity: number | null;
  recommendations: string;
  residualLikelihood: number | null;
  residualSeverity: number | null;
  owner: string;
  status: Status | string;
  comments: string;
  /** Operating mode; empty when the row applies to every mode. */
  mode: string;
  /** Automatic action id such as "A-004", given when a recommendation is first written. */
  actionId: string;
}

/** Text fields of a row, in worksheet order. */
export type RowTextField = "hazard" | "cause" | "consequence" | "recommendations" | "owner" | "comments";

export interface RiskCategory {
  id: string;
  name: string;
  scenarios: HazardousScenario[];
}

export interface HazardousScenario {
  id: string;
  name: string;
  description: string;
}

export interface RiskMatrix {
  /** Lowest first: index 0 is level 1. */
  likelihood: Level[];
  /** Lowest first: index 0 is level 1. */
  severity: Level[];
  /** cells[l - 1][s - 1] is a risk class code. */
  cells: string[][];
  classes: RiskClass[];
}

export interface Level {
  code: string;
  label: string;
  description: string;
}

export interface RiskClass {
  code: string;
  label: string;
  color: string;
}
