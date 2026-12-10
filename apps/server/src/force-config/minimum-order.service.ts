import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateMinimumOrderRuleRequest,
  MinimumOrderRuleRecord,
  MinimumOrderSettings,
  MyMinimumOrderResponse,
  UpdateMinimumOrderActionRequest,
  UpdateMinimumOrderRuleRequest,
} from '@salesforce/contracts';
import { normalizeDecimalString, placeRuleOf, type MinimumOrderAction, type PlaceMinimumOrderRule, type SellerMinimumOrderRule } from '@salesforce/domain';
import { AppError } from '../http/app-error.js';
import type { CurrentUser } from '../iam/current-user.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import { uuidv7 } from '../platform/ids.js';
import { CLOCK, type Clock } from '../platform/tokens.js';
import { ForceConfigRepository, type MinimumOrderRuleRow } from './force-config.repository.js';

function toRecord(row: MinimumOrderRuleRow): MinimumOrderRuleRecord {
  return {
    id: row.id,
    scope: row.scope,
    sellerCode: row.sellerCode,
    sellerName: row.sellerName,
    state: row.state,
    city: row.city,
    minimumValue: normalizeDecimalString(row.minimumValue),
    action: row.action,
    updatedAt: row.updatedAt.toISOString(),
  };
}

type Target = Pick<MinimumOrderRuleRow, 'scope' | 'sellerCode' | 'state' | 'city'>;

const DUPLICATE_MESSAGE = {
  seller: 'Este representante já tem uma regra de pedido mínimo.',
  state: 'Este estado já tem uma regra de pedido mínimo.',
  city: 'Esta cidade já tem uma regra de pedido mínimo.',
} as const;

/** Audit fields of whom a rule applies to. */
function describeTarget(target: Target): Record<string, string | number> {
  if (target.scope === 'seller') return { sellerCode: target.sellerCode ?? 0 };
  return { scope: target.scope, state: target.state ?? '', ...(target.city === null ? {} : { city: target.city }) };
}

