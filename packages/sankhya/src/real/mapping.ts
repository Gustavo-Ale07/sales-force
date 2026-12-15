import type {
  Customer,
  DecimalString,
  DirectoryUser,
  Carrier,
  City,
  Neighborhood,
  Street,
  PostalCodeEntry,
  ForceConfig,
  ForceDiscountLimit,
  SellerGoal,
  PositivationOrder,
  SaleOrderTotal,
  IpiRate,
  IsoTimestamp,
  OpenTitle,
  ListPrice,
  PriceTable,
  PriceTableVersion,
  Product,
  ProductGroup,
  Seller,
} from '@salesforce/domain';
import { decimalFromCell, signedDecimalFromCell } from '../decimal.js';
import { SankhyaGatewayError } from '../errors.js';
import type { ReadEntity } from '../gateway.js';
import { MEDIA_SAMPLE_BYTES, MEDIA_SAMPLE_PERCENTS } from '../media.js';
import type { ExternalOrder, ExternalOrderItem } from '../external-orders.js';
import { assertSafeScope, customerExclusion, type ReadScope } from '../read-scope.js';
import {
  monthKey,
  type SalesHistoryCustomerProductRow,
  type SalesHistoryMonthlyRow,
  type ValidatedSalesHistoryConfig,
  type ValidatedSaleOrderConfig,
} from '../sales-history.js';

/**
 * ERP row -> Sales Force type mapping. This is the ONLY place in the repository that names ERP tables
 * and columns (P-02, P-03). Every column below is VALIDATED in `docs/sankhya-spike.md` (§9.30, §9.35,
 * F-24...F-27, F-38) except where a comment says NEEDS VALIDATION.
 *
 * Fail closed: a row that does not match the expected shape aborts the snapshot with a `validation`
 * error naming the entity and column, never the value (values can be personal data).
 */

export interface MapContext {
  /** DB clock offset from UTC in minutes (Sandbox: -180, F-39; production NEEDS VALIDATION). */
  readonly dbUtcOffsetMinutes: number;
}

export interface EntitySpec<T> {
  readonly entity: ReadEntity;
  readonly table: string;
  /** SQL select expressions; each is aliased so the response column names are exactly `columns`. */
  readonly select: readonly string[];
  readonly columns: readonly string[];
  readonly where?: string;
  /** Aggregating reads only: the GROUP BY list; the row count then counts groups. */
  readonly groupBy?: string;
  /** Full primary key, so paging is deterministic (F-23, F-30). */
  readonly orderBy: string;
  /**
   * Maps one row. A row that is bad on its own (not the page, not the contract) is discarded with `discardRow(..)`: the read
   * continues, the row still counts for the completeness check and the reason reaches `ReadOptions.onWarning`.
   */
  readonly map: (row: RowReader, context: MapContext) => T | RowDiscard;
  /** Strictly increasing key of a mapped row; used to detect duplicates and mis-ordering. */
  readonly keyOf: (row: T) => readonly number[];
}

/** A row a mapper chose to drop (see `EntitySpec.map`); `reason` never carries a value. */
export interface RowDiscard {
  readonly discarded: string;
  /** Expected exclusions (an eligibility rule) are counted by the caller, not warned about row by row. */
  readonly silent?: boolean;
}

export function discardRow(reason: string, silent = false): RowDiscard {
  return silent ? { discarded: reason, silent } : { discarded: reason };
}

export function isRowDiscard(value: unknown): value is RowDiscard {
  return typeof value === 'object' && value !== null && typeof (value as { discarded?: unknown }).discarded === 'string';
}

export class RowReader {
  readonly #entity: ReadEntity | 'orders';
  readonly #columns: readonly string[];
  readonly #cells: readonly unknown[];
  readonly #index: number;

  constructor(entity: ReadEntity | 'orders', columns: readonly string[], cells: readonly unknown[], index: number) {
    this.#entity = entity;
    this.#columns = columns;
    this.#cells = cells;
    this.#index = index;
  }

  #fail(column: string, problem: string): never {
    throw new SankhyaGatewayError('validation', {
      code: 'invalid_row',
      message: `${this.#entity}: column ${column} ${problem} (row ${this.#index} of the page). The ERP data does not match the validated contract; the snapshot was rejected.`,
    });
  }

  /** Rejects the snapshot for a business-level anomaly a mapper detected (never echoes the value). */
  reject(column: string, problem: string): never {
    return this.#fail(column, problem);
  }

  #cell(column: string): unknown {
    const position = this.#columns.indexOf(column);
    if (position < 0) this.#fail(column, 'is not part of the query');
    return this.#cells[position];
  }

  int(column: string): number {
    const value = this.nullableInt(column);
    if (value === null) this.#fail(column, 'is null');
    return value;
  }

  nullableInt(column: string): number | null {
    const cell = this.#cell(column);
    if (cell === null || cell === undefined || cell === '') return null;
    if (typeof cell === 'number' && Number.isSafeInteger(cell)) return cell;
    if (typeof cell === 'string' && /^-?\d{1,15}$/.test(cell.trim())) return Number(cell.trim());
    return this.#fail(column, 'is not an integer');
  }

  /** Integer, or `null` when the cell is null OR not an integer (never fails): for a key the caller may discard the row by. */
  integerOrNull(column: string): number | null {
    const cell = this.#cell(column);
    if (typeof cell === 'number' && Number.isSafeInteger(cell)) return cell;
    if (typeof cell === 'string' && /^-?\d{1,15}$/.test(cell.trim())) return Number(cell.trim());
    return null;
  }

  nullableText(column: string): string | null {
    const cell = this.#cell(column);
    if (cell === null || cell === undefined) return null;
    if (typeof cell !== 'string') return this.#fail(column, 'is not text');
    const trimmed = cell.trim();
    return trimmed === '' ? null : trimmed;
  }

  /** Untyped scalar for report-only columns whose type is not validated; never interpreted. */
  rawScalar(column: string): string | number | null {
    const cell = this.#cell(column);
    if (cell === null || cell === undefined || cell === '') return null;
    if (typeof cell === 'string') return cell.trim() === '' ? null : cell;
    if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
    return this.#fail(column, 'is not a scalar value');
  }

  /** `S`/`N` flag where null stays `null` ("not read"), never `false`. Anything else is rejected. */
  nullableFlag(column: string): boolean | null {
    const cell = this.#cell(column);
    if (cell === null || cell === undefined || cell === '') return null;
    if (cell === 'S') return true;
    if (cell === 'N') return false;
    return this.#fail(column, 'is not S or N');
  }

  /** Lenient S/N flag for presentation-only columns: `invalid` when the cell is neither null, S nor N (never fails the row). */
  flagOrInvalid(column: string): { readonly value: boolean | null; readonly invalid: boolean } {
    const cell = this.#cell(column);
    if (cell === null || cell === undefined || cell === '') return { value: null, invalid: false };
    if (cell === 'S') return { value: true, invalid: false };
    if (cell === 'N') return { value: false, invalid: false };
    return { value: null, invalid: true };
  }

  text(column: string): string {
    const value = this.nullableText(column);
    if (value === null) this.#fail(column, 'is null or blank');
    return value;
  }

  /** `S`/`N` flag. `null` handling is the caller's decision (`nullAs`); anything else is rejected. */
  flag(column: string, nullAs?: boolean): boolean {
    const cell = this.#cell(column);
    if (cell === null || cell === undefined || cell === '') {
      if (nullAs !== undefined) return nullAs;
      return this.#fail(column, 'is null');
    }
    if (cell === 'S') return true;
    if (cell === 'N') return false;
    return this.#fail(column, 'is not S or N');
  }

  nullableDecimal(column: string): DecimalString | null {
    const cell = this.#cell(column);
    if (cell === null || cell === undefined || cell === '') return null;
    const parsed = decimalFromCell(cell);
    if (!parsed.ok) return this.#fail(column, `is not an unsigned decimal within range (${parsed.problem})`);
    return parsed.value;
  }

  decimal(column: string): DecimalString {
    const value = this.nullableDecimal(column);
    if (value === null) this.#fail(column, 'is null');
    return value;
  }

  /** A decimal that may be negative (signed aggregates). Null is rejected. */
  signedDecimal(column: string, maxScale?: number): string {
    const parsed = signedDecimalFromCell(this.#cell(column), maxScale);
    if (!parsed.ok) return this.#fail(column, `is not a decimal within range (${parsed.problem})`);
    return parsed.value;
  }

  /** `YYYY-MM-DD` (produced by `TO_CHAR` in the query) as the start of that day in the DB clock zone, in UTC. */
  dateAsInstant(column: string, dbUtcOffsetMinutes: number): IsoTimestamp {
    const value = this.text(column);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return this.#fail(column, 'is not a YYYY-MM-DD date');
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const midnight = Date.UTC(year, month - 1, day);
    const date = new Date(midnight);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      return this.#fail(column, 'is not a valid calendar date');
    }
    return new Date(midnight - dbUtcOffsetMinutes * 60_000).toISOString();
  }

  /** `YYYY-MM-DD` business date (produced by TO_CHAR in the query), validated as a real calendar date and returned as is. */
  businessDate(column: string): string {
    const value = this.text(column);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return this.#fail(column, 'is not a YYYY-MM-DD date');
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      return this.#fail(column, 'is not a valid calendar date');
    }
    return value;
  }

  /** Column must be null/blank or one of the given values; used to fail closed on unmodelled variants. */
  expectBlankOrZero(column: string): void {
    const cell = this.#cell(column);
    if (cell === null || cell === undefined || cell === '' || cell === 0 || cell === '0') return;
    if (typeof cell === 'string' && cell.trim() === '') return;
    this.#fail(column, 'has a value the mirror cannot model');
  }
}

