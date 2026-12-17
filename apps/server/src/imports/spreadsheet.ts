import { IMPORT_MAX_FILE_BYTES, IMPORT_MAX_ROWS } from '@salesforce/contracts';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { inflateRawSync } from 'node:zlib';

/**
 * Safe reading of an uploaded spreadsheet (RF-IMP-1). Type, size, signature and row count are checked BEFORE or while
 * parsing, never after. Formulas are never evaluated: the library returns the cached cell value, and an `.xlsx` is a zip
 * of XML parts, so a macro (`.xlsm`/`vbaProject.bin`) is never run and is refused by extension. A zip whose entries
 * would inflate beyond a sane size is refused before it is opened (zip bomb).
 */

export type ImportFailureCode =
  | 'import_file_type_not_allowed'
  | 'import_file_too_large'
  | 'import_file_unreadable'
  | 'import_too_many_rows'
  | 'import_empty';

export const importFailureMessages: Record<ImportFailureCode, string> = {
  import_file_type_not_allowed: 'Formato não suportado. Envie um arquivo .xlsx ou .csv.',
  import_file_too_large: 'O arquivo é grande demais (limite de 20 MB).',
  import_file_unreadable: 'Não foi possível ler o arquivo. Confira se ele não está protegido por senha nem corrompido.',
  import_too_many_rows: 'O arquivo tem linhas demais (limite de 50 mil).',
  import_empty: 'O arquivo não tem linhas para importar.',
};

export class ImportFileError extends Error {
  constructor(readonly code: ImportFailureCode) {
    super(code);
  }
}

export type SpreadsheetKind = 'xlsx' | 'csv';

/** One data row: its line number in the file (1-based, header included) and the cell texts. */
export interface SpreadsheetRow {
  readonly line: number;
  readonly cells: readonly string[];
}

export interface Spreadsheet {
  readonly headers: readonly string[];
  readonly rows: readonly SpreadsheetRow[];
}

const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2_000;
const MAX_COLUMNS = 500;
/** What one workbook may answer with, in all its cells together. */
const MAX_CELLS = 2_000_000;
const MAX_TEXT_CHARS = 50_000_000;
/** Ceilings of the process that reads a workbook: a hostile file ends that process, never the server. */
const PARSE_HEAP_MB = 512;
const PARSE_TIMEOUT_MS = 30_000;

export function spreadsheetKindOf(fileName: string): SpreadsheetKind | null {
  const name = fileName.trim().toLowerCase();
  if (name.endsWith('.xlsx')) return 'xlsx';
  if (name.endsWith('.csv')) return 'csv';
  return null;
}

/** Decoded size of a base64 text, from its length alone (nothing is decoded yet). */
export function base64DecodedSize(text: string): number {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.floor((text.length * 3) / 4) - padding;
}

/** Checks type and size from the name and the base64 text, then decodes. Throws {@link ImportFileError}. */
export function decodeImportFile(fileName: string, contentBase64: string): { kind: SpreadsheetKind; bytes: Buffer } {
  const kind = spreadsheetKindOf(fileName);
  if (kind === null) throw new ImportFileError('import_file_type_not_allowed');
  if (base64DecodedSize(contentBase64) > IMPORT_MAX_FILE_BYTES) throw new ImportFileError('import_file_too_large');
  if (!/^[A-Za-z0-9+/\r\n]*={0,2}$/.test(contentBase64)) throw new ImportFileError('import_file_unreadable');
  const bytes = Buffer.from(contentBase64, 'base64');
  if (bytes.length === 0) throw new ImportFileError('import_empty');
  if (bytes.length > IMPORT_MAX_FILE_BYTES) throw new ImportFileError('import_file_too_large');
  assertSignature(kind, bytes);
  return { kind, bytes };
}

function assertSignature(kind: SpreadsheetKind, bytes: Buffer): void {
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (kind === 'xlsx') {
    if (!isZip) throw new ImportFileError('import_file_type_not_allowed');
    assertZipSane(bytes);
    return;
  }
  // A "csv" that is really a zip or a binary is refused.
  if (isZip || bytes.subarray(0, 8192).includes(0)) throw new ImportFileError('import_file_type_not_allowed');
}

/** One entry of the central directory, with its compressed data. */
interface ZipEntry {
  readonly name: Buffer;
  readonly method: number;
  readonly crc: number;
  readonly size: number;
  readonly data: Buffer;
}

