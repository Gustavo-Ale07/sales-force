import type {
  ConfigQueryResult,
  ConfigScalar,
  ConfigurationFacts,
  ConfigQuerySource,
} from '@salesforce/sankhya';
import { isQuoteGroupName } from '@salesforce/sankhya';
import { evaluateMobilityGuard, mobilityTally } from '@salesforce/domain';
import type { ConfigurationProvenanceEntry, InstallationConfiguration, OrderStatusDisplay } from '@salesforce/domain';
import { PermanentJobError } from '../worker/job-contract.js';
import { canonicalJson } from './configuration-hash.js';

/**
 * Overlay of the Sankhya-side Vidya configuration on the base file (CFG-8, U-10-a..d, U-11; Part 2 D2/D3).
 *
 *   snapshot = base (+) facts
 *
 * PURE: no I/O, no clock (the facts carry `readAt`). Rules, exactly:
 * - a bridge key read successfully from Sankhya overrides the base; a NULL cell is "not read" and keeps the base
 *   (never `false`); a rule whose precondition fails keeps the base and adds a warning;
 * - base-only keys (topAllowlist, negotiationTypeExclusions, fallbackTableCode, ...) are never written;
 * - `financial.showFinancialArea` follows UTILFINANC (D-I, the read-only financial area exists); `showCreditLimit` (OCLTLIMCRED) is reported only;
 * - nothing here reads a credential: the facts contain none (the gateway queries never name such columns).
 * The caller validates the result with the contracts schema (which embeds the domain consistency rules).
 */

export class ConfigurationOverlayError extends PermanentJobError {
  constructor(
    readonly code: 'query_not_ok' | 'general_parameters_row',
    message: string,
  ) {
    super(message);
    this.name = 'ConfigurationOverlayError';
  }
}

export interface OverlayEntry {
  readonly key: string;
  readonly previous: unknown;
  readonly next: unknown;
  /** `TABLE.COLUMN` the value was read from. */
  readonly origin: string;
  readonly changed: boolean;
}

export interface OverlayWarning {
  readonly code: string;
  readonly key: string;
  readonly message: string;
}

export interface OverlayInformational {
  /** Q8: distribution of `TGFPRO.AD_MOBILIDADE` (decides nothing today). */
  readonly productMobility: readonly { readonly mobile: boolean | null; readonly count: number }[];
  /** Q1 UTILFINANC: applied to `financial.showFinancialArea` (D-I) and also reported here. */
  readonly usesFinancial: boolean | null;
  /** Q1 OCLTLIMCRED: reported, NOT applied to `customers.creditFeatures.showCreditLimit` (owner 2026-11-03). */
  readonly hidesCreditLimit: boolean | null;
  /** Q1 parameters that have no feature in Sales Force yet (read, reported, not applied). */
  readonly parametersWithoutFeature: Readonly<Record<string, ConfigScalar>>;
}

/** Counts and final codes (no descriptions) of the two scope lists, for the sync report (F5). */
export interface OverlayScopeSummary {
  readonly negotiationTypes: {
    readonly read: number;
    readonly inactive: number;
    readonly excludedByBase: number;
    readonly result: number;
    readonly codes: readonly number[];
  };
  readonly eligibleOrderTops: {
    readonly read: number;
    readonly notOrderTops: number;
    readonly outsideAllowlist: number;
    readonly result: number;
    readonly codes: readonly number[];
  };
  /** Full tally per criterion, server logs only (never sent to a client): S = shown, N / blank = hidden by AD_MOBILIDADE. */
  readonly mobilityCriteria: {
    readonly tops: MobilityCriteriaCount;
    readonly negotiationTypes: MobilityCriteriaCount;
  };
}

export interface MobilityCriteriaCount {
  readonly total: number;
  readonly mobilityS: number;
  readonly mobilityN: number;
  readonly mobilityBlank: number;
  readonly keptPrevious: boolean;
}

const criteriaOf = (flags: readonly (boolean | null | undefined)[], keptPrevious: boolean): MobilityCriteriaCount => ({
  total: flags.length,
  mobilityS: flags.filter((flag) => flag === true).length,
  mobilityN: flags.filter((flag) => flag === false).length,
  mobilityBlank: flags.filter((flag) => flag === null || flag === undefined).length,
  keptPrevious,
});