/** TGFVEN (§9.30 F-25, §9.35). PK CODVEND. */
export const SELLER_SPEC: EntitySpec<Seller> = {
  entity: 'sellers',
  table: 'TGFVEN',
  select: ['CODVEND', 'APELIDO', 'ATIVO', 'DESCMAX'],
  columns: ['CODVEND', 'APELIDO', 'ATIVO', 'DESCMAX'],
  orderBy: 'CODVEND',
  map: (row) => ({
    code: row.int('CODVEND'),
    name: row.text('APELIDO'),
    active: row.flag('ATIVO'),
    ...maxDiscountField(row.nullableDecimal('DESCMAX')),
  }),
  keyOf: (seller) => [seller.code],
};

/**
 * TSIUSU (§9.30; spike F-33/F-34: `CODVEND -> TGFVEN.CODVEND` FK, at most one seller per user). PK CODUSU. ONLY the user code
 * and its seller code are read: no name, e-mail, password/hash, session or permission column ever enters the query.
 * `CODVEND` 0/null = the user has no seller. Whether a user can be deactivated/blocked and which column says so is NEEDS
 * VALIDATION (probe `.claude/work/sankhya-user-probe.mjs`); until then deactivation is detected only through the user row
 * disappearing or its seller changing/becoming inactive.
 */
export const DIRECTORY_USER_SPEC: EntitySpec<DirectoryUser> = {
  entity: 'directoryUsers',
  table: 'TSIUSU',
  select: ['CODUSU', 'CODVEND', 'CODGRUPO'],
  columns: ['CODUSU', 'CODVEND', 'CODGRUPO'],
  where: 'CODUSU > 0',
  orderBy: 'CODUSU',
  map: (row) => {
    const sellerCode = row.nullableInt('CODVEND');
    const groupCode = row.nullableInt('CODGRUPO');
    return { code: row.int('CODUSU'), sellerCode: sellerCode === null || sellerCode <= 0 ? null : sellerCode, groupCode: groupCode === null || groupCode <= 0 ? null : groupCode };
  },
  keyOf: (user) => [user.code],
};

/** A state of the ERP state table (TSIUFS): numeric code -> two-letter abbreviation. Internal to the city read. */
export interface StateRow {
  readonly code: number;
  readonly uf: string;
}

/** TSIUFS (Sandbox 2026-11-26: 29 rows; CODUF numeric, UF char(2)). PK CODUF. Read in full to resolve the city state. */
export const STATE_SPEC: EntitySpec<StateRow> = {
  entity: 'cities',
  table: 'TSIUFS',
  select: ['CODUF', 'UF'],
  columns: ['CODUF', 'UF'],
  orderBy: 'CODUF',
  map: (row) => ({ code: row.int('CODUF'), uf: row.text('UF').toUpperCase() }),
  keyOf: (state) => [state.code],
};

/**
 * TSICID (Sandbox 2026-11-26: 5577 rows). PK CODCID; `UF` is the numeric FK to TSIUFS.CODUF, resolved here to the two-letter
 * abbreviation (a city whose state is unknown is discarded with a warning, never delivered with a guess). `CODCID = 0` is the
 * "SEM" placeholder and is never mirrored. `CODMUNFIS` is the fiscal (IBGE) municipality code, kept only when it is not 0.
 */
export function citySpec(stateByCode: ReadonlyMap<number, string>): EntitySpec<City> {
  return {
    entity: 'cities',
    table: 'TSICID',
    select: ['CODCID', 'NOMECID', 'UF', 'CODMUNFIS'],
    columns: ['CODCID', 'NOMECID', 'UF', 'CODMUNFIS'],
    where: 'CODCID > 0',
    orderBy: 'CODCID',
    map: (row) => {
      const code = row.int('CODCID');
      const name = row.nullableText('NOMECID');
      if (name === null) return discardRow('blank city name');
      const stateCode = row.nullableInt('UF');
      const uf = stateCode === null ? undefined : stateByCode.get(stateCode);
      if (uf === undefined) return discardRow('city state is not in the state table');
      const fiscal = row.rawScalar('CODMUNFIS');
      const ibge = fiscal === null || String(fiscal).trim() === '0' ? null : String(fiscal).trim();
      return { code, name, uf, ibge };
    },
    keyOf: (city) => [city.code],
  };
}

/** TSIBAI (Sandbox 2026-11-26: 1449 rows). PK CODBAI. Not linked to a city in the ERP. `CODBAI = 0` ("SEM") is never mirrored. */
export const NEIGHBORHOOD_SPEC: EntitySpec<Neighborhood> = {
  entity: 'neighborhoods',
  table: 'TSIBAI',
  select: ['CODBAI', 'NOMEBAI'],
  columns: ['CODBAI', 'NOMEBAI'],
  where: 'CODBAI > 0',
  orderBy: 'CODBAI',
  map: (row) => {
    const code = row.int('CODBAI');
    const name = row.nullableText('NOMEBAI');
    if (name === null) return discardRow('blank neighborhood name');
    return { code, name };
  },
  keyOf: (neighborhood) => [neighborhood.code],
};

/** TSIEND (Sandbox 2026-11-26: 3846 rows). PK CODEND; `TIPO` is free text (rua, avenida...). `CODEND = 0` ("SEM") is never mirrored. */
export const STREET_SPEC: EntitySpec<Street> = {
  entity: 'streets',
  table: 'TSIEND',
  select: ['CODEND', 'NOMEEND', 'TIPO'],
  columns: ['CODEND', 'NOMEEND', 'TIPO'],
  where: 'CODEND > 0',
  orderBy: 'CODEND',
  map: (row) => {
    const code = row.int('CODEND');
    const name = row.nullableText('NOMEEND');
    if (name === null) return discardRow('blank street name');
    return { code, name, kind: row.nullableText('TIPO') };
  },
  keyOf: (street) => [street.code],
};

/**
 * TGFPAR partners flagged as carriers (decisions D-C / P3: 52 active in the Sandbox). PK CODPARC. Only code, name and the
 * active flag are read: no document number. The filtered paged read was not measured on its own (NEEDS VALIDATION, as for customers).
 */
export const CARRIER_SPEC: EntitySpec<Carrier> = {
  entity: 'carriers',
  table: 'TGFPAR',
  select: ['CODPARC', 'NOMEPARC', 'RAZAOSOCIAL', 'ATIVO'],
  columns: ['CODPARC', 'NOMEPARC', 'RAZAOSOCIAL', 'ATIVO'],
  // D-V: carriers are partners flagged TRANSPORTADORA = 'S' that are active (ATIVO = 'S'); the active check is applied row by row
  // (see `carrierSpec`) so the rows it leaves out can be counted.
  where: "TRANSPORTADORA = 'S' AND CODPARC > 0",
  orderBy: 'CODPARC',
  map: (row) => ({
    code: row.int('CODPARC'),
    name: row.nullableText('RAZAOSOCIAL') ?? row.text('NOMEPARC'),
    active: row.flag('ATIVO'),
  }),
  keyOf: (carrier) => [carrier.code],
};

/** D-V: the carrier spec with the active check counted (`tally['active']`); an inactive carrier is discarded like any dropped row. */
export function carrierSpec(tally?: Record<string, number>): EntitySpec<Carrier> {
  return {
    ...CARRIER_SPEC,
    map: (row, context) => {
      if (!row.flag('ATIVO')) {
        if (tally !== undefined) tally['active'] = (tally['active'] ?? 0) + 1;
        return discardRow('left out by eligibility (active)', true);
      }
      return CARRIER_SPEC.map(row, context);
    },
  };
}

