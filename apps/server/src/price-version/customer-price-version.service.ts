import { Inject, Injectable } from '@nestjs/common';
import type {
  CustomerPriceVersion,
  PriceExceptionPricesQuery,
  PriceExceptionPricesResponse,
  PriceExceptionsResponse,
  PriceVersionOption,
  UpdateCustomerPriceVersionRequest,
} from '@salesforce/contracts';
import {
  brasiliaDateOf,
  findEffectiveVersion,
  isPriceVersionChoiceActive,
  isValidPriceVersionDate,
  normalizeDecimalString,
  priceVersionChoiceEndsAt,
  resolveCustomerPriceTable,
  resolvePriceVersion,
  type PriceTableVersion,
} from '@salesforce/domain';
import type { CustomerPriceVersionRow } from '@salesforce/db';
import { productFilterOf } from '../catalog/catalog.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { AppError } from '../http/app-error.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService } from '../iam/policy.service.js';
import { MirrorRepository } from '../mirror/mirror.repository.js';
import { CLOCK, type Clock } from '../platform/tokens.js';
import { CustomerPriceVersionRepository, type StoredPriceChoice } from './customer-price-version.repository.js';

/** `17/08/2026` from a Brasilia calendar day `2026-08-17`. */
function brDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  return `${day}/${month}/${year}`;
}

function toOption(version: PriceTableVersion, currentId: number | null): PriceVersionOption {
  const effectiveFromDate = brasiliaDateOf(version.effectiveFrom);
  return {
    versionId: version.versionId,
    effectiveFrom: version.effectiveFrom,
    effectiveFromDate,
    label: `Vigência ${brDate(effectiveFromDate)}`,
    current: version.versionId === currentId,
  };
}

/**
 * PRICEVER-1 (owner rule 2026-12-01). Manager and administrator choose, per customer, an older version of the customer's price
 * table until a date (end of that day, Brasilia). Force database only: nothing goes to the ERP. The role gate is the route policy
 * (`policy.ts`); the customer scope is the central one (404 outside it). The rules live in `@salesforce/domain`.
 */