/** Owner ruling 2026-11-13: how many TOPs / negotiation types AD_MOBILIDADE shows and hides, and whether the anti-empty guard kept the previous values. */
export interface OverlayMobilityCount {
  readonly kind: 'tops' | 'negotiationTypes';
  readonly visible: number;
  readonly hidden: number;
  readonly keptPrevious: boolean;
}

export interface OverlayResult {
  readonly mobility: readonly OverlayMobilityCount[];
  readonly snapshot: InstallationConfiguration;
  readonly entries: readonly OverlayEntry[];
  readonly warnings: readonly OverlayWarning[];
  readonly informational: OverlayInformational;
  readonly scopeSummary: OverlayScopeSummary;
}

/** Keys owned by Force only (the base file); listed in the provenance as `{ source: 'base' }` when present. */
const BASE_ONLY_KEYS = [
  'general.appMinimumVersion',
  'sales.topAllowlist',
  'sales.negotiationTypeExclusions',
  'pricing.fallbackTableCode',
  'customers.creditFeatures.showCreditLimit',
] as const;

type Draft = Record<string, unknown>;

function getPath(root: unknown, path: string): unknown {
  let cursor: unknown = root;
  for (const part of path.split('.')) {
    if (typeof cursor !== 'object' || cursor === null) return undefined;
    cursor = (cursor as Draft)[part];
  }
  return cursor;
}

function setPath(root: Draft, path: string, value: unknown): void {
  const parts = path.split('.');
  let cursor = root;
  for (const part of parts.slice(0, -1)) {
    const next = cursor[part];
    if (typeof next !== 'object' || next === null) cursor[part] = {};
    cursor = cursor[part] as Draft;
  }
  cursor[parts[parts.length - 1] as string] = value;
}

function rowsOf<T>(result: ConfigQueryResult<T>, id: string): readonly T[] {
  if (!result.ok) {
    throw new ConfigurationOverlayError('query_not_ok', `Configuration read ${id} failed; nothing was applied.`);
  }
  return result.rows;
}

const sortedUnique = (values: Iterable<number>): number[] => [...new Set(values)].sort((a, b) => a - b);