/**
 * TGFPAR (§9.30 F-24, §9.35). PK CODPARC. Only rows flagged `CLIENTE = 'S'` (a filtered paged read is
 * a WHERE on top of the measured ORDER BY + OFFSET/FETCH; it was not measured on its own - NEEDS
 * VALIDATION, spike §9.42 note). `CODVEND`/`CODTAB` pass through as recorded (0 is not converted to
 * "none": whether 0 means no seller is a business rule). `BLOQUEAR` semantics were not measured: only
 * `S`/`N`/null are accepted, null = not blocked (NEEDS VALIDATION S4).
 */
const CUSTOMER_BASE_COLUMNS = ['CODPARC', 'NOMEPARC', 'RAZAOSOCIAL', 'CGC_CPF', 'ATIVO', 'BLOQUEAR', 'CODVEND', 'CODTAB', 'LIMCRED', 'LIMCREDMENSAL', 'MOTBLOQ', 'SITUACAO'];

/**
 * Registry columns (spike §9.70, Sandbox 2026-11-27): TGFPAR TELEFONE, EMAIL, CEP, NUMEND, COMPLEMENTO plus the names behind
 * CODEND (TSIEND), CODBAI (TSIBAI) and CODCID/UF (TSICID, TSIUFS), read as correlated sub-selects (one row per partner, no join).
 * CELULAR and the default carrier do not exist in TGFPAR and are not read.
 */
const CUSTOMER_REGISTRY_SELECT = [
  'TELEFONE',
  'EMAIL',
  'CEP',
  'NUMEND',
  'COMPLEMENTO',
  '(SELECT E.TIPO FROM TSIEND E WHERE E.CODEND = TGFPAR.CODEND AND E.CODEND > 0) AS STREETKIND',
  '(SELECT E.NOMEEND FROM TSIEND E WHERE E.CODEND = TGFPAR.CODEND AND E.CODEND > 0) AS STREETNAME',
  '(SELECT B.NOMEBAI FROM TSIBAI B WHERE B.CODBAI = TGFPAR.CODBAI AND B.CODBAI > 0) AS NEIGHBORHOOD',
  '(SELECT C.NOMECID FROM TSICID C WHERE C.CODCID = TGFPAR.CODCID AND C.CODCID > 0) AS CITYNAME',
  '(SELECT S.UF FROM TSIUFS S WHERE S.CODUF = (SELECT C.UF FROM TSICID C WHERE C.CODCID = TGFPAR.CODCID AND C.CODCID > 0)) AS STATEUF',
];
const CUSTOMER_REGISTRY_COLUMNS = ['TELEFONE', 'EMAIL', 'CEP', 'NUMEND', 'COMPLEMENTO', 'STREETKIND', 'STREETNAME', 'NEIGHBORHOOD', 'CITYNAME', 'STATEUF'];

export const CUSTOMER_SPEC: EntitySpec<Customer> = {
  entity: 'customers',
  table: 'TGFPAR',
  select: [...CUSTOMER_BASE_COLUMNS, ...CUSTOMER_REGISTRY_SELECT],
  columns: [...CUSTOMER_BASE_COLUMNS, ...CUSTOMER_REGISTRY_COLUMNS],
  // `CODPARC = 0` is the ERP placeholder row (flagged CLIENTE = 'S' in the Sandbox, 2026-09-30): never mirrored.
  where: "CLIENTE = 'S' AND CODPARC > 0",
  orderBy: 'CODPARC',
  map: (row) => {
    const tradeName = row.nullableText('NOMEPARC');
    const legalName = row.nullableText('RAZAOSOCIAL');
    const name = legalName ?? tradeName ?? row.text('NOMEPARC');
    const streetName = row.nullableText('STREETNAME');
    const streetKind = row.nullableText('STREETKIND');
    const cep = row.nullableText('CEP');
    const state = row.nullableText('STATEUF');
    return {
      code: row.int('CODPARC'),
      registry: {
        // CEP is VARCHAR2(8) and 519 Sandbox rows carry 7 digits (leading zero lost): restore it; anything else stays as recorded.
        postalCode: cep === null ? null : /^\d{7}$/.test(cep) ? `0${cep}` : cep,
        street: streetName === null ? null : streetKind === null ? streetName : `${streetKind} ${streetName}`,
        number: row.nullableText('NUMEND'),
        complement: row.nullableText('COMPLEMENTO'),
        neighborhood: row.nullableText('NEIGHBORHOOD'),
        city: row.nullableText('CITYNAME'),
        state: state === null ? null : state.toUpperCase(),
        phone: row.nullableText('TELEFONE'),
        email: row.nullableText('EMAIL'),
      },
      name,
      tradeName,
      document: row.nullableText('CGC_CPF'),
      active: row.flag('ATIVO'),
      blocked: row.flag('BLOQUEAR', false),
      sellerCode: row.nullableInt('CODVEND'),
      priceTableCode: row.nullableInt('CODTAB'),
      creditLimit: row.nullableDecimal('LIMCRED'),
      monthlyCreditLimit: row.nullableDecimal('LIMCREDMENSAL'),
      blockReason: row.nullableText('MOTBLOQ'),
      situation: row.nullableText('SITUACAO'),
    };
  },
  keyOf: (customer) => [customer.code],
};

/**
 * D-V: the customer spec under an eligibility rule. The source is read for every partner (`CODPARC > 0`) and the rule
 * is applied row by row so each criterion can be counted (`tally`); a left-out partner is discarded like any dropped
 * row (it still counts for the completeness check and is deactivated in the mirror by the missing-row rule, while
 * saved orders keep it). The rule columns are selected on top of the base ones; the gateway has already checked that
 * they exist in this ERP schema.
 */
export function customerSpec(scope: ReadScope | undefined, tally?: Record<string, number>): EntitySpec<Customer> {
  assertSafeScope(scope);
  const rules = scope?.customers;
  if (rules === undefined) return CUSTOMER_SPEC;
  const extra = [...new Set([...rules.requiredFlags, ...rules.columnIn.map((r) => r.column)])].filter(
    (c) => !CUSTOMER_SPEC.columns.includes(c),
  );
  const columns = [...CUSTOMER_SPEC.columns, ...extra];
  return {
    ...CUSTOMER_SPEC,
    select: [...CUSTOMER_SPEC.select, ...extra],
    columns,
    where: "CODPARC > 0",
    map: (row, context) => {
      const exclusion = customerExclusion(row.flag("ATIVO"), (column) => row.nullableText(column), rules);
      if (exclusion !== null) {
        if (tally !== undefined) tally[exclusion] = (tally[exclusion] ?? 0) + 1;
        return discardRow(`left out by eligibility (${exclusion})`, true);
      }
      return CUSTOMER_SPEC.map(row, context);
    },
  };
}

/**
 * TGFFIN open receivable titles (Sandbox 2026-11-03, per the Vidya financial views): `RECDESP = 1` (receivable),
 * `PROVISAO = 'N'` (not a provision), open = `DHBAIXA` null. PK NUFIN. Read in full on every run (complete snapshot, so a settled
 * title disappears from the mirror); no incremental column is used (YAGNI). `VLRDESDOB` is the title value, `VLRBAIXA` what was
 * already settled. Read-only information: it never blocks a sale (D-I).
 */
export const OPEN_TITLE_SPEC: EntitySpec<OpenTitle> = {
  entity: 'openTitles',
  table: 'TGFFIN',
  select: ['NUFIN', 'NUNOTA', 'CODPARC', 'CODEMP', "TO_CHAR(DTVENC, 'YYYY-MM-DD') AS DTVENC", 'VLRDESDOB', 'VLRBAIXA'],
  columns: ['NUFIN', 'NUNOTA', 'CODPARC', 'CODEMP', 'DTVENC', 'VLRDESDOB', 'VLRBAIXA'],
  where: "RECDESP = 1 AND PROVISAO = 'N' AND DHBAIXA IS NULL AND CODPARC > 0",
  orderBy: 'NUFIN',
  map: (row) => {
    // A title without a due date or a value cannot be aged or summed: dropped with a warning, the rest of the page stays.
    if (row.nullableText('DTVENC') === null) return discardRow('DTVENC is null');
    const amount = row.nullableDecimal('VLRDESDOB');
    if (amount === null) return discardRow('VLRDESDOB is null');
    return {
      nufin: row.int('NUFIN'),
      customerCode: row.int('CODPARC'),
      companyCode: row.nullableInt('CODEMP'),
      documentNumber: row.nullableInt('NUNOTA'),
      dueDate: row.businessDate('DTVENC'),
      amount,
      paidAmount: row.nullableDecimal('VLRBAIXA') ?? '0',
    };
  },
  keyOf: (title) => [title.nufin],
};