/** Reads the zip central directory and refuses an archive that would expand beyond the limit. */
function assertZipSane(bytes: Buffer): ZipEntry[] {
  const minEnd = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minEnd; i -= 1) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ImportFileError('import_file_unreadable');
  const entries = bytes.readUInt16LE(eocd + 10);
  let offset = bytes.readUInt32LE(eocd + 16);
  if (entries > MAX_ZIP_ENTRIES) throw new ImportFileError('import_file_unreadable');
  let total = 0;
  // Entries of an honest archive never share data, so their compressed sizes fit before the directory.
  const dataEnd = offset;
  let stored = 0;
  const found: ZipEntry[] = [];
  for (let n = 0; n < entries; n += 1) {
    if (offset + 46 > bytes.length || bytes.readUInt32LE(offset) !== 0x02014b50) throw new ImportFileError('import_file_unreadable');
    const declared = bytes.readUInt32LE(offset + 24);
    total += declared;
    stored += bytes.readUInt32LE(offset + 20);
    if (total > MAX_UNCOMPRESSED_BYTES || stored > dataEnd) throw new ImportFileError('import_file_unreadable');
    const data = assertEntryInflatesToDeclared(bytes, offset, declared);
    const nameLength = bytes.readUInt16LE(offset + 28);
    found.push({ name: bytes.subarray(offset + 46, offset + 46 + nameLength), method: bytes.readUInt16LE(offset + 10), crc: bytes.readUInt32LE(offset + 16), size: declared, data });
    offset += 46 + nameLength + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  return found;
}

/**
 * A new archive holding only what {@link assertZipSane} checked, with honest local headers. The library reads local headers and
 * ignores the central directory, so the uploaded bytes are never handed to it.
 */
function cleanZip(entries: readonly ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.method, 8);
    local.writeUInt32LE(entry.crc, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.size, 22);
    local.writeUInt16LE(entry.name.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(entry.method, 10);
    head.writeUInt32LE(entry.crc, 16);
    head.writeUInt32LE(entry.data.length, 20);
    head.writeUInt32LE(entry.size, 24);
    head.writeUInt16LE(entry.name.length, 28);
    head.writeUInt32LE(offset, 42);
    locals.push(local, entry.name, entry.data);
    central.push(head, entry.name);
    offset += 30 + entry.name.length + entry.data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * The declared size in the central directory is attacker-controlled, so it is never trusted: each entry is really inflated
 * with a hard output ceiling equal to the declared size and must produce exactly that many bytes (output is discarded).
 */
function assertEntryInflatesToDeclared(bytes: Buffer, central: number, declared: number): Buffer {
  const method = bytes.readUInt16LE(central + 10);
  const compressed = bytes.readUInt32LE(central + 20);
  const local = bytes.readUInt32LE(central + 42);
  if (compressed === 0xffffffff || declared === 0xffffffff || local === 0xffffffff) throw new ImportFileError('import_file_unreadable');
  if (local + 30 > bytes.length || bytes.readUInt32LE(local) !== 0x04034b50) throw new ImportFileError('import_file_unreadable');
  const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
  if (start + compressed > bytes.length) throw new ImportFileError('import_file_unreadable');
  const data = bytes.subarray(start, start + compressed);
  if (method === 0) {
    if (compressed !== declared) throw new ImportFileError('import_file_unreadable');
    return data;
  }
  if (method !== 8) throw new ImportFileError('import_file_unreadable');
  try {
    const inflated = inflateRawSync(data, { maxOutputLength: Math.max(1, declared) });
    if (inflated.length !== declared) throw new ImportFileError('import_file_unreadable');
  } catch {
    throw new ImportFileError('import_file_unreadable');
  }
  return data;
}

/** A cell as the text a person would have typed. */
export function cellToText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  return String(value).replace(/\u00a0/g, ' ').trim();
}

/** Parses an already validated file. Throws {@link ImportFileError}. */
export async function parseSpreadsheet(kind: SpreadsheetKind, bytes: Buffer): Promise<Spreadsheet> {
  const table = kind === 'csv' ? parseCsvText(decodeCsvBytes(bytes)) : await readXlsxTable(bytes);
  return shapeTable(table);
}

const xlsxLibrary = createRequire(import.meta.url).resolve('read-excel-file/node');

