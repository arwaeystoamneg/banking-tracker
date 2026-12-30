/**
 * Column order below is authoritative (matches CLAUDE.md exactly) with one addition: a trailing
 * `_row_version` column appended after the documented columns on every tab, giving every tab
 * uniform optimistic-concurrency conflict detection even where no edited_at column exists.
 * The app reads by header name, not index, so this order is a writing convention, not a hard
 * requirement — but new columns should still be appended at the end so a user reordering columns in
 * Sheets doesn't break anything.
 */
export interface TabConfig {
  tabName: string;
  idField: string;
  headers: string[];
  numberFields: string[];
  nullableNumberFields: string[];
  booleanFields: string[];
}

export const GAMES_TAB: TabConfig = {
  tabName: "Games",
  idField: "game_id",
  headers: [
    "game_id",
    "name",
    "version",
    "casinos",
    "filing",
    "edge_text",
    "edge_pct",
    "verified",
    "exposure_mult",
    "fee_text",
    "rules",
    "settlement_order",
    "notes",
    "edited_by",
    "edited_at",
    "owner_id",
    "_row_version",
  ],
  numberFields: ["edge_pct", "exposure_mult", "_row_version"],
  nullableNumberFields: [],
  booleanFields: ["verified"],
};

export const SIDEBETS_TAB: TabConfig = {
  tabName: "Sidebets",
  idField: "sidebet_id",
  headers: ["sidebet_id", "game_id", "name", "top_payout", "limits", "edge_pct", "verified", "note", "_row_version"],
  numberFields: ["edge_pct", "_row_version"],
  nullableNumberFields: [],
  booleanFields: ["verified"],
};