/**
 * Sales-history aggregates over TGFCAB / TGFITE (read-only, stage D). The aggregation runs in the ERP (GROUP BY). Every
 * interpolated value comes from `validateSalesHistoryConfig` (integers, one-letter statuses, a two-value column enum, a
 * calendar date), never from raw input. NEEDS VALIDATION in the Sandbox: the query shapes, `TGFCAB.CODTIPOPER` as a SQL
 * column of the note header, and which date field / status set the business uses (spike, sales history entry).
 * No cost, margin, commission, name or tax id is selected.
 */
function salesHistoryWhere(config: ValidatedSalesHistoryConfig, prefix: string): string {
  const p = prefix;
  return [
    `${p}CODPARC > 0`,
    `${p}STATUSNOTA IN (${config.statusCodes.map((s) => `'${s}'`).join(', ')})`,
    `${p}CODTIPOPER IN (${config.topCodes.join(', ')})`,
    `${p}${config.dateField} >= TO_DATE('${config.since}', 'YYYY-MM-DD')`,
  ].join(' AND ');
}

export function salesHistoryMonthlySpec(config: ValidatedSalesHistoryConfig): EntitySpec<SalesHistoryMonthlyRow> {
  const month = `TO_CHAR(${config.dateField}, 'YYYY-MM')`;
  return {
    entity: 'salesHistoryMonthly',
    table: 'TGFCAB',
    select: [
      'CODPARC',
      'NVL(CODVEND, 0) AS CODVEND',
      `${month} AS MES`,
      'CODTIPOPER',
      'COUNT(*) AS QTDNOTAS',
      'SUM(VLRNOTA) AS VLRTOTAL',
    ],
    columns: ['CODPARC', 'CODVEND', 'MES', 'CODTIPOPER', 'QTDNOTAS', 'VLRTOTAL'],
    where: salesHistoryWhere(config, ''),
    groupBy: `CODPARC, NVL(CODVEND, 0), ${month}, CODTIPOPER`,
    orderBy: 'CODPARC, CODVEND, MES, CODTIPOPER',
    map: (row) => {
      const mes = row.text('MES');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return row.reject('MES', 'is not a YYYY-MM month');
      return {
        customerCode: row.int('CODPARC'),
        sellerCode: row.int('CODVEND'),
        month: mes,
        topCode: row.int('CODTIPOPER'),
        noteCount: row.int('QTDNOTAS'),
        totalAmount: row.nullableDecimal('VLRTOTAL') ?? '0',
      };
    },
    keyOf: (r) => [r.customerCode, r.sellerCode, monthKey(r.month), r.topCode],
  };
}

export function salesHistoryCustomerProductSpec(config: ValidatedSalesHistoryConfig): EntitySpec<SalesHistoryCustomerProductRow> {
  return {
    entity: 'salesHistoryCustomerProduct',
    table: 'TGFITE I INNER JOIN TGFCAB C ON C.NUNOTA = I.NUNOTA',
    select: [
      'C.CODPARC AS CODPARC',
      'I.CODPROD AS CODPROD',
      'C.CODTIPOPER AS CODTIPOPER',
      'COUNT(DISTINCT C.NUNOTA) AS QTDNOTAS',
      'SUM(I.QTDNEG) AS QTD',
      'SUM(NVL(I.VLRTOT, 0) - NVL(I.VLRDESC, 0)) AS VLRLIQ',
      `TO_CHAR(MAX(C.${config.dateField}), 'YYYY-MM-DD') AS ULTVENDA`,
    ],
    columns: ['CODPARC', 'CODPROD', 'CODTIPOPER', 'QTDNOTAS', 'QTD', 'VLRLIQ', 'ULTVENDA'],
    where: salesHistoryWhere(config, 'C.'),
    groupBy: 'C.CODPARC, I.CODPROD, C.CODTIPOPER',
    orderBy: 'CODPARC, CODPROD, CODTIPOPER',
    map: (row) => ({
      customerCode: row.int('CODPARC'),
      productCode: row.int('CODPROD'),
      topCode: row.int('CODTIPOPER'),
      noteCount: row.int('QTDNOTAS'),
      quantity: row.nullableDecimal('QTD') ?? '0',
      netAmount: row.nullableDecimal('VLRLIQ') ?? '0',
      lastSaleDate: row.businessDate('ULTVENDA'),
    }),
    keyOf: (r) => [r.customerCode, r.productCode, r.topCode],
  };
}

/** A selling step is meaningful only when positive; null/0 means "no rule". */
/** Only a real step is carried; no rule leaves the field out (the same shape as the fake gateway). */
function stepField(step: string | null): { quantityStep?: string } {
  return step === null ? {} : { quantityStep: step };
}

/**
 * DESCMAX (percent discount ceiling registered on the product). Null/blank = no limit registered, so the field is left
 * out. A value outside 0..100 is not a percentage: treated as "no limit registered" rather than dropping the product.
 * DESCMAXFLEX is deliberately NOT read (meaning unknown, NEEDS VALIDATION).
 */
export function maxDiscountField(value: string | null): { maxDiscountPercent?: string } {
  if (value === null) return {};
  const percent = Number(value);
  return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? { maxDiscountPercent: value } : {};
}

/** A product without a registered barcode carries no `barcode` property at all. */
function barcodeField(value: string | null): { barcode?: string } {
  return value === null ? {} : { barcode: value };
}

function positiveStep(value: string | null): string | null {
  return value !== null && Number(value) > 0 ? value : null;
}

/**
 * TGFPRO (§9.30 F-26, §9.35). PK CODPROD. `CODVOL` is the unit of measure. `USOPROD` is mirrored raw;
 * whether it makes the product sellable is configuration only (CFG-1..6).
 */
export const PRODUCT_SPEC: EntitySpec<Product> = {
  entity: 'products',
  table: 'TGFPRO',
  // CODBARRA: one barcode per product from TGFBAR (Sandbox 2026-11-26: PK-less 1:N table, 17 rows, 13-digit EANs); the lowest
  // code when a product has several, so the choice is deterministic. Absent = the product has none.
  select: ['CODPROD', 'DESCRPROD', 'ATIVO', 'USOPROD', 'CODGRUPOPROD', 'CODVOL', 'MARCA', 'REFERENCIA', 'CODIPI', 'AGRUPMIN', 'DESCMAX', '(SELECT MIN(B.CODBARRA) FROM TGFBAR B WHERE B.CODPROD = TGFPRO.CODPROD) AS CODBARRA'],
  columns: ['CODPROD', 'DESCRPROD', 'ATIVO', 'USOPROD', 'CODGRUPOPROD', 'CODVOL', 'MARCA', 'REFERENCIA', 'CODIPI', 'AGRUPMIN', 'DESCMAX', 'CODBARRA'],
  // `CODPROD = 0` is the ERP placeholder row ("<sem descrição>", Sandbox 2026-09-30): never mirrored.
  where: 'CODPROD > 0',
  orderBy: 'CODPROD',
  map: (row) => ({
    code: row.int('CODPROD'),
    description: row.text('DESCRPROD'),
    active: row.flag('ATIVO'),
    usageCode: row.nullableText('USOPROD'),
    groupCode: row.nullableInt('CODGRUPOPROD'),
    unit: row.text('CODVOL'),
    brand: row.nullableText('MARCA'),
    reference: row.nullableText('REFERENCIA'),
    ipiCode: row.nullableInt('CODIPI'),
    // AGRUPMIN (grouping minimum = selling step): null or 0 means no rule (step 0.01).
    ...stepField(positiveStep(row.nullableDecimal('AGRUPMIN'))),
    // DESCMAX (TGFPRO discount ceiling, percent): absent = no limit registered.
    ...maxDiscountField(row.nullableDecimal('DESCMAX')),
    ...barcodeField(row.nullableText('CODBARRA')),
  }),
  keyOf: (product) => [product.code],
};

/**
 * TGFIPI (Sandbox 2026-11-03: CODIPI 5 = 3.25, CODIPI 6 = 9.75; both VLRPAUTA 0, PAUTACONDIC 'N'). PK CODIPI. Read in full on
 * every run (a handful of rows). `PERCENTUAL` is the rate in percent. VLRPAUTA > 0 or PAUTACONDIC = 'S' means IPI by tariff
 * value (pauta), which the Sales Force does not estimate (D-D).
 */
