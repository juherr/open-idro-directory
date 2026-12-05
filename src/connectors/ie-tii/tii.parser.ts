import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ParseOutput } from "../connector.js";
import type { ValidationIssue } from "../../domain/validation-issue.js";
import { discoveryFailedCode } from "../../domain/source-discovery.js";
import { tiiRowSchema, type TiiRegisterDiscovery, type TiiRow } from "./tii.types.js";

const execFileAsync = promisify(execFile);

export async function parseTiiSnapshot(body: string): Promise<ParseOutput<TiiRow>> {
  const warnings: ValidationIssue[] = [];
  const errors: ValidationIssue[] = [];
  const snapshot = JSON.parse(body) as TiiSnapshot;
  const text = await snapshotText(snapshot);
  const records: TiiRow[] = [];
  const registerDate = parseRegisterDate(text);
  const registerUrl = typeof snapshot.url === "string" ? snapshot.url : null;
  if (snapshot.discovery?.status === "fallback") {
    warnings.push({
      severity: "warning",
      code: discoveryFailedCode("TII_REGISTER"),
      message: `The Irish IDRO register could not be discovered from ${snapshot.discovery.pageUrl} (${snapshot.discovery.reason}); the descriptor URL ${registerUrl ?? "(unknown)"} was fetched instead.`,
    });
  }
  if (!registerDate) {
    warnings.push({
      severity: "warning",
      code: "TII_REGISTER_DATE_MISSING",
      message: "Irish IDRO public register carries no readable Last Updated date.",
    });
  }

  for (const row of registryRows(text)) {
    const record = tiiRowSchema.safeParse({
      legalEntityName: row.legalEntityName,
      tradingName: row.tradingName,
      idroIssuedPartyId: normalizeIdentifier(row.idroIssuedPartyId),
      ocpiPartyIds: parseOcpiPartyIds(row.ocpiPartyIds),
      isCpo: /^yes$/i.test(row.cpo),
      isEmsp: /^yes$/i.test(row.emsp),
      registerDate,
      registerUrl,
    });
    if (!record.success) {
      errors.push({
        severity: "error",
        code: "TII_MALFORMED_ROW",
        message: `Irish IDRO row is malformed: ${record.error.message}`,
      });
      continue;
    }
    records.push(record.data);
  }

  if (records.length === 0) {
    errors.push({
      severity: "error",
      code: "TII_NO_RECORDS",
      message: "Irish IDRO public register did not contain parseable records.",
    });
  }

  return { records, warnings, errors };
}

/**
 * A fetched snapshot holds the PDF, the URL it came from and how that URL was
 * chosen; a test fixture holds the extracted text instead.
 */
interface TiiSnapshot {
  text?: string;
  pdfBase64?: string;
  url?: string;
  discovery?: TiiRegisterDiscovery;
}

async function snapshotText(parsed: TiiSnapshot) {
  if (typeof parsed.text === "string") return parsed.text;
  if (typeof parsed.pdfBase64 !== "string") throw new Error("TII snapshot is missing pdfBase64.");
  return pdfToText(Buffer.from(parsed.pdfBase64, "base64"));
}