/** Reads the first sheet and answers only why when it is over a limit, so nothing oversized is copied back. */
const PARSE_PROCESS = `
process.once('message', ({ library, bytes, maxRows, maxColumns, maxCells, maxText }) => {
  const reply = (message) => process.send(message, () => process.exit(0));
  const read = require(library);
  (read.default ?? read)(Buffer.from(bytes)).then((sheets) => {
    const data = sheets[0]?.data;
    if (data === undefined) return reply({ failure: 'import_empty' });
    if (data.length > maxRows) return reply({ failure: 'import_too_many_rows' });
    if (data.some((row) => row.length > maxColumns)) return reply({ failure: 'import_file_unreadable' });
    // Counted per cell: one shared text repeated in thousands of cells is copied that many times on the way back.
    let cells = 0;
    let text = 0;
    for (const row of data) {
      cells += row.length;
      for (const value of row) if (typeof value === 'string') text += value.length;
      if (cells > maxCells || text > maxText) return reply({ failure: 'import_file_unreadable' });
    }
    reply({ data });
  }).catch(() => reply({ failure: 'import_file_unreadable' }));
});
`;

type ParsedSheet = { readonly data: unknown[][] } | { readonly failure: ImportFailureCode };

/** At most two parse processes at a time; the others wait their turn. */
const PARSE_SLOTS = 2;
let running = 0;
const waiting: (() => void)[] = [];

async function withParseSlot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= PARSE_SLOTS) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    return await work();
  } finally {
    // The slot passes straight to the next in line.
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next();
  }
}

async function readXlsxTable(bytes: Buffer): Promise<unknown[][]> {
  return withParseSlot(() => parseInChild(bytes));
}

async function parseInChild(bytes: Buffer): Promise<unknown[][]> {
  const clean = cleanZip(assertZipSane(bytes));
  // A separate process, not a thread: a single huge allocation in a thread still aborts the whole server. No environment: it needs no secret.
  const child = spawn(process.execPath, [`--max-old-space-size=${PARSE_HEAP_MB}`, '-e', PARSE_PROCESS], {
    env: {},
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    serialization: 'advanced',
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const parsed = await new Promise<ParsedSheet>((resolve, reject) => {
      child.once('message', (message) => resolve(message as ParsedSheet));
      // Every error event needs a listener (a failed spawn can also fail the send).
      child.on('error', reject);
      child.once('exit', () => reject(new Error('the parse process ended without an answer')));
      timer = setTimeout(() => reject(new Error('the parse process took too long')), PARSE_TIMEOUT_MS);
      child.send({ library: xlsxLibrary, bytes: clean, maxRows: IMPORT_MAX_ROWS + 1, maxColumns: MAX_COLUMNS, maxCells: MAX_CELLS, maxText: MAX_TEXT_CHARS });
    });
    if ('failure' in parsed) throw new ImportFileError(parsed.failure);
    return parsed.data;
  } catch (error) {
    if (error instanceof ImportFileError) throw error;
    throw new ImportFileError('import_file_unreadable');
  } finally {
    clearTimeout(timer);
    child.kill('SIGKILL');
  }
}

/** UTF-8 (BOM allowed); a file that is not valid UTF-8 is read as Windows-1252, what Excel in pt-BR saves. */
export function decodeCsvBytes(bytes: Buffer): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const text = utf8.includes('�') ? new TextDecoder('windows-1252').decode(bytes) : utf8;
  return text.replace(/^\ufeff/, '');
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  let best = ';';
  let bestCount = -1;
  for (const candidate of [';', ',', '\t']) {
    const count = firstLine.split(candidate).length - 1;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

/** RFC 4180 reader: quoted cells may hold the delimiter, quotes (`""`) and line breaks. Stops early past the row limit. */
export function parseCsvText(text: string): string[][] {
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let cells = 0;
  const endRow = (): void => {
    row.push(cell);
    cell = '';
    cells += row.length;
    if (cells > MAX_CELLS) throw new ImportFileError('import_file_unreadable');
    rows.push(row);
    row = [];
    if (rows.length > IMPORT_MAX_ROWS + 1) throw new ImportFileError('import_too_many_rows');
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] as string;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = '';
      if (row.length >= MAX_COLUMNS) throw new ImportFileError('import_file_unreadable');
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      endRow();
    } else cell += char;
  }
  if (quoted) throw new ImportFileError('import_file_unreadable');
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

function shapeTable(table: readonly (readonly unknown[])[]): Spreadsheet {
  const lines = table.map((cells, index) => ({ line: index + 1, cells: cells.map(cellToText) }));
  const nonBlank = lines.filter((entry) => entry.cells.some((cell) => cell !== ''));
  const [header, ...body] = nonBlank;
  if (header === undefined) throw new ImportFileError('import_empty');
  if (body.length === 0) throw new ImportFileError('import_empty');
  if (body.length > IMPORT_MAX_ROWS) throw new ImportFileError('import_too_many_rows');
  return { headers: header.cells, rows: body };
}