export const IPI_RATE_SPEC: EntitySpec<IpiRate> = {
  entity: 'ipiRates',
  table: 'TGFIPI',
  select: ['CODIPI', 'DESCRICAO', 'PERCENTUAL', 'VLRPAUTA', 'PAUTACONDIC', 'CSTIPISAI'],
  columns: ['CODIPI', 'DESCRICAO', 'PERCENTUAL', 'VLRPAUTA', 'PAUTACONDIC', 'CSTIPISAI'],
  orderBy: 'CODIPI',
  map: (row) => {
    // A row without a usable key is dropped (the page and the other rates stay); nothing can reference it.
    const code = row.integerOrNull('CODIPI');
    if (code === null) return discardRow('CODIPI is null or not an integer');
    const tariffValue = row.nullableDecimal('VLRPAUTA');
    // A code without a rate (exempt / not taxed) is a valid TGFIPI row: rate 0.00 flagged `rateMissing` (never read as a real 0%).
    const percentual = row.nullableDecimal('PERCENTUAL');
    return {
      code,
      description: row.nullableText('DESCRICAO') ?? '',
      percentual: percentual ?? '0.00',
      rateMissing: percentual === null,
      byTariff: (tariffValue !== null && Number(tariffValue) > 0) || row.nullableText('PAUTACONDIC') === 'S',
    };
  },
  keyOf: (rate) => [rate.code],
};

/** `TGFGRU.CODGRUPAI` of a root group (validated on the ERP test base): a sentinel, not a parent code. */
const ROOT_GROUP_PARENT = -999_999_999;

/**
 * TGFGRU (validated on the ERP test base: data dictionary + sample). PK CODGRUPOPROD. `CODGRUPOPROD = 0`
 * is the "<SEM GRUPO>" placeholder and is never mirrored. `CODGRUPAI = -999999999` marks a root group
 * (parent `null`). The group image column is never selected.
 */
export const PRODUCT_GROUP_SPEC: EntitySpec<ProductGroup> = {
  entity: 'productGroups',
  table: 'TGFGRU',
  select: ['CODGRUPOPROD', 'DESCRGRUPOPROD', 'CODGRUPAI', 'GRAU', 'ANALITICO', 'ATIVO'],
  columns: ['CODGRUPOPROD', 'DESCRGRUPOPROD', 'CODGRUPAI', 'GRAU', 'ANALITICO', 'ATIVO'],
  where: 'CODGRUPOPROD > 0',
  orderBy: 'CODGRUPOPROD',
  map: (row) => {
    const parent = row.nullableInt('CODGRUPAI');
    // Group 0 is the "<SEM GRUPO>" placeholder and is never mirrored, so nothing may hang below it. A
    // real group pointing at 0 is a data anomaly (the validated root marker is the sentinel): reject
    // instead of creating a reference to a group that does not exist.
    if (parent === 0) row.reject('CODGRUPAI', 'points to the placeholder group 0 as its parent (data anomaly)');
    return {
      code: row.int('CODGRUPOPROD'),
      name: row.text('DESCRGRUPOPROD'),
      parentCode: parent === null || parent === ROOT_GROUP_PARENT ? null : parent,
      degree: row.int('GRAU'),
      analytic: row.flag('ANALITICO'),
      active: row.flag('ATIVO'),
    };
  },
  keyOf: (group) => [group.code],
};

function withWhere(clause: string | undefined): { where?: string } {
  return clause === undefined ? {} : { where: clause };
}

/** `<column> IN (..)` from the configured codes; `undefined` = no scope. Codes were validated as integers. */
function tableCodeClause(column: string, scope: ReadScope | undefined): string | undefined {
  const codes = scope?.priceTableCodes;
  if (codes === undefined) return undefined;
  // An empty list never reaches the ERP (the gateway short-circuits); `IN ()` is invalid SQL.
  return `${column} IN (${codes.join(',')})`;
}

/**
 * TGFNTA (validated: CODTAB, NOMETAB, ATIVO). PK CODTAB; table 0 is a valid table (proven fallback).
 * Which tables are mirrored is decided by the installation configuration (`scope.priceTableCodes`),
 * never here. Derived-table fields (`CODTABORIG`/`PERCENTUAL`) live per version (F-41) and are not read.
 */
export function priceTableSpec(scope: ReadScope | undefined): EntitySpec<PriceTable> {
  return {
    entity: 'priceTables',
    table: 'TGFNTA',
    select: ['CODTAB', 'NOMETAB', 'ATIVO'],
    columns: ['CODTAB', 'NOMETAB', 'ATIVO'],
    ...withWhere(tableCodeClause('CODTAB', scope)),
    orderBy: 'CODTAB',
    map: (row) => ({
      code: row.int('CODTAB'),
      name: row.text('NOMETAB'),
      active: row.flag('ATIVO'),
      originTableCode: null,
      percent: null,
    }),
    keyOf: (table) => [table.code],
  };
}

/** TGFPRO restricted by the installation configuration (see `ReadScope.products`). */
export function productSpec(scope: ReadScope | undefined): EntitySpec<Product> {
  const filter = scope?.products;
  if (filter === undefined) return PRODUCT_SPEC;
  assertSafeScope(scope); // values reach SQL text: never rely on the caller having asserted
  const terms = ['CODPROD > 0'];
  if (filter.activeOnly !== false) terms.push("ATIVO = 'S'");
  terms.push(`USOPROD IN (${filter.usageValues.map((v) => `'${v}'`).join(',')})`);
  const mobilityField = filter.mobilitySourceField ?? null;
  if (mobilityField !== null && filter.mobilityAllowedValues !== undefined && filter.mobilityAllowedValues.length > 0) {
    terms.push(`${mobilityField} IN (${filter.mobilityAllowedValues.map((v) => `'${v}'`).join(',')})`);
  }
  const columns = mobilityField === null ? PRODUCT_SPEC.columns : [...PRODUCT_SPEC.columns, 'MOBILITY'];
  const select = mobilityField === null ? PRODUCT_SPEC.select : [...PRODUCT_SPEC.select, `${mobilityField} AS MOBILITY`];
  return {
    ...PRODUCT_SPEC,
    select,
    columns,
    where: terms.join(' AND '),
    map: (row, context) => {
      const product = PRODUCT_SPEC.map(row, context);
      return mobilityField === null ? product : { ...product, mobilityCode: row.nullableText('MOBILITY') };
    },
  };
}

/**
 * TGFTAB (F-38, F-39). PK NUTAB. `DTVIGOR` is read as `TO_CHAR(..., 'YYYY-MM-DD')` (Oracle dialect,
 * F-19) and interpreted as the start of that day in the DB clock zone; time-of-day and the behavior
 * at the exact vigencia instant are NEEDS VALIDATION (F-39). `CODTABORIG` / `PERCENTUAL` (derived
 * tables, F-41) are not read: the domain models them per table, the ERP keeps them per version, and
 * the derivation rule is NEEDS VALIDATION (S2.3).
 */
export const PRICE_TABLE_VERSION_SPEC: EntitySpec<PriceTableVersion> = {
  entity: 'priceTableVersions',
  table: 'TGFTAB',
  select: ['NUTAB', 'CODTAB', "TO_CHAR(DTVIGOR, 'YYYY-MM-DD') AS DTVIGOR"],
  columns: ['NUTAB', 'CODTAB', 'DTVIGOR'],
  orderBy: 'NUTAB',
  map: (row, context) => ({
    versionId: row.int('NUTAB'),
    tableCode: row.int('CODTAB'),
    effectiveFrom: row.dateAsInstant('DTVIGOR', context.dbUtcOffsetMinutes),
  }),
  keyOf: (version) => [version.versionId],
};

/** Versions of the configured tables only (all of them; the gateway then keeps the effective ones). */
export function priceTableVersionSpec(scope: ReadScope | undefined): EntitySpec<PriceTableVersion> {
  return { ...PRICE_TABLE_VERSION_SPEC, ...withWhere(tableCodeClause('CODTAB', scope)) };
}

/**
 * TGFEXC (F-27, F-38, F-42). Full PK is (NUTAB, CODPROD, CODLOCAL, CONTROLE). The mirror keys rows by
 * (version, product); `CODLOCAL` and `CONTROLE` were 0 / blank on every Sandbox row, so any other
 * value aborts the snapshot instead of being collapsed. Only rows that exist are returned: absence
 * is "no price", an explicit 0 row stays "0" (F-42). A null price is rejected (never observed; not
 * silently read as "no price" or as 0).
 */