async function pdfToText(pdf: Buffer) {
  const directory = await mkdtemp(join(tmpdir(), "tii-idro-"));
  const path = join(directory, "register.pdf");
  try {
    await writeFile(path, pdf);
    const { stdout } = await execFileAsync("pdftotext", ["-layout", path, "-"], {
      maxBuffer: 5_000_000,
    });
    return stdout;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error("pdftotext is required to parse the Irish IDRO PDF snapshot.");
    }
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

interface LayoutColumns {
  legalStart: number;
  tradingStart: number;
  idStart: number;
}

/** The name cells of one layout line. */
interface NameCells {
  legal: string;
  trading: string;
}

const NAME_COLUMNS = ["legal", "trading"] as const;

interface LayoutRow {
  legal: string[];
  trading: string[];
  idroIssuedPartyId: string;
  ocpiPartyIds: string;
  cpo: string;
  emsp: string;
}

const PARTY_ID_PATTERN = /\bIE\s*-\s*[A-Za-z0-9]{3}\b/;

/**
 * The register's rows, read from the `pdftotext -layout` text.
 *
 * A row is anchored on the line carrying its IDRO Issued Party ID. Its name
 * cells may wrap onto lines above or below that ID line, so the lines between
 * two ID lines are attributed cell by cell: a wrapped cell goes to the next
 * row when the next ID line leaves that cell empty, otherwise to the previous
 * row. Lines with no text in the name columns (the wrapped header cells under
 * the ID and later columns) carry nothing and are dropped.
 */
function registryRows(text: string) {
  const rows: LayoutRow[] = [];
  let columns: LayoutColumns | null = null;
  // Wrapped name cells seen since the last ID line, not yet attributed.
  let wrapped: NameCells[] = [];

  for (const rawLine of text.replace(/\r/g, "").split("\n")) {
    const line = rawLine.replace(/[ \f\v]+/g, " ").trim();
    if (!line || line.startsWith("-- ") || line.startsWith("Last Updated")) continue;
    if (line.includes("Legal Entity Name") && line.includes("Trading Name")) {
      // A repeated page header closes the rows above it.
      appendWrapped(rows.at(-1), wrapped);
      wrapped = [];
      columns = extractColumns(rawLine);
      continue;
    }
    if (!columns) continue;

    const idMatch = PARTY_ID_PATTERN.exec(rawLine);
    if (!idMatch) {
      const cells = nameCells(rawLine, columns, columns.idStart);
      if (cells.legal || cells.trading) wrapped.push(cells);
      continue;
    }

    const suffix = rawLine.slice(idMatch.index).trim();
    const suffixMatch =
      /^(?<id>IE\s*-\s*[A-Za-z0-9]{3})\s+(?<ocpi>.+?)\s+(?<cpo>Yes|No)\s+(?<emsp>Yes|No)\s*$/i.exec(
        suffix,
      );
    if (!suffixMatch?.groups) continue;

    const own = nameCells(rawLine, columns, idMatch.index);
    const row: LayoutRow = {
      legal: [],
      trading: [],
      idroIssuedPartyId: suffixMatch.groups.id ?? "",
      ocpiPartyIds: suffixMatch.groups.ocpi ?? "",
      cpo: suffixMatch.groups.cpo ?? "",
      emsp: suffixMatch.groups.emsp ?? "",
    };
    const previous = rows.at(-1);
    for (const cells of wrapped) {
      for (const column of NAME_COLUMNS) {
        if (!cells[column]) continue;
        const owner = own[column] && previous ? previous : row;
        owner[column].push(cells[column]);
      }
    }
    for (const column of NAME_COLUMNS) {
      if (own[column]) row[column].push(own[column]);
    }
    rows.push(row);
    wrapped = [];
  }
  appendWrapped(rows.at(-1), wrapped);

  return rows.map((row) => ({
    legalEntityName: row.legal.join(" "),
    tradingName: row.trading.length > 0 ? row.trading.join(" ") : null,
    idroIssuedPartyId: row.idroIssuedPartyId,
    ocpiPartyIds: row.ocpiPartyIds,
    cpo: row.cpo,
    emsp: row.emsp,
  }));
}

function appendWrapped(row: LayoutRow | undefined, wrapped: readonly NameCells[]) {
  if (!row) return;
  for (const cells of wrapped) {
    for (const column of NAME_COLUMNS) {
      if (cells[column]) row[column].push(cells[column]);
    }
  }
}

function nameCells(rawLine: string, columns: LayoutColumns, end: number): NameCells {
  return {
    legal: rawLine.slice(columns.legalStart, columns.tradingStart).trim(),
    trading: rawLine.slice(columns.tradingStart, end).trim(),
  };
}

function extractColumns(header: string): LayoutColumns {
  return {
    legalStart: Math.max(0, header.indexOf("Legal Entity Name")),
    tradingStart: header.indexOf("Trading Name"),
    idStart: header.indexOf("IDRO"),
  };
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** The `Last Updated: 09-November-2026` date as `2026-11-09`, or null. */
function parseRegisterDate(text: string) {
  const match = /Last Updated:\s*(\d{1,2})-([A-Za-z]+)-(\d{4})/.exec(text);
  if (!match) return null;
  const month = MONTHS.indexOf((match[2] ?? "").toLowerCase()) + 1;
  if (month === 0) return null;
  const iso = `${match[3]}-${String(month).padStart(2, "0")}-${(match[1] ?? "").padStart(2, "0")}`;
  // Rejects a day the month does not have, such as 31-February.
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? iso : null;
}

function parseOcpiPartyIds(value: string) {
  const cleaned = value.trim();
  if (/^n\/a$/i.test(cleaned)) return [];
  return cleaned
    .split(/[;,|]\s*/)
    .map(normalizeIdentifier)
    .filter((item) => /^[A-Z]{2}[A-Z0-9]{3}$/.test(item));
}

function normalizeIdentifier(value: string) {
  return value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}