export const PAYTABLES_TAB: TabConfig = {
  tabName: "Paytables",
  idField: "paytable_id",
  headers: ["paytable_id", "sidebet_id", "ordinal", "outcome", "payout", "_row_version"],
  numberFields: ["ordinal", "_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

export const FEE_SCHEDULES_TAB: TabConfig = {
  tabName: "FeeSchedules",
  idField: "schedule_id",
  headers: [
    "schedule_id",
    "casino",
    "game_id",
    "option_label",
    "table_limit",
    "basis",
    "tier_min",
    "tier_max",
    "pd_fee",
    "player_fee",
    "_row_version",
  ],
  numberFields: ["tier_min", "pd_fee", "player_fee", "_row_version"],
  nullableNumberFields: ["tier_max"],
  booleanFields: [],
};

export const SESSIONS_TAB: TabConfig = {
  tabName: "Sessions",
  idField: "session_id",
  headers: [
    "session_id",
    "date",
    "casino",
    "buy_in",
    "buy_out",
    "time_in",
    "time_out",
    "game_id",
    "schedule_option",
    "rounds_banked",
    "action_offered",
    "action_booked",
    "coverage_pct",
    "bonus_action_booked",
    "collection_paid",
    "gross_wl",
    "net_pnl",
    "peak_drawdown",
    "partners",
    "split_terms",
    "notes",
    "logged_by",
    "logged_at",
    "owner_id",
    "_row_version",
    // Appended after _row_version: the adapter adds missing headers at the end of an existing sheet.
    "player",
    "player_id",
    "payroll_paid_at",
    "payroll_paid_by",
    "overtime_status",
    "ray_sponsored",
    "trip",
    "low_stack",
    "high_stack",
    "backing",
    "backer_paid",
    "pay_rate",
    "pay_rate_ot",
  ],
  numberFields: ["buy_in", "_row_version"],
  nullableNumberFields: [
    "pay_rate",
    "pay_rate_ot",
    "buy_out",
    "rounds_banked",
    "action_offered",
    "action_booked",
    "coverage_pct",
    "bonus_action_booked",
    "collection_paid",
    "gross_wl",
    "net_pnl",
    "peak_drawdown",
    "low_stack",
    "high_stack",
  ],
  booleanFields: ["ray_sponsored"],
};

export const ROUNDS_TAB: TabConfig = {
  tabName: "Rounds",
  idField: "round_id",
  headers: ["round_id", "session_id", "seq", "tta", "booked", "bonus_action", "fee_tier", "fee_paid", "result", "note", "_row_version"],
  numberFields: ["seq", "tta", "booked", "fee_paid", "result", "_row_version"],
  nullableNumberFields: ["bonus_action"],
  booleanFields: [],
};

export const LOSS_REPORTS_TAB: TabConfig = {
  tabName: "LossReports",
  idField: "loss_id",
  headers: [
    "loss_id",
    "session_id",
    "casino",
    "game_id",
    "table_no",
    "occurred_at",
    "reported_at",
    "amount",
    "circumstances",
    "witness_name",
    "status",
    "submitted_by",
    "owner_id",
    "reviewed_by",
    "reviewed_at",
    "review_note",
    "second_attestor",
    "_row_version",
  ],
  numberFields: ["amount", "_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

export const LOSS_EVIDENCE_TAB: TabConfig = {
  tabName: "LossEvidence",
  idField: "evidence_id",
  headers: [
    "evidence_id",
    "loss_id",
    "ordinal",
    "kind",
    "blob_key",
    "content_hash",
    "byte_size",
    "mime",
    "width",
    "height",
    "captured_at_exif",
    "uploaded_at",
    "uploaded_by",
    "_row_version",
  ],
  numberFields: ["ordinal", "byte_size", "_row_version"],
  nullableNumberFields: ["width", "height"],
  booleanFields: [],
};

export const AUDIT_LOG_TAB: TabConfig = {
  tabName: "AuditLog",
  idField: "entry_id",
  headers: ["entry_id", "loss_id", "at", "actor", "from_status", "to_status", "note", "_row_version"],
  numberFields: ["_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

export const REIMBURSEMENTS_TAB: TabConfig = {
  tabName: "Reimbursements",
  idField: "reimbursement_id",
  headers: [
    "reimbursement_id",
    "date",
    "payee",
    "payee_id",
    "amount",
    "reason",
    "session_id",
    "status",
    "paid_at",
    "paid_by",
    "requested_by",
    "requested_at",
    "owner_id",
    "_row_version",
    // Appended: the adapter adds missing headers at the end of an existing sheet.
    "backing",
    "backer_paid",
  ],
  numberFields: ["amount", "_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

export const PAYROLL_MEMBERS_TAB: TabConfig = {
  tabName: "PayrollMembers",
  idField: "membership_id",
  headers: [
    "membership_id",
    "member_id",
    "member_name",
    "added_by",
    "added_at",
    "_row_version",
    "hourly_rate",
    "overtime_rate",
  ],
  numberFields: ["_row_version"],
  nullableNumberFields: ["hourly_rate", "overtime_rate"],
  booleanFields: [],
};

export const LOANS_TAB: TabConfig = {
  tabName: "Loans",
  idField: "loan_entry_id",
  headers: [
    "loan_entry_id",
    "date",
    "kind",
    "from_name",
    "from_id",
    "to_name",
    "to_id",
    "amount",
    "note",
    "recorded_by",
    "recorded_at",
    "owner_id",
    "_row_version",
  ],
  numberFields: ["amount", "_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

export const ROOM_COLORS_TAB: TabConfig = {
  tabName: "RoomColors",
  idField: "room",
  headers: ["room", "color", "updated_by", "_row_version"],
  numberFields: ["_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

export const AUTO_TRIPS_TAB: TabConfig = {
  tabName: "AutoTrips",
  idField: "player_key",
  headers: ["player_key", "player", "trip", "since", "updated_by", "_row_version"],
  numberFields: ["_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

/**
 * Accounts people registered for themselves on the login page. Server-only: it is not one of the
 * Repositories, so it is never listed, exported, or written through the data API. Passwords are stored
 * as scrypt hashes, never in the clear. `status` is pending until Ray or admin approves or declines it;
 * setting it to "declined" by hand in the sheet removes someone's access.
 */
export const ACCOUNTS_TAB: TabConfig = {
  tabName: "Accounts",
  idField: "account_id",
  headers: [
    "account_id",
    "name",
    "password_hash",
    "status",
    "role",
    "requested_at",
    "decided_by",
    "decided_at",
    "_row_version",
  ],
  numberFields: ["_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

/**
 * Who has admin status besides Ray (who always does). Server-only like Accounts. Only Ray adds or removes
 * rows through the app; deleting a row in the sheet also removes someone's admin status.
 */
export const ADMINS_TAB: TabConfig = {
  tabName: "Admins",
  idField: "admin_id",
  headers: ["admin_id", "name", "granted_by", "granted_at", "_row_version"],
  numberFields: ["_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

/**
 * Ranks Ray sets from the Ranks menu: a role override (individual|employee, blank = the account's own) and
 * `frozen`. Server-only like Admins. See src/lib/auth/ranks.ts.
 */
export const RANKS_TAB: TabConfig = {
  tabName: "Ranks",
  idField: "account_id",
  headers: ["account_id", "name", "role", "frozen", "updated_by", "updated_at", "_row_version"],
  numberFields: ["_row_version"],
  nullableNumberFields: [],
  booleanFields: ["frozen"],
};

/** Trips Ray started by name, so one exists before its first session. Server-only. See src/lib/tripRecords.ts. */
export const TRIPS_TAB: TabConfig = {
  tabName: "Trips",
  idField: "trip_key",
  headers: ["trip_key", "name", "started_on", "started_by", "started_at", "_row_version", "fund_backs"],
  numberFields: ["_row_version"],
  nullableNumberFields: [],
  booleanFields: ["fund_backs"],
};

/** Each trip's fund: money put in, paid out, returned, asked for. Server-only. See src/lib/tripFund.ts. */
export const TRIP_FUND_TAB: TabConfig = {
  tabName: "TripFund",
  idField: "entry_id",
  headers: [
    "entry_id",
    "trip",
    "date",
    "kind",
    "person",
    "person_id",
    "amount",
    "category",
    "note",
    "recorded_by",
    "recorded_at",
    "_row_version",
    "status",
    "paid_by",
    "reimbursement_id",
    "session_id",
    "charges",
    "action_pct",
  ],
  numberFields: ["amount", "_row_version"],
  nullableNumberFields: ["action_pct"],
  booleanFields: [],
};

/** What each backer pays per hour of play, dated. Server-only. See src/lib/backerFees.ts. */
export const BACKER_FEES_TAB: TabConfig = {
  tabName: "BackerFees",
  idField: "fee_id",
  headers: ["fee_id", "person_id", "person", "from_date", "fee_per_hour", "set_by", "set_at", "_row_version"],
  numberFields: ["_row_version"],
  nullableNumberFields: ["fee_per_hour"],
  booleanFields: [],
};

/** Portfolios for backers without an account yet. Server-only. See src/lib/ghosts.ts. */
export const GHOST_BACKERS_TAB: TabConfig = {
  tabName: "GhostBackers",
  idField: "ghost_id",
  headers: ["ghost_id", "name", "linked_id", "created_by", "created_at", "linked_by", "linked_at", "_row_version"],
  numberFields: ["_row_version"],
  nullableNumberFields: [],
  booleanFields: [],
};

export const ALL_TABS = [
  GAMES_TAB,
  SIDEBETS_TAB,
  PAYTABLES_TAB,
  FEE_SCHEDULES_TAB,
  SESSIONS_TAB,
  ROUNDS_TAB,
  LOSS_REPORTS_TAB,
  LOSS_EVIDENCE_TAB,
  AUDIT_LOG_TAB,
  REIMBURSEMENTS_TAB,
  PAYROLL_MEMBERS_TAB,
  LOANS_TAB,
  ROOM_COLORS_TAB,
  AUTO_TRIPS_TAB,
  ACCOUNTS_TAB,
  ADMINS_TAB,
  RANKS_TAB,
  TRIPS_TAB,
  TRIP_FUND_TAB,
  BACKER_FEES_TAB,
  GHOST_BACKERS_TAB,
];