export const LIST_PRICE_SPEC: EntitySpec<ListPrice> = {
  entity: 'listPrices',
  table: 'TGFEXC',
  select: ['NUTAB', 'CODPROD', 'CODLOCAL', 'CONTROLE', 'VLRVENDA'],
  columns: ['NUTAB', 'CODPROD', 'CODLOCAL', 'CONTROLE', 'VLRVENDA'],
  orderBy: 'NUTAB, CODPROD, CODLOCAL, CONTROLE',
  map: (row) => {
    row.expectBlankOrZero('CODLOCAL');
    row.expectBlankOrZero('CONTROLE');
    return { versionId: row.int('NUTAB'), productCode: row.int('CODPROD'), unitPrice: row.decimal('VLRVENDA') };
  },
  keyOf: (price) => [price.versionId, price.productCode],
};

/** Prices of the given versions only (ids the gateway itself read; never empty). */
export function listPriceSpec(versionIds: readonly number[] | undefined): EntitySpec<ListPrice> {
  if (versionIds === undefined) return LIST_PRICE_SPEC;
  // CODPROD = 0 is the ERP placeholder row: never mirrored.
  return { ...LIST_PRICE_SPEC, where: `NUTAB IN (${versionIds.join(',')}) AND CODPROD > 0` };
}