/** Minimum order rules kept in the Force (owner 2026-12-10): per seller (0 = "Todos os representantes"), state or city. */
@Injectable()
export class MinimumOrderService {
  constructor(
    @Inject(ForceConfigRepository) private readonly repo: ForceConfigRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The seller's own rule, else the default one. */
  async ruleOf(sellerCode: number | null): Promise<SellerMinimumOrderRule | null> {
    const rows = await this.repo.minimumOrderRules({ sellerCodes: sellerCode === null ? [0] : [0, sellerCode] });
    const rule = rows.find((row) => row.sellerCode === sellerCode) ?? rows.find((row) => row.sellerCode === 0);
    return rule === undefined ? null : { minimumValue: normalizeDecimalString(rule.minimumValue), action: rule.action };
  }

  /** The rule of the customer's city, else of the state; null without either (or without such rules at all). */
  async placeRuleOfCustomer(customerCode: number): Promise<PlaceMinimumOrderRule | null> {
    const rules = await this.places();
    return rules.length === 0 ? null : placeRuleOf(rules, await this.repo.customerPlace(customerCode));
  }

  private async places(): Promise<PlaceMinimumOrderRule[]> {
    const rows = await this.repo.minimumOrderRules({ places: true });
    return rows.flatMap((row) => (row.state === null ? [] : [{ state: row.state, city: row.city, minimumValue: normalizeDecimalString(row.minimumValue), action: row.action }]));
  }

  negotiationAction(): Promise<MinimumOrderAction> {
    return this.repo.negotiationMinimumAction();
  }

  async mine(user: CurrentUser): Promise<MyMinimumOrderResponse> {
    const negotiationAction = await this.negotiationAction();
    if (user.role !== 'seller') return { negotiationAction, rule: null, places: [] };
    return { negotiationAction, rule: await this.ruleOf(user.sellerCodes[0] ?? null), places: await this.places() };
  }

  async settings(): Promise<MinimumOrderSettings> {
    return { negotiationAction: await this.negotiationAction(), items: (await this.repo.minimumOrderRules()).map(toRecord) };
  }

  async saveAction(actor: { readonly accountId: string }, body: UpdateMinimumOrderActionRequest): Promise<MinimumOrderSettings> {
    const now = this.clock();
    await this.repo.transaction(async (tx) => {
      const previous = await this.repo.negotiationMinimumAction(tx);
      await this.repo.saveNegotiationMinimumAction(body.negotiationAction, actor.accountId, now, tx);
      await this.audit.record(
        {
          action: AUDIT_ACTIONS.forceConfigChanged,
          actorAccountId: actor.accountId,
          detail: { negotiationMinimumAction: body.negotiationAction, previousNegotiationMinimumAction: previous },
        },
        tx,
      );
    });
    return this.settings();
  }

  async create(actor: { readonly accountId: string }, body: CreateMinimumOrderRuleRequest): Promise<MinimumOrderRuleRecord> {
    const target = await this.targetOf(body);
    const id = uuidv7();
    const now = this.clock();
    await this.repo.transaction(async (tx) => {
      const values = { id, ...target, minimumValue: body.minimumValue, action: body.action };
      const created = await this.repo.insertMinimumOrderRule(values, actor.accountId, now, tx);
      if (!created) throw new AppError('conflict', { message: DUPLICATE_MESSAGE[target.scope] });
      await this.record(actor.accountId, { change: 'created', ruleId: id, ...describeTarget(target), minimumValue: body.minimumValue, minimumAction: body.action }, tx);
    });
    return this.require(id);
  }

  /** Who the new rule applies to, checked against the mirrored sellers and cities. */
  private async targetOf(body: CreateMinimumOrderRuleRequest): Promise<Target> {
    const scope = body.scope ?? 'seller';
    const refuse = (path: string, code: string, message: string) => new AppError('validation_failed', { details: { issues: [{ path, code, message }] } });
    if (scope === 'seller') {
      if (body.sellerCode === undefined) throw refuse('sellerCode', 'required', 'Escolha o representante.');
      if (body.sellerCode > 0 && !(await this.repo.sellerExists(body.sellerCode))) throw refuse('sellerCode', 'seller_not_found', 'Representante não encontrado.');
      return { scope, sellerCode: body.sellerCode, state: null, city: null };
    }
    if (body.state === undefined) throw refuse('state', 'required', 'Escolha o estado.');
    if (scope === 'city' && body.city === undefined) throw refuse('city', 'required', 'Escolha a cidade.');
    const place = await this.repo.findPlace(body.state, scope === 'city' ? (body.city ?? null) : null);
    if (place === null) throw scope === 'city' ? refuse('city', 'city_not_found', 'Cidade não encontrada.') : refuse('state', 'state_not_found', 'Estado não encontrado.');
    return { scope, sellerCode: null, state: place.state, city: place.city };
  }

  async update(actor: { readonly accountId: string }, id: string, body: UpdateMinimumOrderRuleRequest): Promise<MinimumOrderRuleRecord> {
    const now = this.clock();
    await this.repo.transaction(async (tx) => {
      const [before] = await this.repo.minimumOrderRules({ id }, tx);
      if (before === undefined) throw new AppError('not_found');
      await this.repo.updateMinimumOrderRule(id, body, actor.accountId, now, tx);
      await this.record(actor.accountId, { change: 'updated', ruleId: id, ...describeTarget(before), minimumValue: body.minimumValue, minimumAction: body.action, previousMinimumValue: normalizeDecimalString(before.minimumValue), previousMinimumAction: before.action }, tx);
    });
    return this.require(id);
  }

  async remove(actor: { readonly accountId: string }, id: string): Promise<void> {
    await this.repo.transaction(async (tx) => {
      const [before] = await this.repo.minimumOrderRules({ id }, tx);
      if (before === undefined) throw new AppError('not_found');
      await this.repo.deleteMinimumOrderRule(id, tx);
      await this.record(actor.accountId, { change: 'deleted', ruleId: id, ...describeTarget(before), previousMinimumValue: normalizeDecimalString(before.minimumValue), previousMinimumAction: before.action }, tx);
    });
  }

  private async record(actorAccountId: string, detail: Record<string, string | number>, tx: Parameters<AuditService['record']>[1]): Promise<void> {
    await this.audit.record({ action: AUDIT_ACTIONS.forceConfigChanged, actorAccountId, detail }, tx);
  }

  private async require(id: string): Promise<MinimumOrderRuleRecord> {
    const [row] = await this.repo.minimumOrderRules({ id });
    if (row === undefined) throw new AppError('not_found');
    return toRecord(row);
  }
}
