import "server-only";
import { z } from "zod";
import { ConflictError, DuplicateRowError, NotFoundError, type CrudRepository } from "@/lib/repositories/types";
import { getSheetId, getSheetsClient } from "@/lib/repositories/sheets/client";
import {
  ensureColumnCount,
  ensureWorksheet,
  fetchAllTabsFresh,
  fetchAllTabsRaw,
  forgetWorksheets,
  invalidateSheetCache,
  sheetIdFor,
} from "@/lib/repositories/sheets/loader";
import {
  fullTabRange,
  objectToSheetRow,
  sheetRowsToObjectsWithPositions,
  type PositionedSheetRow,
} from "@/lib/repositories/sheets/rowMapper";
import { isMissingSheetRangeError } from "@/lib/repositories/sheets/googleErrors";
import type { TabConfig } from "@/lib/repositories/sheets/tabs";
import { salvagePaytableRow, rowVersionMatches } from "@/lib/paytableRow";

function columnLetter(n: number): string {
  let s = "";
  let num = n;
  while (num > 0) {
    const rem = (num - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    num = Math.floor((num - 1) / 26);
  }
  return s;
}

const rowLocks = new Map<string, Promise<void>>();

async function withRowLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = rowLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  rowLocks.set(key, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (rowLocks.get(key) === current) rowLocks.delete(key);
  }
}

