import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateMinimumOrderRuleRequest,
  MinimumOrderRuleRecord,
  MinimumOrderSettings,
  MyMinimumOrderResponse,
  UpdateMinimumOrderActionRequest,
  UpdateMinimumOrderRuleRequest,
} from '@salesforce/contracts';
import { normalizeDecimalString, type MinimumOrderAction, type SellerMinimumOrderRule } from '@salesforce/domain';
import { AppError } from '../http/app-error.js';
import type { CurrentUser } from '../iam/current-user.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import { uuidv7 } from '../platform/ids.js';
import { CLOCK, type Clock } from '../platform/tokens.js';
import { ForceConfigRepository, type MinimumOrderRuleRow } from './force-config.repository.js';

function toRecord(row: MinimumOrderRuleRow): MinimumOrderRuleRecord {
  return {
    id: row.id,
    sellerCode: row.sellerCode,
    sellerName: row.sellerName,
    minimumValue: normalizeDecimalString(row.minimumValue),
    action: row.action,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Minimum order rules kept in the Force (owner 2026-12-10): one per seller, or "Todos os representantes" (seller 0). */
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

  negotiationAction(): Promise<MinimumOrderAction> {
    return this.repo.negotiationMinimumAction();
  }

  async mine(user: CurrentUser): Promise<MyMinimumOrderResponse> {
    const negotiationAction = await this.negotiationAction();
    if (user.role !== 'seller') return { negotiationAction, rule: null };
    return { negotiationAction, rule: await this.ruleOf(user.sellerCodes[0] ?? null) };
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
    if (body.sellerCode > 0 && !(await this.repo.sellerExists(body.sellerCode))) {
      throw new AppError('validation_failed', { details: { issues: [{ path: 'sellerCode', code: 'seller_not_found', message: 'Representante não encontrado.' }] } });
    }
    const id = uuidv7();
    const now = this.clock();
    await this.repo.transaction(async (tx) => {
      const created = await this.repo.insertMinimumOrderRule({ id, ...body }, actor.accountId, now, tx);
      if (!created) throw new AppError('conflict', { message: 'Este representante já tem uma regra de pedido mínimo.' });
      await this.record(actor.accountId, { change: 'created', ruleId: id, sellerCode: body.sellerCode, minimumValue: body.minimumValue, minimumAction: body.action }, tx);
    });
    return this.require(id);
  }

  async update(actor: { readonly accountId: string }, id: string, body: UpdateMinimumOrderRuleRequest): Promise<MinimumOrderRuleRecord> {
    const now = this.clock();
    await this.repo.transaction(async (tx) => {
      const [before] = await this.repo.minimumOrderRules({ id }, tx);
      if (before === undefined) throw new AppError('not_found');
      await this.repo.updateMinimumOrderRule(id, body, actor.accountId, now, tx);
      await this.record(actor.accountId, { change: 'updated', ruleId: id, sellerCode: before.sellerCode, minimumValue: body.minimumValue, minimumAction: body.action, previousMinimumValue: normalizeDecimalString(before.minimumValue), previousMinimumAction: before.action }, tx);
    });
    return this.require(id);
  }

  async remove(actor: { readonly accountId: string }, id: string): Promise<void> {
    await this.repo.transaction(async (tx) => {
      const [before] = await this.repo.minimumOrderRules({ id }, tx);
      if (before === undefined) throw new AppError('not_found');
      await this.repo.deleteMinimumOrderRule(id, tx);
      await this.record(actor.accountId, { change: 'deleted', ruleId: id, sellerCode: before.sellerCode, previousMinimumValue: normalizeDecimalString(before.minimumValue), previousMinimumAction: before.action }, tx);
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