export function compareKeys(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

// ---- product photo (TGFPRO.IMAGEM) transport (spike F-54, F-55) ------------------------------------
// The BLOB is never part of PRODUCT_SPEC / productSpec: it is read only by the statements below, in
// 2000-byte hex chunks (the SQL RAW limit), through the same `DbExplorerSP.executeQuery` flow.

const MEDIA_LEN = 'DBMS_LOB.GETLENGTH(IMAGEM)';
export const PRODUCT_MEDIA_SIGNATURE_COLUMNS: readonly string[] = ['CODPROD', 'LEN', 'W0', 'W1', 'W2', 'W3', 'W4'];
export const PRODUCT_MEDIA_CHUNK_COLUMNS: readonly string[] = ['H'];
export const PRODUCT_MEDIA_LENGTH_COLUMNS: readonly string[] = ['LEN'];

/**
 * One batched, keyset-paged statement: same product WHERE as `productSpec(scope)`, plus the length and
 * five sampled 32-byte windows per row (offsets mirror `mediaSampleOffsets`). Only integers we validated
 * are interpolated. Never selects the BLOB itself.
 */
export function productMediaSignaturesSql(scope: ReadScope | undefined, afterCode: number, limit: number): string {
  const where = productSpec(scope).where ?? 'CODPROD > 0';
  const window = (offset: string) => `RAWTOHEX(DBMS_LOB.SUBSTR(IMAGEM, ${MEDIA_SAMPLE_BYTES}, ${offset}))`;
  const offsets = [
    '1',
    ...MEDIA_SAMPLE_PERCENTS.map((p) => `GREATEST(1, TRUNC(${MEDIA_LEN} * ${p} / 100))`),
    `GREATEST(1, ${MEDIA_LEN} - ${MEDIA_SAMPLE_BYTES - 1})`,
  ];
  const windows = offsets.map((offset, i) => `${window(offset)} AS W${i}`);
  return (
    `SELECT CODPROD, ${MEDIA_LEN} AS LEN, ${windows.join(', ')} FROM TGFPRO` +
    ` WHERE ${where} AND CODPROD > ${afterCode} AND IMAGEM IS NOT NULL AND ${MEDIA_LEN} > 0` +
    ` ORDER BY CODPROD FETCH FIRST ${limit} ROWS ONLY`
  );
}

/** The proven chunk statement (F-54): `offset` is 1-based, `bytes` <= 2000. */
export function productMediaChunkSql(productCode: number, offset: number, bytes: number): string {
  return `SELECT RAWTOHEX(DBMS_LOB.SUBSTR(IMAGEM, ${bytes}, ${offset})) AS H FROM TGFPRO WHERE CODPROD = ${productCode}`;
}

/** Final length re-check after assembling the chunks (detects an image replaced while reading). */
export function productMediaLengthSql(productCode: number): string {
  return `SELECT ${MEDIA_LEN} AS LEN FROM TGFPRO WHERE CODPROD = ${productCode}`;
}

// ---- user photo (TSIUSU.FOTO) READ transport (owner item 1b) ---------------------------------------
// Same chunked, hex, SELECT-only flow as the product photo. The user code 0 (technical SUP user) is included
// (`CODUSU >= 0`), unlike DIRECTORY_USER_SPEC. The BLOB is never selected raw.

const USER_PHOTO_LEN = 'DBMS_LOB.GETLENGTH(FOTO)';
export const USER_PHOTO_SIGNATURE_COLUMNS: readonly string[] = ['CODUSU', 'LEN', 'W0', 'W1', 'W2', 'W3', 'W4'];
export const USER_PHOTO_CHUNK_COLUMNS: readonly string[] = ['H'];
export const USER_PHOTO_LENGTH_COLUMNS: readonly string[] = ['LEN'];

/** Keyset-paged: length and five sampled 32-byte windows per row (offsets mirror `mediaSampleOffsets`). Never selects the BLOB. */
export function userPhotoSignaturesSql(afterCode: number, limit: number): string {
  const window = (offset: string) => `RAWTOHEX(DBMS_LOB.SUBSTR(FOTO, ${MEDIA_SAMPLE_BYTES}, ${offset}))`;
  const offsets = [
    '1',
    ...MEDIA_SAMPLE_PERCENTS.map((p) => `GREATEST(1, TRUNC(${USER_PHOTO_LEN} * ${p} / 100))`),
    `GREATEST(1, ${USER_PHOTO_LEN} - ${MEDIA_SAMPLE_BYTES - 1})`,
  ];
  const windows = offsets.map((offset, i) => `${window(offset)} AS W${i}`);
  return (
    `SELECT CODUSU, ${USER_PHOTO_LEN} AS LEN, ${windows.join(', ')} FROM TSIUSU` +
    ` WHERE CODUSU >= 0 AND CODUSU > ${afterCode} AND FOTO IS NOT NULL AND ${USER_PHOTO_LEN} > 0` +
    ` ORDER BY CODUSU FETCH FIRST ${limit} ROWS ONLY`
  );
}

/** `offset` is 1-based, `bytes` <= 2000. */
export function userPhotoChunkSql(userCode: number, offset: number, bytes: number): string {
  return `SELECT RAWTOHEX(DBMS_LOB.SUBSTR(FOTO, ${bytes}, ${offset})) AS H FROM TSIUSU WHERE CODUSU = ${userCode}`;
}

export function userPhotoLengthSql(userCode: number): string {
  return `SELECT ${USER_PHOTO_LEN} AS LEN FROM TSIUSU WHERE CODUSU = ${userCode}`;
}

/**
 * TSICEP (Sandbox 2026-11-26: 4152 rows). PK CEP, 8 digits without hyphen; CODCID, CODBAI, CODEND link to the registry (0 = none).
 * Only the links are read; the INTERVALO column is not used. A row whose CEP is not 8 digits, or with no city, is discarded.
 */
export const POSTAL_CODE_SPEC: EntitySpec<PostalCodeEntry> = {
  entity: 'postalCodes',
  table: 'TSICEP',
  select: ['CEP', 'CODCID', 'CODBAI', 'CODEND'],
  columns: ['CEP', 'CODCID', 'CODBAI', 'CODEND'],
  // CEP is VARCHAR2(8): 31 of 4152 Sandbox rows have 7 digits, which breaks text order versus the numeric key.
  // The real PK is (CODCID, CODBAI, CODEND, CEP): 14 CEPs repeat in the Sandbox, so one row per CEP is read (the first by ROWID).
  where: "REGEXP_LIKE(CEP, '^[0-9]{8}$') AND ROWID = (SELECT MIN(T2.ROWID) FROM TSICEP T2 WHERE T2.CEP = TSICEP.CEP)",
  orderBy: 'CEP',
  map: (row) => {
    const cep = row.integerOrNull('CEP');
    if (cep === null || cep < 1 || cep > 99_999_999) return discardRow('postal code is not 8 digits');
    const cityCode = row.nullableInt('CODCID') ?? 0;
    if (cityCode < 1) return discardRow('postal code without a city');
    return { cep, cityCode, neighborhoodCode: Math.max(0, row.nullableInt('CODBAI') ?? 0), streetCode: Math.max(0, row.nullableInt('CODEND') ?? 0) };
  },
  keyOf: (entry) => [entry.cep],
};

/**
 * TGFMET, the native goal screen (Sandbox 2026-11-26: 47 rows, all CODVEND = 0, so no seller goal yet; no PK constraint). Only rows of a
 * seller (CODVEND > 0) are read; DTREF is the month (always day 01 in the Sandbox). Two aggregates per seller and month (PREVREC value,
 * QTDPREV quantity; both nullable FLOAT): the general line (CODPROD null or 0, TIPO 'G') and the per-product lines (TIPO 'P'). The domain
 * decides which one is the goal (general wins, never added to the products). Sandbox 2026-11-27: the 47 rows are all CODVEND = 0
 * with a product, so no seller goal exists yet.
 */
export const SELLER_GOAL_SPEC: EntitySpec<SellerGoal> = {
  entity: 'sellerGoals',
  table: 'TGFMET',
  select: [
    'CODVEND',
    "TO_CHAR(TRUNC(DTREF, 'MM'), 'YYYY-MM') AS MES",
    "CASE WHEN NVL(CODPROD, 0) = 0 THEN 'G' ELSE 'P' END AS TIPO",
    'NVL(SUM(PREVREC), 0) AS VLRMETA',
    'NVL(SUM(QTDPREV), 0) AS QTDMETA',
  ],
  columns: ['CODVEND', 'MES', 'TIPO', 'VLRMETA', 'QTDMETA'],
  where: 'CODVEND > 0',
  groupBy: "CODVEND, TO_CHAR(TRUNC(DTREF, 'MM'), 'YYYY-MM'), CASE WHEN NVL(CODPROD, 0) = 0 THEN 'G' ELSE 'P' END",
  orderBy: 'CODVEND, MES, TIPO',
  map: (row) => {
    const mes = row.text('MES');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return row.reject('MES', 'is not a YYYY-MM month');
    const tipo = row.text('TIPO');
    if (tipo !== 'G' && tipo !== 'P') return row.reject('TIPO', 'is not G or P');
    return {
      sellerCode: row.int('CODVEND'),
      month: mes,
      revenueTarget: row.decimal('VLRMETA'),
      quantityTarget: row.decimal('QTDMETA'),
      scope: tipo === 'G' ? 'general' : 'products',
    };
  },
  keyOf: (goal) => [goal.sellerCode, monthKey(goal.month), goal.scope === 'general' ? 0 : 1],
};

/**
 * Positivation mirror (RF-GOL-2, owner ruling 2026-11-27): one row per mobility ORDER (a TGFCAB of TIPMOV 'P' whose TOP has
 * TGFTOP.AD_MOBILIDADE = 'S') that has a billed child sale note (TGFVAR.NUNOTAORIG -> NUNOTA; child TIPMOV 'V' or 'L', not
 * cancelled), placed in the month of the child's billing date (DTFATUR, DTNEG when empty) inside the last 12 months. Customer and
 * seller are the ORDER's. Sandbox 2026-11-27: TGFCAB has CANCELADO CHAR, STATUSNOTA, TIPMOV, DTFATUR, DTNEG; TGFVAR has NUNOTA and
 * NUNOTAORIG (112 order x child pairs for the four mobility TOPs, 4640 item rows, so the group by removes the duplicates); the order and
 * its child always share CODPARC (4066 pairs, 0 differences). A month without a billed note yields no row (positivation 0, not "no data").
 */
export const POSITIVATION_ORDER_SPEC: EntitySpec<PositivationOrder> = {
  entity: 'positivationOrders',
  table: 'TGFCAB P INNER JOIN TGFVAR V ON V.NUNOTAORIG = P.NUNOTA INNER JOIN TGFCAB F ON F.NUNOTA = V.NUNOTA',
  select: ['P.CODPARC AS CODPARC', 'NVL(P.CODVEND, 0) AS CODVEND', "TO_CHAR(NVL(F.DTFATUR, F.DTNEG), 'YYYY-MM') AS MES", 'P.NUNOTA AS NUNOTA'],
  columns: ['CODPARC', 'CODVEND', 'MES', 'NUNOTA'],
  where: [
    'P.CODPARC > 0',
    "P.TIPMOV = 'P'",
    "P.CODTIPOPER IN (SELECT T.CODTIPOPER FROM TGFTOP T WHERE T.AD_MOBILIDADE = 'S')",
    "F.TIPMOV IN ('V', 'L')",
    "NVL(F.CANCELADO, 'N') <> 'S'",
    "NVL(F.DTFATUR, F.DTNEG) >= TRUNC(ADD_MONTHS(SYSDATE, -11), 'MM')",
  ].join(' AND '),
  groupBy: "P.CODPARC, NVL(P.CODVEND, 0), TO_CHAR(NVL(F.DTFATUR, F.DTNEG), 'YYYY-MM'), P.NUNOTA",
  orderBy: 'CODPARC, NUNOTA, MES',
  map: (row) => {
    const mes = row.text('MES');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return row.reject('MES', 'is not a YYYY-MM month');
    return { customerCode: row.int('CODPARC'), sellerCode: row.int('CODVEND'), month: mes, orderNumber: row.int('NUNOTA') };
  },
  keyOf: (order) => [order.customerCode, order.orderNumber, monthKey(order.month)],
};

/**
 * Sale-order totals (owner ruling 2026-12-02): the REALIZED value of a seller in a month is the sum of the orders (TGFCAB TIPMOV 'P')
 * of the configured order TOPs, by negotiation date (DTNEG) and by the order's seller, from any origin, billed or not, not cancelled.
 * The TOPs come from configuration; the mobility flag is checked here (`TGFTOP.AD_MOBILIDADE = 'S'`), so an operation that loses
 * mobility leaves the sum without any screen change. Every interpolated value comes from `validateSaleOrderConfig`. NEEDS VALIDATION
 * in production at the first read: that VLRNOTA of an order holds its total (compare with the sales screen).
 */
export function saleOrderTotalsSpec(config: ValidatedSaleOrderConfig): EntitySpec<SaleOrderTotal> {
  const month = "TO_CHAR(DTNEG, 'YYYY-MM')";
  return {
    entity: 'saleOrderTotals',
    table: 'TGFCAB',
    select: ['NVL(CODVEND, 0) AS CODVEND', `${month} AS MES`, 'COUNT(*) AS QTDPEDIDOS', 'SUM(NVL(VLRNOTA, 0)) AS VLRTOTAL'],
    columns: ['CODVEND', 'MES', 'QTDPEDIDOS', 'VLRTOTAL'],
    where: [
      "TIPMOV = 'P'",
      "NVL(CANCELADO, 'N') <> 'S'",
      `CODTIPOPER IN (${config.topCodes.join(', ')})`,
      "CODTIPOPER IN (SELECT T.CODTIPOPER FROM TGFTOP T WHERE T.AD_MOBILIDADE = 'S')",
      `DTNEG >= TO_DATE('${config.since}', 'YYYY-MM-DD')`,
    ].join(' AND '),
    groupBy: `NVL(CODVEND, 0), ${month}`,
    orderBy: 'CODVEND, MES',
    map: (row) => {
      const mes = row.text('MES');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return row.reject('MES', 'is not a YYYY-MM month');
      return {
        sellerCode: row.int('CODVEND'),
        month: mes,
        orderCount: row.int('QTDPEDIDOS'),
        totalAmount: row.nullableDecimal('VLRTOTAL') ?? '0',
      };
    },
    keyOf: (r) => [r.sellerCode, monthKey(r.month)],
  };
}

/**
 * External orders (header and items): mobility orders of any origin, not cancelled, negotiated since a validated day. Only columns
 * already used by other validated reads (TGFCAB, TGFITE, TGFPRO, TGFTOP.AD_MOBILIDADE); the order situation map stays with
 * `readOrderStageFacts`. `since` comes from `validateExternalOrderSince` (the only value interpolated).
 */
function externalOrderWhere(since: string): string {
  return [
    "C.TIPMOV = 'P'",
    "NVL(C.CANCELADO, 'N') <> 'S'",
    'C.CODPARC > 0',
    "C.CODTIPOPER IN (SELECT T.CODTIPOPER FROM TGFTOP T WHERE T.AD_MOBILIDADE = 'S')",
    `C.DTNEG >= TO_DATE('${since}', 'YYYY-MM-DD')`,
  ].join(' AND ');
}

/** A code the ERP leaves empty or at zero means "none". */
const positiveOrNull = (value: number | null): number | null => (value !== null && value > 0 ? value : null);

export function externalOrderSpec(since: string): EntitySpec<ExternalOrder> {
  return {
    entity: 'externalOrders',
    table: 'TGFCAB C LEFT JOIN TGFPAR T ON T.CODPARC = C.CODPARCTRANSP AND C.CODPARCTRANSP > 0',
    select: [
      'C.NUNOTA AS NUNOTA',
      'C.CODPARC AS CODPARC',
      'NVL(C.CODVEND, 0) AS CODVEND',
      'C.CODTIPOPER AS CODTIPOPER',
      "TO_CHAR(C.DTNEG, 'YYYY-MM-DD') AS DTNEG",
      'NVL(C.VLRNOTA, 0) AS VLRNOTA',
      'C.VLRIPI AS VLRIPI',
      'C.CODTIPVENDA AS CODTIPVENDA',
      "TO_CHAR(C.DTALTER, 'YYYY-MM-DD HH24:MI:SS') AS DTALTER",
      'C.VLRFRETE AS VLRFRETE',
      'C.CIF_FOB AS CIF_FOB',
      'T.CODPARC AS CODTRANSP',
      'T.NOMEPARC AS NOMETRANSP',
      'SUBSTR(C.OBSERVACAO, 1, 2000) AS OBSERVACAO',
      'C.CODEMP AS CODEMP',
      'C.ORDEMCARGA AS ORDEMCARGA',
    ],
    columns: ['NUNOTA', 'CODPARC', 'CODVEND', 'CODTIPOPER', 'DTNEG', 'VLRNOTA', 'VLRIPI', 'CODTIPVENDA', 'DTALTER', 'VLRFRETE', 'CIF_FOB', 'CODTRANSP', 'NOMETRANSP', 'OBSERVACAO', 'CODEMP', 'ORDEMCARGA'],
    where: externalOrderWhere(since),
    orderBy: 'NUNOTA',
    map: (row) => {
      const negotiatedAt = row.text('DTNEG');
      if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(negotiatedAt)) return row.reject('DTNEG', 'is not a YYYY-MM-DD date');
      const seller = row.int('CODVEND');
      const negotiation = row.nullableInt('CODTIPVENDA');
      // Same reading as the order stage pass: the ERP database clock is Brasília time (F-39).
      const changed = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(row.nullableText('DTALTER') ?? '');
      return {
        erpNumber: row.int('NUNOTA'),
        customerCode: row.int('CODPARC'),
        sellerCode: seller > 0 ? seller : null,
        topCode: row.int('CODTIPOPER'),
        negotiatedAt,
        totalAmount: row.nullableDecimal('VLRNOTA') ?? '0',
        ipiAmount: row.nullableDecimal('VLRIPI'),
        negotiationTypeCode: negotiation !== null && negotiation > 0 ? negotiation : null,
        changedAt: changed === null ? null : `${changed[1]}T${changed[2]}-03:00`,
        freightAmount: row.nullableDecimal('VLRFRETE'),
        // The same codes the Force writes: C, F, S.
        freightType: ({ C: 'CIF', F: 'FOB', S: 'SEM_FRETE' } as const)[row.nullableText('CIF_FOB') as 'C' | 'F' | 'S'] ?? null,
        carrierCode: row.nullableInt('CODTRANSP'),
        carrierName: row.nullableText('NOMETRANSP'),
        notes: row.nullableText('OBSERVACAO'),
        companyCode: positiveOrNull(row.nullableInt('CODEMP')),
        loadOrder: positiveOrNull(row.nullableInt('ORDEMCARGA')),
      };
    },
    keyOf: (order) => [order.erpNumber],
  };
}

