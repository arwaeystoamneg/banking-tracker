import "server-only";
import type { TabConfig } from "@/lib/repositories/sheets/tabs";

/** Reads header row + data rows for a tab and turns them into typed objects, matched by header name. */
export function sheetRowsToObjects(config: TabConfig, values: string[][]): Record<string, unknown>[] {
  return sheetRowsToObjectsWithPositions(config, values).map(({ value }) => value);
}

export interface PositionedSheetRow {
  value: Record<string, unknown>;
  rawRow: string[];
  sheetRowNumber: number;
}

/** Preserves physical row numbers so blank rows cannot shift update/delete targets. */
export function sheetRowsToObjectsWithPositions(config: TabConfig, values: string[][]): PositionedSheetRow[] {
  if (values.length === 0) return [];
  const [headerRow, ...dataRows] = values;
  const headerIndex = new Map<string, number>();
  headerRow.forEach((h, i) => headerIndex.set(h.trim(), i));

  return dataRows
    .map((row, index) => ({ row, sheetRowNumber: index + 2 }))
    .filter(({ row }) => row.some((cell) => cell !== undefined && cell !== ""))
    .map(({ row, sheetRowNumber }) => {
      const obj: Record<string, unknown> = {};
      for (const header of config.headers) {
        const colIndex = headerIndex.get(header);
        const raw = colIndex === undefined ? "" : (row[colIndex] ?? "");
        obj[header] = coerceCell(header, raw, config);
      }
      return { value: obj, rawRow: row, sheetRowNumber };
    });
}

/**
 * A number as typed or shown in the sheet: "$15,000", "15,000", " 15000 " and "15k" are all 15000, "($500)" is
 * -500 (accounting format) and "85%" is 0.85. NaN when it isn't a number.
 */
function sheetNumber(raw: string): number {
  let text = String(raw).replace(/[$,\s]/g, "");
  let scale = 1;
  const negative = /^\((.+)\)$/.exec(text);
  if (negative) {
    text = negative[1];
    scale = -1;
  }
  const suffix = /^(.*\d\.?)([%k])$/i.exec(text);
  if (!suffix) return text === "" ? NaN : scale * Number(text);
  const value = Number(suffix[1]);
  return scale * (suffix[2] === "%" ? Number((value / 100).toPrecision(12)) : value * 1000);
}

/** Tabs that decide who can get in. A half-typed row here must not take effect, so a blank version stays invalid. */
const ACCESS_TABS = new Set(["Admins", "Accounts"]);

function coerceCell(header: string, raw: string, config: TabConfig): unknown {
  if (header === config.idField) return raw.trim();
  if (header === "_row_version") {
    // Blank on a row someone added straight into the sheet; without a version it would never show in the app.
    const version = sheetNumber(raw);
    if (Number.isInteger(version) && version > 0) return version;
    return ACCESS_TABS.has(config.tabName) ? 0 : 1;
  }
  if (config.booleanFields.includes(header)) {
    return raw.trim().toUpperCase() === "TRUE";
  }
  if (config.nullableNumberFields.includes(header)) {
    // An optional number nobody can read ("n/a") counts as blank, rather than hiding the whole row.
    const value = sheetNumber(raw);
    return Number.isFinite(value) ? value : null;
  }
  if (config.numberFields.includes(header)) {
    return raw.trim() === "" ? 0 : sheetNumber(raw);
  }
  return raw;
}

/** Turns a typed row object back into a plain array in header order, for writing to Sheets. */
export function objectToSheetRow(
  config: TabConfig,
  obj: Record<string, unknown>,
  headers: string[] = config.headers,
): (string | number)[] {
  return headers.map((header) => {
    const value = obj[header];
    if (value === null || value === undefined) return "";
    if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
    return value as string | number;
  });
}

/** A1-style range covering the full tab (header + data), used for batchGet. */
export function fullTabRange(tabName: string): string {
  return `${tabName}!A:ZZ`;
}