export function overlayConfigurationFacts(input: {
  readonly base: InstallationConfiguration;
  readonly facts: ConfigurationFacts;
  /** The configuration in force: the anti-empty guard keeps its TOP / negotiation values (the base when absent). */
  readonly previous?: InstallationConfiguration;
}): OverlayResult {
  const { base, facts } = input;
  const previousDraft = (input.previous ?? base) as unknown as Draft;
  const draft = structuredClone(base) as unknown as Draft;
  const entries: OverlayEntry[] = [];
  const warnings: OverlayWarning[] = [];
  const provenance: Record<string, ConfigurationProvenanceEntry> = {};

  const q1Rows = rowsOf(facts.q1GeneralParameters, 'Q1');
  if (q1Rows.length !== 1) {
    throw new ConfigurationOverlayError('general_parameters_row', 'Configuration read Q1 must return exactly one row; nothing was applied.');
  }
  const q1 = q1Rows[0] as (typeof q1Rows)[number];
  const companies = rowsOf(facts.q2Companies, 'Q2');
  const allTops = rowsOf(facts.q3EnabledTops, 'Q3');
  // Owner ruling 2026-11-13: only AD_MOBILIDADE = 'S' shows; N and NULL hide. The anti-empty guard decides on the counts.
  const topTally = mobilityTally(allTops.map((top) => top.mobile));
  const topGuard = evaluateMobilityGuard(topTally);
  const tops = allTops.filter((top) => top.mobile === true);
  const groups = rowsOf(facts.q4TopGroups, 'Q4');
  const allNegotiation = rowsOf(facts.q5NegotiationTypes, 'Q5');
  const negotiationTally = mobilityTally(allNegotiation.map((row) => row.mobile));
  const negotiationGuard = evaluateMobilityGuard(negotiationTally);
  const negotiation = allNegotiation.filter((row) => row.mobile === true);
  const priceTables = rowsOf(facts.q6PriceTables, 'Q6');
  const statuses = rowsOf(facts.q7OrderStatuses, 'Q7');
  const q8 = rowsOf(facts.q8ProductMobility, 'Q8');

  const warn = (code: string, key: string, message: string): void => {
    warnings.push({ code, key, message });
  };

  const fromQuery = (source: ConfigQuerySource, table: string, column: string) => ({
    table,
    column,
    origin: `${table}.${column}`,
    ...(source.filter === undefined ? {} : { filter: source.filter }),
  });
  type Origin = ReturnType<typeof fromQuery>;

  const apply = (key: string, origin: Origin, next: unknown): void => {
    const previous = getPath(draft, key);
    setPath(draft, key, next);
    entries.push({
      key,
      previous: previous === undefined ? null : previous,
      next,
      origin: origin.origin,
      changed: canonicalJson(previous ?? null) !== canonicalJson(next),
    });
    provenance[key] = {
      table: origin.table,
      column: origin.column,
      ...(origin.filter === undefined ? {} : { filter: origin.filter }),
      readAt: facts.readAt,
    };
  };

  for (const column of q1.missingColumns ?? []) {
    warn('column_missing', `AD_TVDYCFGFRC.${column}`, `AD_TVDYCFGFRC.${column} does not exist in this ERP schema; it is not read.`);
  }
  const q1Origin = (column: string): Origin => fromQuery(facts.q1GeneralParameters.source, 'AD_TVDYCFGFRC', column);
  const q2Source = facts.q2Companies.source;
  const q3Source = facts.q3EnabledTops.source;

  // ---- companies (Q2) -------------------------------------------------------------------------------------------
  const flagged = companies.filter((company) => company.mobile !== null);
  const enabledCompanies = sortedUnique(companies.filter((c) => c.mobile === true).map((c) => c.companyCode));
  if (flagged.length === 0) {
    warn('companies_not_read', 'general.enabledCompanyCodes', 'TSIEMP.AD_MOBILIDADE is empty for every company; the base list is kept.');
  } else if (enabledCompanies.length === 0) {
    warn('no_company_enabled', 'general.enabledCompanyCodes', 'No company is enabled in Sankhya; the base list is kept.');
  } else {
    apply('general.enabledCompanyCodes', fromQuery(q2Source, 'TSIEMP', 'AD_MOBILIDADE'), enabledCompanies);
    if (enabledCompanies.length === 1) {
      apply('general.defaultCompanyCode', fromQuery(q2Source, 'TSIEMP', 'AD_MOBILIDADE'), enabledCompanies[0]);
    } else {
      warn('several_companies_enabled', 'general.defaultCompanyCode', 'More than one company is enabled in Sankhya; the base default company is kept.');
    }
  }

  // ---- default order TOP (Q2 x Q3) ------------------------------------------------------------------------------
  const defaultCompanyCode = getPath(draft, 'general.defaultCompanyCode');
  const defaultCompany = companies.find((company) => company.companyCode === defaultCompanyCode);
  const enabledTopCodes = new Set(tops.map((top) => top.topCode));
  if (topGuard.keepPrevious) {
    for (const key of ['sales.orderTopCode', 'sales.eligibleOrderTopCodes', 'sales.skipConfirmationTopCodes']) {
      const kept = getPath(previousDraft, key);
      if (kept !== undefined) setPath(draft, key, structuredClone(kept));
    }
    warn(
      'mobility_guard_tops',
      'sales.eligibleOrderTopCodes',
      `AD_MOBILIDADE would leave ${topTally.visible} of ${topTally.visible + topTally.hidden} TOPs visible (all hidden); the previous TOP lists were kept. Avise o TI: confira AD_MOBILIDADE nas TOPs.`,
    );
  } else if (defaultCompany === undefined || defaultCompany.defaultOrderTopCode === null) {
    warn('default_top_not_read', 'sales.orderTopCode', 'The default company has no default TOP in Sankhya; the base order TOP is kept.');
  } else if (!enabledTopCodes.has(defaultCompany.defaultOrderTopCode)) {
    warn(
      'default_top_not_enabled',
      'sales.orderTopCode',
      `Avise o TI: a TOP ${defaultCompany.defaultOrderTopCode} (padrão da empresa ${defaultCompany.companyCode}, TSIEMP.AD_CODTIPOPERPAD) não tem AD_MOBILIDADE = 'S' no Sankhya; a TOP de pedido da base foi mantida.`,
    );
  } else {
    apply('sales.orderTopCode', fromQuery(q2Source, 'TSIEMP', 'AD_CODTIPOPERPAD'), defaultCompany.defaultOrderTopCode);
  }

  // ---- eligible order TOPs (Q3 x allowlist) -------------------------------------------------------------------------
  const orderTops = sortedUnique(tops.filter((top) => top.movementType === 'P').map((top) => top.topCode));
  const allowlist = getPath(draft, 'sales.topAllowlist');
  let eligible = orderTops;
  if (Array.isArray(allowlist)) {
    const allowed = new Set(allowlist as number[]);
    eligible = orderTops.filter((code) => allowed.has(code));
    const notEnabled = sortedUnique((allowlist as number[]).filter((code) => !orderTops.includes(code)));
    if (notEnabled.length > 0) {
      warn('allowlist_top_not_enabled', 'sales.topAllowlist', `TOPs in the allowlist that are not enabled order TOPs in Sankhya were left out: ${notEnabled.join(', ')}.`);
    }
  }
  if (topGuard.keepPrevious) {
    // kept above
  } else if (eligible.length === 0) {
    warn('no_eligible_top', 'sales.eligibleOrderTopCodes', 'No enabled order TOP remains after the allowlist; the base list is kept.');
  } else {
    apply('sales.eligibleOrderTopCodes', fromQuery(q3Source, 'TGFTOP', 'AD_MOBILIDADE'), eligible);
  }
  // ---- TOP names (Q3, DESCROPER): the screens show the name, never the code (owner 2026-11-30) -----------------------
  if (topGuard.keepPrevious) {
    const kept = getPath(previousDraft, 'sales.topLabels');
    if (kept !== undefined) setPath(draft, 'sales.topLabels', structuredClone(kept));
  } else {
    const topLabels = tops
      .filter((top) => top.description !== null && top.description.trim() !== '')
      .map((top) => ({ code: top.topCode, label: (top.description ?? '').trim().slice(0, 200) }))
      .sort((a, b) => a.code - b.code);
    const withoutName = eligible.filter((code) => !topLabels.some((entry) => entry.code === code));
    if (withoutName.length > 0) {
      warn('top_name_missing', 'sales.topLabels', `TOPs without a description (DESCROPER) in Sankhya; a neutral name is shown: ${withoutName.join(', ')}.`);
    }
    if (topLabels.length > 0) apply('sales.topLabels', fromQuery(q3Source, 'TGFTOP', 'DESCROPER'), topLabels);
  }
  // ---- TOP rules (Q3, TGFTOP current version): the Force never decides by the TOP's name (owner 2026-12-01) -------------
  if (topGuard.keepPrevious) {
    const kept = getPath(previousDraft, 'sales.topRules');
    if (kept !== undefined) setPath(draft, 'sales.topRules', structuredClone(kept));
  } else {
    const topRules = tops
      .filter((top) => top.movementType === 'P' && eligible.includes(top.topCode))
      .map((top) => ({
        code: top.topCode,
        hasIpi: top.hasIpi,
        addsIpiToTotal: top.addsIpiToTotal,
        priceBase: top.priceBase === null ? null : top.priceBase.trim().slice(0, 10),
        bonus: top.bonus,
        quote: top.quote,
        sharedDifal: top.sharedDifal,
        alwaysRequiresRelease: top.alwaysRequiresRelease,
      }))
      .sort((a, b) => a.code - b.code);
    if (topRules.length > 0) apply('sales.topRules', fromQuery(q3Source, 'TGFTOP', 'TEMIPI'), topRules);
  }
  const eligibleSummary = {
    read: tops.length,
    notOrderTops: tops.length - tops.filter((top) => top.movementType === 'P').length,
    outsideAllowlist: orderTops.length - eligible.length,
    result: (getPath(draft, 'sales.eligibleOrderTopCodes') as number[] | undefined)?.length ?? 0,
    codes: [...((getPath(draft, 'sales.eligibleOrderTopCodes') as number[] | undefined) ?? [])],
  };

  // ---- quotation TOPs (Q4, group ORCAMENTO) -------------------------------------------------------------------
  const quoteTops = sortedUnique(groups.filter((row) => isQuoteGroupName(row.groupName)).map((row) => row.topCode));
  const q4Source = facts.q4TopGroups.source;
  if (quoteTops.length === 0) {
    warn('quote_group_missing', 'sales.quoteTopCodes', 'No Vidya group named ORCAMENTO was found; the base quotation keys are kept.');
  } else {
    const origin = fromQuery(q4Source, 'AD_TVDYGRUOP', 'NOME');
    apply('sales.quoteTopCodes', { ...origin, origin: 'AD_TVDYGRUOP.NOME, AD_TVDYTOPGRU.CODTIPOPER' }, quoteTops);
    if (quoteTops.length === 1) apply('sales.quotationTopCode', origin, quoteTops[0]);
    else warn('several_quote_tops', 'sales.quotationTopCode', 'The ORCAMENTO group has more than one TOP; the base quotation TOP is kept.');
  }

  // ---- skip-confirmation TOPs (Q3) ----------------------------------------------------------------------------
  if (topGuard.keepPrevious) {
    // kept above
  } else if (tops.length > 0 && tops.every((top) => top.skipConfirmation === null)) {
    warn('skip_confirmation_not_read', 'sales.skipConfirmationTopCodes', 'TGFTOP.AD_PULARCONFIRMACAO is empty for every enabled TOP; the base value is kept.');
  } else if (tops.length > 0) {
    apply(
      'sales.skipConfirmationTopCodes',
      fromQuery(q3Source, 'TGFTOP', 'AD_PULARCONFIRMACAO'),
      sortedUnique(tops.filter((top) => top.skipConfirmation === true).map((top) => top.topCode)),
    );
  }

  // ---- negotiation types (Q5 minus exclusions) --------------------------------------------------------------
  const exclusions = new Set<number>(
    Array.isArray(getPath(draft, 'sales.negotiationTypeExclusions')) ? (getPath(draft, 'sales.negotiationTypeExclusions') as number[]) : [],
  );
  const baseTypes = new Map(
    ((getPath(draft, 'sales.negotiationTypes') as { code: number; sellable?: boolean }[] | undefined) ?? []).map((type) => [type.code, type]),
  );
  const types = negotiation
    .filter((row) => row.active === true && !exclusions.has(row.code))
    .sort((a, b) => a.code - b.code)
    .map((row) => {
      const label = row.description?.trim();
      if (label === undefined || label === '') {
        warn('negotiation_label_missing', 'sales.negotiationTypes', `Negotiation type ${row.code} has no description in Sankhya; the code is used as label.`);
      }
      const sellable = baseTypes.get(row.code)?.sellable;
      return {
        code: row.code,
        label: label === undefined || label === '' ? String(row.code) : label,
        ...(sellable === undefined ? {} : { sellable }),
        ...(row.minimumValue && Number(row.minimumValue) > 0 ? { minimumOrderValue: row.minimumValue } : {}),
      };
    });
  const negotiationSummaryBase = {
    read: negotiation.length,
    inactive: negotiation.filter((row) => row.active !== true).length,
    excludedByBase: negotiation.filter((row) => row.active === true && exclusions.has(row.code)).length,
  };
  if (negotiationGuard.keepPrevious) {
    const kept = getPath(previousDraft, 'sales.negotiationTypes');
    if (kept !== undefined) setPath(draft, 'sales.negotiationTypes', structuredClone(kept));
    warn(
      'mobility_guard_negotiation_types',
      'sales.negotiationTypes',
      `AD_MOBILIDADE would leave ${negotiationTally.visible} of ${negotiationTally.visible + negotiationTally.hidden} negotiation types visible (all hidden); the previous list was kept. Avise o TI: confira AD_MOBILIDADE nos tipos de negociação.`,
    );
  } else if (types.length === 0) {
    warn('no_negotiation_type', 'sales.negotiationTypes', 'No active negotiation type is enabled in Sankhya; the base list is kept.');
  } else {
    apply('sales.negotiationTypes', fromQuery(facts.q5NegotiationTypes.source, 'TGFTPV', 'AD_MOBILIDADE'), types);
  }

  // ---- general parameters (Q1) --------------------------------------------------------------------------------
  if (q1.orderStockLocationCode !== null) apply('sales.orderStockLocationCode', q1Origin('CODLOCALPEDIDOS'), q1.orderStockLocationCode);
  if (q1.decimalQuantities !== null) apply('sales.orderBehavior.decimalQuantities', q1Origin('USADECQTD'), q1.decimalQuantities);
  if (q1.historyDays !== null) apply('customers.historyDays', q1Origin('DIASCONSULTAVENDAS'), q1.historyDays);
  if (q1.purchasedWindowDays !== null) apply('customers.purchasedWindowDays', q1Origin('QTDDIASPRODCOMPRADOS'), q1.purchasedWindowDays);
  // UTILFINANC drives the read-only financial area (D-I): read from Sankhya, it overrides the base `showFinancialArea` (NULL keeps the base).
  if (q1.usesFinancial !== null) apply('financial.showFinancialArea', q1Origin('UTILFINANC'), q1.usesFinancial);
  // OCLTLIMCRED is REPORTED only (owner 2026-11-03): `showCreditLimit` stays with the base file until the owner confirms it.
  if (q1.catalogReferenceTableCode !== null) apply('pricing.catalogReferenceTableCode', q1Origin('TABPADCSLTPROD'), q1.catalogReferenceTableCode);
  if (q1.alternativeTableCode !== null) {
    const existing = getPath(draft, 'pricing.alternativeTable');
    if (typeof existing !== 'object' || existing === null) {
      // The base has none: the table is recorded as an unvalidated, INACTIVE alternative (never a fallback).
      setPath(draft, 'pricing.alternativeTable', { tableCode: q1.alternativeTableCode, validation: 'needs_validation', active: false });
      entries.push({ key: 'pricing.alternativeTable.tableCode', previous: null, next: q1.alternativeTableCode, origin: 'AD_TVDYCFGFRC.CODTABALT', changed: true });
      provenance['pricing.alternativeTable.tableCode'] = {
        table: 'AD_TVDYCFGFRC',
        column: 'CODTABALT',
        ...(facts.q1GeneralParameters.source.filter === undefined ? {} : { filter: facts.q1GeneralParameters.source.filter }),
        readAt: facts.readAt,
      };
    } else {
      apply('pricing.alternativeTable.tableCode', q1Origin('CODTABALT'), q1.alternativeTableCode);
    }
  }

  // ---- price tables (Q6) ---------------------------------------------------------------------------------------
  const mobileTables = sortedUnique(priceTables.filter((table) => table.mobile === true).map((table) => table.tableCode));
  if (mobileTables.length === 0) {
    warn('no_mobile_price_table', 'pricing.mobilePriceTableCodes', 'No price table is enabled (AD_MOBILIDADE) in Sankhya; the base list is kept.');
  } else {
    apply('pricing.mobilePriceTableCodes', fromQuery(facts.q6PriceTables.source, 'TGFNTA', 'AD_MOBILIDADE'), mobileTables);
  }

  // ---- order status presentation (Q7) --------------------------------------------------------------------------
  // F4: only CODSTATUS and NOME are required. Colour absent/invalid = no colour; PERM* null = false; a flag that is
  // neither S nor N is read as false with a warning; DESCRICAO is optional. Only a row without code or name is dropped.
  const display: OrderStatusDisplay[] = [];
  const seenStatusCodes = new Set<number>();
  for (const status of statuses) {
    const label = status.name?.trim();
    if (status.code === null || label === undefined || label === '') {
      warn(
        'status_incomplete',
        'erp.orderStatusDisplay',
        `Order status ${status.code === null ? '(no CODSTATUS)' : status.code} has no ${status.code === null ? 'code' : 'name'} in Sankhya and was left out.`,
      );
      continue;
    }
    if (seenStatusCodes.has(status.code)) {
      warn('status_duplicate', 'erp.orderStatusDisplay', `Order status ${status.code} appears more than once in Sankhya; the first row is kept.`);
      continue;
    }
    seenStatusCodes.add(status.code);
    for (const column of status.invalidFlags ?? []) {
      warn('status_flag_invalid', 'erp.orderStatusDisplay', `Order status ${status.code}: ${column} is neither S nor N; it is read as false.`);
    }
    const rawColor = status.color?.trim().replace(/^#/, '') ?? '';
    display.push({
      code: String(status.code),
      label: label.slice(0, 200),
      ...(/^[0-9A-Fa-f]{6}$/.test(rawColor) ? { color: `#${rawColor}` } : {}),
      canEdit: status.canEdit === true,
      canDuplicate: status.canDuplicate === true,
      canDelete: status.canDelete === true,
    });
  }
  if (display.length === 0) {
    warn('no_order_status', 'erp.orderStatusDisplay', 'No usable order status was read; the base value is kept.');
  } else {
    apply('erp.orderStatusDisplay', fromQuery(facts.q7OrderStatuses.source, 'AD_TVDYFRCSTS', 'NOME'), display);
  }

  // ---- provenance of what was NOT read: the base file --------------------------------------------------------
  const bridgeKeys = [
    'general.enabledCompanyCodes',
    'general.defaultCompanyCode',
    'sales.orderTopCode',
    'sales.eligibleOrderTopCodes',
    'sales.quoteTopCodes',
    'sales.quotationTopCode',
    'sales.skipConfirmationTopCodes',
    'sales.negotiationTypes',
    'sales.orderStockLocationCode',
    'sales.orderBehavior.decimalQuantities',
    'pricing.mobilePriceTableCodes',
    'pricing.catalogReferenceTableCode',
    'pricing.alternativeTable.tableCode',
    'customers.historyDays',
    'customers.purchasedWindowDays',
    'erp.orderStatusDisplay',
  ];
  for (const key of [...bridgeKeys, ...BASE_ONLY_KEYS]) {
    if (provenance[key] === undefined && getPath(draft, key) !== undefined && getPath(draft, key) !== null) {
      provenance[key] = { source: 'base' };
    }
  }

  const parametersWithoutFeature: Record<string, ConfigScalar> = {};
  for (const [column, value] of Object.entries(q1.informational)) if (value !== null) parametersWithoutFeature[column] = value;

  draft['provenance'] = provenance;
  // The label is deterministic for a given base (it is part of the content hash); `syncedAt` is ignored by the hash.
  draft['source'] = {
    kind: 'sankhya',
    version: `sankhya-overlay:${base.source.version}`,
    syncedAt: facts.readAt,
    base: { kind: 'bootstrap-file', version: base.source.version },
  };
  return {
    mobility: [
      { kind: 'tops', ...topTally, keptPrevious: topGuard.keepPrevious },
      { kind: 'negotiationTypes', ...negotiationTally, keptPrevious: negotiationGuard.keepPrevious },
    ],
    snapshot: draft as unknown as InstallationConfiguration,
    entries,
    warnings,
    scopeSummary: {
      negotiationTypes: {
        ...negotiationSummaryBase,
        result: (getPath(draft, 'sales.negotiationTypes') as { code: number }[] | undefined)?.length ?? 0,
        codes: ((getPath(draft, 'sales.negotiationTypes') as { code: number }[] | undefined) ?? []).map((type) => type.code),
      },
      eligibleOrderTops: eligibleSummary,
      mobilityCriteria: {
        tops: criteriaOf(allTops.map((top) => top.mobile), topGuard.keepPrevious),
        negotiationTypes: criteriaOf(allNegotiation.map((row) => row.mobile), negotiationGuard.keepPrevious),
      },
    },
    informational: {
      productMobility: q8.map((row) => ({ mobile: row.mobile, count: row.count })),
      usesFinancial: q1.usesFinancial,
      hidesCreditLimit: q1.hidesCreditLimit,
      parametersWithoutFeature,
    },
  };
}