export function createSheetsRepository<T extends { _row_version: number }, TCreate, TPatch>(config: {
  tab: string;
  tabConfig: TabConfig;
  makeId: () => string;
  rowSchema: z.ZodType<T>;
  spreadsheetId?: string;
  /** Deleting an id clears every row that has it, even rows that differ (Admins: one leftover row keeps the access). */
  removeEveryMatch?: boolean;
}): CrudRepository<T, TCreate, TPatch> {
  const { tab, tabConfig, makeId, rowSchema, spreadsheetId = getSheetId() } = config;

  /**
   * One live read of this tab: its header row and every data row. Writes use it for the header check, the
   * duplicate check, and the version check together, so a save costs one Sheets read instead of several.
   */
  async function readTabFresh(): Promise<string[][]> {
    try {
      return await readTabOnce();
    } catch (err) {
      if (!isMissingSheetRangeError(err)) throw err;
      forgetWorksheets(spreadsheetId);
      return readTabOnce();
    }
  }

  async function readTabOnce(): Promise<string[][]> {
    await withRowLock(`${spreadsheetId}:${tabConfig.tabName}:ensure-tab`, async () => {
      await ensureWorksheet(spreadsheetId, tabConfig.tabName, tabConfig.headers.length);
    });
    const res = await getSheetsClient().spreadsheets.values.get({
      spreadsheetId,
      range: fullTabRange(tabConfig.tabName),
    });
    return (res.data.values as string[][] | undefined) ?? [];
  }

  /** Headers from a fresh read, writing any the app needs that the sheet lacks (new columns go at the end). */
  async function ensureHeaders(values: string[][]): Promise<string[]> {
    const sheets = getSheetsClient();
    const current = ((values[0] as string[] | undefined) ?? []).map((header) => String(header).trim());

    if (current.length === 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${tabConfig.tabName}!A1:${columnLetter(tabConfig.headers.length)}1`,
        valueInputOption: "RAW",
        requestBody: { values: [tabConfig.headers] },
      });
      return [...tabConfig.headers];
    }

    const missing = tabConfig.headers.filter((header) => !current.includes(header));
    if (missing.length === 0) return current;

    const headers = [...current, ...missing];
    await withRowLock(`${spreadsheetId}:${tabConfig.tabName}:ensure-columns`, () =>
      ensureColumnCount(spreadsheetId, tabConfig.tabName, headers.length),
    );
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${tabConfig.tabName}!${columnLetter(current.length + 1)}1:${columnLetter(headers.length)}1`,
      valueInputOption: "RAW",
      requestBody: { values: [missing] },
    });
    return headers;
  }

  function parseRows(raw: string[][]): T[] {
    const listed: T[] = [];
    const seen = new Map<string, Set<string>>();
    for (const { value: row, sheetRowNumber } of sheetRowsToObjectsWithPositions(tabConfig, raw)) {
      const id = String(row[tabConfig.idField] ?? "");
      if (!id) {
        console.warn(`${tabConfig.tabName} row ${sheetRowNumber} has no ${tabConfig.idField}; skipped`);
        continue;
      }
      // The same row saved twice (one create reaching two servers at once) counts once.
      const copies = seen.get(id) ?? new Set<string>();
      const fingerprint = JSON.stringify(row);
      if (copies.has(fingerprint)) continue;
      seen.set(id, copies.add(fingerprint));
      const parsed = rowSchema.safeParse(row);
      if (parsed.success) {
        listed.push(parsed.data);
        continue;
      }
      if (tab === "Paytables") {
        const salvaged = salvagePaytableRow(row);
        if (salvaged) {
          listed.push(salvaged as unknown as T);
          continue;
        }
      }
      const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
      console.warn(`${tabConfig.tabName} row ${sheetRowNumber} can't be read (${fields}); skipped`);
    }
    return listed;
  }

  /**
   * The sheet rows an edit of `id` made against `expectedVersion` applies to. Usually one. Exact copies are all
   * changed together so they can't drift apart; differing rows with one id are told apart by version, or refused.
   */
  function rowsToChange(values: string[][], id: string, expectedVersion: number): PositionedSheetRow[] {
    const matches = sheetRowsToObjectsWithPositions(tabConfig, values).filter(({ value }) => value[tabConfig.idField] === id.trim());
    if (matches.length < 2) return matches;
    const current = matches.filter(({ value }) => rowVersionMatches(value._row_version, expectedVersion));
    if (current.length === 0) return matches.slice(0, 1);
    if (new Set(current.map(({ value }) => JSON.stringify(value))).size > 1) throw new DuplicateRowError(tab, id);
    return current;
  }

  /**
   * Only the cells this save changes (plus the version). Rewriting the whole row would replace whatever someone typed
   * into the sheet by hand — another column, a formula, a format — with this server's reading of it.
   */
  function changedCells(targets: PositionedSheetRow[], headers: string[], row: T, patch: object) {
    const serialized = objectToSheetRow(tabConfig, row as unknown as Record<string, unknown>, headers);
    const changed = new Set([...Object.keys(patch), "_row_version"]);
    return targets.flatMap(({ sheetRowNumber }) =>
      headers.flatMap((header, index) =>
        changed.has(header) && tabConfig.headers.includes(header)
          ? [{ range: `${tabConfig.tabName}!${columnLetter(index + 1)}${sheetRowNumber}`, values: [[serialized[index]]] }]
          : [],
      ),
    );
  }

  /** Shared, possibly a few seconds old — fine for showing lists. */
  async function list(): Promise<T[]> {
    return parseRows((await fetchAllTabsRaw(spreadsheetId))[tabConfig.tabName] ?? []);
  }

  return {
    list,

    async listFresh() {
      return parseRows((await fetchAllTabsFresh(spreadsheetId))[tabConfig.tabName] ?? []);
    },

    // Live, not the shared copy: the authorized layer checks ownership and version against this before a write.
    async get(id) {
      const rows = parseRows((await fetchAllTabsFresh(spreadsheetId))[tabConfig.tabName] ?? []);
      return rows.find((r) => (r as unknown as Record<string, unknown>)[tabConfig.idField] === id) ?? null;
    },

    async create(data, id) {
      const rowId = id ?? makeId();
      return withRowLock(`${spreadsheetId}:${tabConfig.tabName}:${rowId}`, async () => {
        const sheets = getSheetsClient();
        const values = await readTabFresh();
        const headers = await ensureHeaders(values);
        const existing = parseRows(values).find(
          (candidate) => (candidate as unknown as Record<string, unknown>)[tabConfig.idField] === rowId,
        );
        if (existing) return existing;
        const row = { [tabConfig.idField]: rowId, ...(data as object), _row_version: 1 };
        const parsed = rowSchema.parse(row);
        // appendCells, never values.append. values.append guesses where "the table" is and writes from that
        // table's first column — on the live Sessions tab it guessed column V, so new rows landed 21 columns to
        // the right with their id outside the id column and silently vanished from the app. appendCells adds
        // the row after the last row with data, always starting at column A, atomically (no row-number race
        // between servers), and never shifts existing rows.
        const cells = objectToSheetRow(tabConfig, parsed as unknown as Record<string, unknown>, headers).map((value) =>
          value === ""
            ? {}
            : { userEnteredValue: typeof value === "number" ? { numberValue: value } : { stringValue: String(value) } },
        );
        await sheets.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: {
            requests: [{ appendCells: { sheetId: await sheetIdFor(spreadsheetId, tabConfig.tabName), fields: "userEnteredValue", rows: [{ values: cells }] } }],
          },
        });
        invalidateSheetCache(spreadsheetId);
        return parsed;
      });
    },

    async update(id, patch, expectedVersion) {
      return withRowLock(`${spreadsheetId}:${tabConfig.tabName}:${id}`, async () => {
      // Fresh (non-cached) read-modify-write: this deliberately bypasses the per-request batched
      // loader so a write always checks against the row as it exists right now, not a stale
      // request-scoped snapshot.
      const sheets = getSheetsClient();
      const values = await readTabFresh();
      const headers = await ensureHeaders(values);
      const targets = rowsToChange(values, id, expectedVersion);
      const positioned = targets[0];
      if (!positioned) throw new NotFoundError(tab, id);

      const existing = positioned.value;
      const existingVersion = existing._row_version as number;
      if (existingVersion !== expectedVersion) {
        throw new ConflictError(tab, id, rowSchema.parse(existing));
      }

      const updated = {
        ...existing,
        ...(patch as object),
        [tabConfig.idField]: id,
        _row_version: existingVersion + 1,
      };
      const parsed = rowSchema.parse(updated);
      const data = changedCells(targets, headers, parsed, patch as object);
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId,
        requestBody: { valueInputOption: "RAW", data },
      });
      invalidateSheetCache(spreadsheetId);

        return parsed;
      });
    },

    async updateMany(edits) {
      const skipped: string[] = [];
      if (edits.length === 0) return { skipped };
      // Take every row's lock (in one fixed order, so two bulk saves can't wait on each other forever).
      const ids = [...new Set(edits.map((edit) => edit.id))].sort();
      const locked = ids.reduceRight<() => Promise<void>>(
        (next, id) => () => withRowLock(`${spreadsheetId}:${tabConfig.tabName}:${id}`, next),
        async () => {
          const values = await readTabFresh();
          const headers = await ensureHeaders(values);
          const data: { range: string; values: (string | number)[][] }[] = [];
          for (const { id, patch, expectedVersion } of edits) {
            let targets: PositionedSheetRow[];
            try {
              targets = rowsToChange(values, id, expectedVersion);
            } catch (err) {
              if (!(err instanceof DuplicateRowError)) throw err;
              targets = [];
            }
            const existing = targets[0]?.value;
            const parsed = existing && existing._row_version === expectedVersion
              ? rowSchema.safeParse({ ...existing, ...(patch as object), [tabConfig.idField]: id, _row_version: expectedVersion + 1 })
              : null;
            if (!parsed?.success) {
              skipped.push(id);
              continue;
            }
            data.push(...changedCells(targets, headers, parsed.data, patch as object));
          }
          if (data.length === 0) return;
          await getSheetsClient().spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: "RAW", data } });
          invalidateSheetCache(spreadsheetId);
        },
      );
      await locked();
      return { skipped };
    },

    async remove(id, expectedVersion) {
      return withRowLock(`${spreadsheetId}:${tabConfig.tabName}:${id}`, async () => {
      const sheets = getSheetsClient();
      const res = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: fullTabRange(tabConfig.tabName),
      });
      const values = (res.data.values as string[][] | undefined) ?? [];
      const targets = config.removeEveryMatch
        ? sheetRowsToObjectsWithPositions(tabConfig, values).filter(({ value }) => value[tabConfig.idField] === id.trim())
        : rowsToChange(values, id, expectedVersion);
      const positioned = targets[0];
      if (!positioned) return;
      if (!config.removeEveryMatch && !rowVersionMatches(positioned.value._row_version, expectedVersion)) {
        throw new ConflictError(tab, id, rowSchema.safeParse(positioned.value).success
          ? rowSchema.parse(positioned.value)
          : positioned.value);
      }

      // Clear instead of deleting the dimension. Stable physical row numbers prevent concurrent
      // deletes from shifting another request's target; blank rows are preserved by the mapper.
      const lastColumn = columnLetter(values[0]?.length ?? tabConfig.headers.length);
      for (const { sheetRowNumber } of targets) {
        await sheets.spreadsheets.values.clear({
          spreadsheetId,
          range: `${tabConfig.tabName}!A${sheetRowNumber}:${lastColumn}${sheetRowNumber}`,
        });
      }
      invalidateSheetCache(spreadsheetId);
      });
    },
  };
}