export function externalOrderItemSpec(since: string): EntitySpec<ExternalOrderItem> {
  return {
    entity: 'externalOrderItems',
    table: 'TGFITE I INNER JOIN TGFCAB C ON C.NUNOTA = I.NUNOTA LEFT JOIN TGFPRO P ON P.CODPROD = I.CODPROD',
    select: [
      'I.NUNOTA AS NUNOTA',
      'I.SEQUENCIA AS SEQUENCIA',
      'I.CODPROD AS CODPROD',
      "NVL(P.DESCRPROD, '(sem descrição)') AS DESCRPROD",
      'NVL(I.CODVOL, P.CODVOL) AS CODVOL',
      'I.QTDNEG AS QTDNEG',
      'I.VLRUNIT AS VLRUNIT',
      'I.PERCDESC AS PERCDESC',
      'I.VLRTOT - NVL(I.VLRDESC, 0) AS VLRLIQ',
      'I.VLRIPI AS VLRIPI',
    ],
    columns: ['NUNOTA', 'SEQUENCIA', 'CODPROD', 'DESCRPROD', 'CODVOL', 'QTDNEG', 'VLRUNIT', 'PERCDESC', 'VLRLIQ', 'VLRIPI'],
    where: externalOrderWhere(since),
    orderBy: 'I.NUNOTA, I.SEQUENCIA',
    map: (row) => {
      const quantity = row.nullableDecimal('QTDNEG');
      if (quantity === null || !(Number(quantity) > 0)) return discardRow('item without a positive quantity');
      return {
        erpNumber: row.int('NUNOTA'),
        lineNo: row.int('SEQUENCIA'),
        productCode: row.int('CODPROD'),
        description: row.nullableText('DESCRPROD') ?? '(sem descrição)',
        unit: row.nullableText('CODVOL'),
        quantity,
        unitPrice: row.nullableDecimal('VLRUNIT'),
        discountPercent: row.nullableDecimal('PERCDESC'),
        lineTotal: row.nullableDecimal('VLRLIQ'),
        ipiAmount: row.nullableDecimal('VLRIPI'),
      };
    },
    keyOf: (item) => [item.erpNumber, item.lineNo],
  };
}

/**
 * AD_FORCECFG (Sandbox 2026-11-26: columns ID NUMBER(10) NOT NULL, DIASSEMSYNC NUMBER(10), CODTABPADRAO NUMBER(10); 0 rows).
 * The manager registers it inside the ERP; the Force only reads it. A null field = not filled in (the default applies).
 */
export const FORCE_CONFIG_SPEC: EntitySpec<ForceConfig> = {
  entity: 'forceConfig',
  table: 'AD_FORCECFG',
  select: ['ID', 'DIASSEMSYNC', 'CODTABPADRAO'],
  columns: ['ID', 'DIASSEMSYNC', 'CODTABPADRAO'],
  orderBy: 'ID',
  map: (row) => ({
    id: row.int('ID'),
    daysWithoutSync: row.nullableInt('DIASSEMSYNC'),
    defaultPriceTableCode: row.nullableInt('CODTABPADRAO'),
  }),
  keyOf: (config) => [config.id],
};

/**
 * AD_FORCELIMDESC (Sandbox 2026-11-26: ID, SEQ NOT NULL; CODVEND, CODGRUPOPROD, CODPROD NUMBER(10); DESCMAX FLOAT; 0 rows).
 * One discount rule per row. A row without a seller, without a percentage in 0..100, or with neither product nor group is discarded.
 */
export const FORCE_DISCOUNT_LIMIT_SPEC: EntitySpec<ForceDiscountLimit> = {
  entity: 'forceDiscountLimits',
  table: 'AD_FORCELIMDESC',
  select: ['ID', 'SEQ', 'CODVEND', 'CODGRUPOPROD', 'CODPROD', 'DESCMAX'],
  columns: ['ID', 'SEQ', 'CODVEND', 'CODGRUPOPROD', 'CODPROD', 'DESCMAX'],
  orderBy: 'ID, SEQ',
  map: (row) => {
    const sellerCode = row.nullableInt('CODVEND');
    if (sellerCode === null || sellerCode < 1) return discardRow('discount rule without a seller');
    const productCode = row.nullableInt('CODPROD');
    const groupCode = row.nullableInt('CODGRUPOPROD');
    const hasProduct = productCode !== null && productCode > 0;
    const hasGroup = groupCode !== null && groupCode > 0;
    if (!hasProduct && !hasGroup) return discardRow('discount rule without product or group');
    const percent = maxDiscountField(row.nullableDecimal('DESCMAX')).maxDiscountPercent;
    if (percent === undefined) return discardRow('discount rule without a valid percentage');
    return {
      configId: row.int('ID'),
      seq: row.int('SEQ'),
      sellerCode,
      groupCode: hasGroup ? groupCode : null,
      productCode: hasProduct ? productCode : null,
      percent,
    };
  },
  keyOf: (limit) => [limit.configId, limit.seq],
};