@Injectable()
export class CustomerPriceVersionService {
  constructor(
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(MirrorRepository) private readonly mirror: MirrorRepository,
    @Inject(CustomerPriceVersionRepository) private readonly repo: CustomerPriceVersionRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async get(user: CurrentUser, customerCode: number): Promise<CustomerPriceVersion> {
    const { scope, configuration } = await this.policy.accessContext(user);
    const customer = await this.customers.requireForOrder(scope, customerCode);
    return this.view(customer.code, customer.priceTableCode, configuration, await this.repo.findWithAuthor(customer.code));
  }

  async update(user: CurrentUser, customerCode: number, body: UpdateCustomerPriceVersionRequest): Promise<CustomerPriceVersion> {
    const { scope, configuration } = await this.policy.accessContext(user);
    const customer = await this.customers.requireForOrder(scope, customerCode);
    const now = this.clock();
    const today = brasiliaDateOf(now.toISOString());
    const table = resolveCustomerPriceTable({ priceTableCode: customer.priceTableCode }, configuration);

    let next: { versionId: number; validUntil: string } | null = null;
    if (body.versionId !== null || body.validUntil !== null) {
      if (body.versionId === null || body.validUntil === null) {
        throw new AppError('validation_failed', { message: 'Informe a versão e a data de validade, ou deixe os dois vazios para voltar a Vigente.' });
      }
      if (!isValidPriceVersionDate(body.validUntil)) throw new AppError('validation_failed', { message: 'Data de validade inválida.' });
      if (body.validUntil < today) {
        throw new AppError('validation_failed', { message: 'A data de validade deve ser hoje ou uma data futura.' });
      }
      if (table.kind !== 'table') throw new AppError('validation_failed', { message: 'Este cliente não tem tabela de preço para escolher versão.' });
      const versions = await this.mirror.priceTableVersions(table.code);
      const chosen = versions.find((version) => version.versionId === body.versionId);
      if (chosen === undefined) {
        throw new AppError('validation_failed', { message: 'Esta versão não pertence à tabela de preço do cliente.' });
      }
      if (Date.parse(chosen.effectiveFrom) > now.getTime()) {
        throw new AppError('validation_failed', { message: 'Esta versão ainda não entrou em vigor.' });
      }
      next = { versionId: body.versionId, validUntil: body.validUntil };
    }

    const outcome = await this.repo.save(
      { customerCode: customer.code, next, expectedVersion: body.expectedVersion, actorAccountId: user.accountId, at: now },
      (tx, before, after) =>
        this.audit.record(
          {
            action: AUDIT_ACTIONS.customerPriceVersionChanged,
            actorAccountId: user.accountId,
            detail: {
              customerCode: customer.code,
              tableCode: table.kind === 'table' ? table.code : null,
              beforeVersionId: before?.priceTableVersionId ?? null,
              beforeValidUntil: before?.validUntil ?? null,
              afterVersionId: after?.priceTableVersionId ?? null,
              afterValidUntil: after?.validUntil ?? null,
            },
          },
          tx,
        ),
    );
    if (outcome.kind === 'conflict') throw new AppError('version_conflict');
    return this.view(customer.code, customer.priceTableCode, configuration, await this.repo.findWithAuthor(customer.code));
  }

  /** Active choices of customers inside the caller's scope (seller app, offline). No author, no history. */
  async listExceptions(user: CurrentUser): Promise<PriceExceptionsResponse> {
    const { scope, configuration } = await this.policy.accessContext(user);
    const now = this.clock();
    const active = await this.activeInScope(scope, configuration, now);
    return {
      items: active.map(({ row, tableCode }) => ({
        customerCode: row.customerCode,
        tableCode,
        versionId: row.priceTableVersionId,
        validUntil: row.validUntil,
        validUntilAt: priceVersionChoiceEndsAt(row.validUntil),
      })),
      serverTime: now.toISOString(),
    };
  }

  /** List prices of one chosen version, only when an active choice of a customer inside the caller's scope points to it. */
  async exceptionPrices(user: CurrentUser, versionId: number, query: PriceExceptionPricesQuery): Promise<PriceExceptionPricesResponse> {
    const context = await this.policy.accessContext(user);
    const now = this.clock();
    const active = await this.activeInScope(context.scope, context.configuration, now);
    const hit = active.find(({ row }) => row.priceTableVersionId === versionId);
    if (hit === undefined) throw new AppError('not_found');
    const [version] = await this.mirror.priceTableVersionsByIds([versionId]);
    if (version === undefined) throw new AppError('not_found');
    const { rows, total } = await this.mirror.listProducts(
      { ...productFilterOf(context.configuration), sellable: true, sort: 'code' },
      versionId,
      { page: query.page, pageSize: query.pageSize },
    );
    return {
      tableCode: hit.tableCode,
      versionId,
      effectiveFrom: version.effectiveFrom,
      items: rows.flatMap((row) => (row.unitPrice === null ? [] : [{ productCode: row.code, unitPrice: normalizeDecimalString(row.unitPrice) }])),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  private async activeInScope(
    scope: Parameters<MirrorRepository['customerTablesInScope']>[0],
    configuration: Parameters<typeof resolveCustomerPriceTable>[1],
    now: Date,
  ): Promise<{ row: CustomerPriceVersionRow; tableCode: number }[]> {
    const iso = now.toISOString();
    const candidates = (await this.repo.listNotExpired(brasiliaDateOf(iso))).filter((row) => isPriceVersionChoiceActive(row.validUntil, iso));
    if (candidates.length === 0) return [];
    const tables = await this.mirror.customerTablesInScope(
      scope,
      candidates.map((row) => row.customerCode),
    );
    const versions = new Map((await this.mirror.priceTableVersionsByIds(candidates.map((row) => row.priceTableVersionId))).map((v) => [v.versionId, v]));
    const result: { row: CustomerPriceVersionRow; tableCode: number }[] = [];
    for (const row of candidates) {
      if (!tables.has(row.customerCode)) continue;
      const table = resolveCustomerPriceTable({ priceTableCode: tables.get(row.customerCode) ?? null }, configuration);
      const version = versions.get(row.priceTableVersionId);
      // A choice of a version that is not (any more) of the customer's table has no effect: it is not delivered either.
      if (table.kind !== 'table' || version === undefined || version.tableCode !== table.code) continue;
      result.push({ row, tableCode: table.code });
    }
    return result;
  }

  private async view(
    customerCode: number,
    priceTableCode: number | null,
    configuration: Parameters<typeof resolveCustomerPriceTable>[1],
    stored: StoredPriceChoice | null,
  ): Promise<CustomerPriceVersion> {
    const now = this.clock();
    const iso = now.toISOString();
    const table = resolveCustomerPriceTable({ priceTableCode }, configuration);
    const tableCode = table.kind === 'table' ? table.code : null;
    const versions = tableCode === null ? [] : await this.mirror.priceTableVersions(tableCode);
    const current = tableCode === null ? null : findEffectiveVersion(tableCode, versions, iso);
    const options = versions
      .filter((version) => Date.parse(version.effectiveFrom) <= now.getTime())
      .sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom) || b.versionId - a.versionId)
      .map((version) => toOption(version, current?.versionId ?? null));
    const choice = stored === null ? null : { versionId: stored.priceTableVersionId, validUntil: stored.validUntil };
    const effective = tableCode === null ? { version: null, source: 'current' as const } : resolvePriceVersion({ tableCode, versions, choice, at: iso });
    return {
      customerCode,
      tableCode,
      tableName: tableCode === null ? null : await this.mirror.priceTableName(tableCode),
      options,
      selection:
        stored === null
          ? null
          : {
              versionId: stored.priceTableVersionId,
              validUntil: stored.validUntil,
              validUntilAt: priceVersionChoiceEndsAt(stored.validUntil),
              active: isPriceVersionChoiceActive(stored.validUntil, iso),
              version: stored.version,
              updatedAt: stored.updatedAt.toISOString(),
              updatedByName: stored.updatedByName,
            },
      effectiveVersionId: effective.version?.versionId ?? null,
      effectiveSource: effective.source,
    };
  }
}
