import type {
  AutoTrip,
  AuditEntry,
  FeeSchedule,
  Game,
  LoanEntry,
  LossDecisionPatch,
  LossEvidence,
  LossReport,
  Paytable,
  PayrollMember,
  Reimbursement,
  RoomColor,
  Round,
  Session,
  Sidebet,
} from "@/lib/validation/schemas";

export class ConflictError extends Error {
  constructor(
    public readonly tab: string,
    public readonly id: string,
    public readonly serverRow: unknown,
  ) {
    super(`Conflict updating ${tab}/${id}: row changed since it was read`);
    this.name = "ConflictError";
  }
}

export class NotFoundError extends Error {
  constructor(
    public readonly tab: string,
    public readonly id: string,
  ) {
    super(`${tab}/${id} not found`);
    this.name = "NotFoundError";
  }
}

/** Two different rows in the sheet carry the same id (a row copied by hand), so an edit can't tell which it means. */
export class DuplicateRowError extends Error {
  constructor(
    public readonly tab: string,
    public readonly id: string,
  ) {
    super(`Two different rows in the ${tab} sheet have the same id (${id}). Give one of them a new id in the sheet, then try again.`);
    this.name = "DuplicateRowError";
  }
}

/**
 * Every tab shares this shape. `update` takes the version the client last read (`expectedVersion`,
 * the row's `_row_version`) and throws ConflictError if the stored row has moved on — this is the
 * read-modify-write guard required by CLAUDE.md's offline-behavior section, implemented once here so
 * both the mock and Sheets backends honor it identically.
 */
export interface CrudRepository<T, TCreate, TPatch> {
  list(): Promise<T[]>;
  /**
   * Live rows, skipping any shared short-lived copy `list` may serve. Backends without such a copy omit it.
   * Use it where a decision must see a change made seconds ago (e.g. someone just added to payroll).
   */
  listFresh?(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  /** `id`, when given, is used verbatim instead of generating a new one — see lib/ids.ts. */
  create(data: TCreate, id?: string): Promise<T>;
  update(id: string, patch: TPatch, expectedVersion: number): Promise<T>;
  /**
   * Many updates in one read and one write, for changes to a whole trip. A row that changed since `expectedVersion`
   * (or is gone) is left alone and its id returned in `skipped`.
   */
  updateMany?(edits: { id: string; patch: TPatch; expectedVersion: number }[]): Promise<{ skipped: string[] }>;
  remove(id: string, expectedVersion: number): Promise<void>;
}

/**
 * The append-only tabs (LossReports, LossEvidence, AuditLog) expose this instead of CrudRepository:
 * `update` and `remove` do not exist, so no caller can reach for them by mistake. Append-only is the
 * whole point of loss reporting — a submitted report and its evidence are a record of what was
 * claimed, not a document to be revised.
 */
export interface AppendOnlyRepository<T, TCreate> {
  list(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  create(data: TCreate, id?: string): Promise<T>;
}

/**
 * The one exception to append-only: a reviewer decision. It is deliberately a named method taking a
 * fixed decision shape rather than a general `update`, so the only writable fields on a submitted
 * report are the review fields.
 */
export interface LossReportRepository extends AppendOnlyRepository<LossReport, LossReportCreate> {
  recordDecision(id: string, decision: LossDecisionPatch, expectedVersion: number): Promise<LossReport>;
}

import type {
  AuditEntryCreate,
  FeeScheduleCreate,
  FeeSchedulePatch,
  GameCreate,
  GamePatch,
  LoanEntryCreate,
  LoanEntryPatch,
  LossEvidenceCreate,
  LossReportCreate,
  PaytableCreate,
  PaytablePatch,
  PayrollMemberCreate,
  PayrollMemberPatch,
  ReimbursementCreate,
  ReimbursementPatch,
  RoomColorCreate,
  RoomColorPatch,
  AutoTripCreate,
  AutoTripPatch,
  RoundCreate,
  RoundPatch,
  SessionCreate,
  SessionPatch,
  SidebetCreate,
  SidebetPatch,
} from "@/lib/repositories/inferred";

export interface Repositories {
  games: CrudRepository<Game, GameCreate, GamePatch>;
  sidebets: CrudRepository<Sidebet, SidebetCreate, SidebetPatch>;
  paytables: CrudRepository<Paytable, PaytableCreate, PaytablePatch>;
  feeSchedules: CrudRepository<FeeSchedule, FeeScheduleCreate, FeeSchedulePatch>;
  sessions: CrudRepository<Session, SessionCreate, SessionPatch>;
  rounds: CrudRepository<Round, RoundCreate, RoundPatch>;
  reimbursements: CrudRepository<Reimbursement, ReimbursementCreate, ReimbursementPatch>;
  payrollMembers: CrudRepository<PayrollMember, PayrollMemberCreate, PayrollMemberPatch>;
  loans: CrudRepository<LoanEntry, LoanEntryCreate, LoanEntryPatch>;
  roomColors: CrudRepository<RoomColor, RoomColorCreate, RoomColorPatch>;
  autoTrips: CrudRepository<AutoTrip, AutoTripCreate, AutoTripPatch>;
  lossReports: LossReportRepository;
  lossEvidence: AppendOnlyRepository<LossEvidence, LossEvidenceCreate>;
  auditLog: AppendOnlyRepository<AuditEntry, AuditEntryCreate>;
}
