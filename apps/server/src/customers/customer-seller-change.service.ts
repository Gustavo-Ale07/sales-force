import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { erpCustomer, erpSeller, integrationOutbox, type Database } from '@salesforce/db';
import type {
  ChangeCustomerSellerRequest,
  CustomerSellerChangeItem,
  CustomerSellerChangeResponse,
  UndoCustomerSellerChangeRequest,
} from '@salesforce/contracts';
import type { CustomerScope } from '@salesforce/domain';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AppError } from '../http/app-error.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService } from '../iam/policy.service.js';
import type { Executor } from '../orders/orders.repository.js';
import { uuidv7 } from '../platform/ids.js';
import { CLOCK, CUSTOMER_CONFIRM_WAIT, CUSTOMER_EDIT_ENABLED, DATABASE, type Clock, type CustomerConfirmWait } from '../platform/tokens.js';
import { customerRefused } from './customer-refusal.js';
import { CUSTOMER_UPDATE_AGGREGATE, CUSTOMER_UPDATE_OPERATION, reasonOfUpdate, updateRefusalText } from './customer-update-state.js';
import { CustomersService } from './customers.service.js';

/** Same advisory-lock namespace as the plain edit (`SFCU`): a seller swap and a phone edit of one customer never run at once. */
const UPDATE_LOCK_NAMESPACE = 0x53464355;

export interface CustomerSellerChangeResult {
  readonly response: CustomerSellerChangeResponse;
  /** 202 recorded (something still pending or just recorded), 200 replay or everything already confirmed. */
  readonly httpStatus: 200 | 202;
}

interface BatchRow {
  readonly aggregateId: string;
  readonly payload: unknown;
  readonly status: string;
  readonly nextAttemptAt: Date | null;
  readonly lastErrorMessage: string | null;
}

interface SwapPayload {
  readonly customerCode?: unknown;
  readonly accountId?: unknown;
  readonly requestHash?: unknown;
  readonly changes?: { readonly sellerCode?: unknown };
  readonly sellerSwap?: { readonly fromSellerCode?: unknown; readonly batchId?: unknown; readonly undoOf?: unknown };
}

const MESSAGES: Record<string, string> = {
  not_found: 'Cliente não encontrado.',
  same_seller: 'Este cliente já está com esse vendedor.',
  update_in_progress: 'Já existe uma alteração deste cliente em andamento.',
  seller_changed: 'O cliente mudou de vendedor depois desta troca.',
  not_undoable: 'Esta troca não pode ser desfeita para este cliente.',
};

/**
 * Item 7: a manager/admin moves customers to another seller. The Force writes nothing to the mirror here: each customer becomes a
 * `customer.update` outbox command (`changes.sellerCode`, TGFPAR.CODVEND) that the worker delivers with the SNK-4 reread, and the
 * mirror (hence the portfolio of both sellers, site and app) changes only when the ERP confirmed it. The API never calls the ERP.
 *
 * The audit row of the request carries who, when (row timestamp), batch and from/to seller codes; the worker adds the delivered row
 * with the same codes. Undo is a new swap back to the recorded previous seller, refused for any customer that changed hands again.
 */
@Injectable()
export class CustomerSellerChangeService {
  constructor(
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CUSTOMER_EDIT_ENABLED) private readonly enabled: boolean,
    @Inject(CUSTOMER_CONFIRM_WAIT) private readonly wait: CustomerConfirmWait,
  ) {}

  async change(user: CurrentUser, body: ChangeCustomerSellerRequest): Promise<CustomerSellerChangeResult> {
    this.requireEnabled();
    const scope = await this.policy.customerScope(user);
    const batchId = body.clientRequestId;
    const codes = [...body.customerCodes].sort((a, b) => a - b);
    const fingerprint = hash(['v1-seller', codes, body.sellerCode]);

    const replayed = await this.replay(user, batchId, fingerprint, 'change');
    if (replayed !== null) return replayed;

    if (!(await this.activeSellerExists(body.sellerCode))) {
      throw customerRefused({ sellerCode: 'Vendedor não encontrado ou inativo.' }, [{ path: 'sellerCode', code: 'seller_not_found' }]);
    }
    if (scope.kind === 'sellers' && !scope.sellerCodes.includes(body.sellerCode)) {
      throw customerRefused({ sellerCode: 'Vendedor fora da sua carteira.' }, [{ path: 'sellerCode', code: 'seller_out_of_scope' }]);
    }

    const skipped: CustomerSellerChangeItem[] = [];
    const at = this.clock();
    const requested = await this.db.transaction(async (tx) => {
      const recorded: number[] = [];
      for (const code of codes) {
        const row = await this.visibleCustomer(scope, code);
        if (row === null) {
          skipped.push(skippedItem(code, 0, body.sellerCode, 'not_found'));
          continue;
        }
        const from = row.sellerCode ?? 0;
        if (from === body.sellerCode) {
          skipped.push(skippedItem(code, from, body.sellerCode, 'same_seller'));
          continue;
        }
        await tx.execute(sql`select pg_advisory_xact_lock(${UPDATE_LOCK_NAMESPACE}::int, ${code}::int)`);
        if (await this.hasOpenUpdate(code, tx)) {
          skipped.push(skippedItem(code, from, body.sellerCode, 'update_in_progress'));
          continue;
        }
        await this.record(tx, { user, at, batchId, code, from, to: body.sellerCode, fingerprint, undoOf: null });
        recorded.push(code);
      }
      return recorded;
    });
    return this.answer(user, batchId, 'change', skipped, requested.length > 0);
  }

  async undo(user: CurrentUser, batchId: string, body: UndoCustomerSellerChangeRequest): Promise<CustomerSellerChangeResult> {
    this.requireEnabled();
    const scope = await this.policy.customerScope(user);
    const undoBatchId = body.clientRequestId;
    const wanted = body.customerCodes === undefined ? null : [...body.customerCodes].sort((a, b) => a - b);
    const fingerprint = hash(['v1-seller-undo', batchId, wanted]);

    const replayed = await this.replay(user, undoBatchId, fingerprint, 'undo');
    if (replayed !== null) return replayed;

    const original = (await this.batchRows(batchId)).filter((row) => (row.payload as SwapPayload).accountId === user.accountId);
    if (original.length === 0) throw new AppError('not_found');
    const byCode = new Map<number, BatchRow>();
    for (const row of original) byCode.set((row.payload as SwapPayload).customerCode as number, row);
    const codes = wanted ?? [...byCode.keys()].sort((a, b) => a - b);

    const skipped: CustomerSellerChangeItem[] = [];
    const at = this.clock();
    const requested = await this.db.transaction(async (tx) => {
      const recorded: number[] = [];
      for (const code of codes) {
        const row = byCode.get(code);
        const customer = await this.visibleCustomer(scope, code);
        if (customer === null) {
          skipped.push(skippedItem(code, 0, 0, 'not_found'));
          continue;
        }
        const current = customer.sellerCode ?? 0;
        if (row === undefined || row.status !== 'confirmed') {
          skipped.push(skippedItem(code, current, current, 'not_undoable'));
          continue;
        }
        const payload = row.payload as SwapPayload;
        const to = payload.changes?.sellerCode as number;
        const back = payload.sellerSwap?.fromSellerCode as number;
        if (current !== to) {
          skipped.push(skippedItem(code, current, back, 'seller_changed'));
          continue;
        }
        // Same gate as change(): the seller restored must still be inside the actor's scope and active ("sem vendedor" only for an unrestricted scope).
        const backAllowed = back === 0 ? scope.kind === 'all' : (scope.kind !== 'sellers' || scope.sellerCodes.includes(back)) && (await this.activeSellerExists(back));
        if (!backAllowed) {
          skipped.push(skippedItem(code, current, back, 'not_undoable'));
          continue;
        }
        await tx.execute(sql`select pg_advisory_xact_lock(${UPDATE_LOCK_NAMESPACE}::int, ${code}::int)`);
        if (await this.hasOpenUpdate(code, tx)) {
          skipped.push(skippedItem(code, current, back, 'update_in_progress'));
          continue;
        }
        await this.record(tx, { user, at, batchId: undoBatchId, code, from: current, to: back, fingerprint, undoOf: row.aggregateId });
        recorded.push(code);
      }
      return recorded;
    });
    return this.answer(user, undoBatchId, 'undo', skipped, requested.length > 0);
  }

  /** Recorded items of a batch the actor created (skipped customers are never stored). */
  async get(user: CurrentUser, batchId: string): Promise<CustomerSellerChangeResponse> {
    const rows = (await this.batchRows(batchId)).filter((row) => (row.payload as SwapPayload).accountId === user.accountId);
    if (rows.length === 0) throw new AppError('not_found');
    return this.view(batchId, rows, []);
  }

  private requireEnabled(): void {
    if (!this.enabled) {
      throw new AppError('conflict', {
        message: 'A edição de clientes pelo Force ainda não está habilitada nesta instalação.',
        details: { reason: 'customer_edit_disabled' },
      });
    }
  }

  private async answer(
    user: CurrentUser,
    batchId: string,
    kind: 'change' | 'undo',
    skipped: readonly CustomerSellerChangeItem[],
    recorded: boolean,
  ): Promise<CustomerSellerChangeResult> {
    const rows = recorded ? await this.settled(batchId) : [];
    const response = await this.view(batchId, rows, skipped, kind);
    // Like the plain edit: 202 while something is still pending, 200 once everything recorded is settled.
    return { response, httpStatus: response.pending > 0 ? 202 : 200 };
  }

  /** Bounded wait (the API never calls the ERP): returns when every recorded item is settled or the wait is over. */
  private async settled(batchId: string): Promise<BatchRow[]> {
    const deadline = this.clock().getTime() + this.wait.timeoutMs;
    let rows = await this.batchRows(batchId);
    while (rows.some(isOpen) && this.clock().getTime() < deadline) {
      await this.wait.sleep(this.wait.pollMs);
      rows = await this.batchRows(batchId);
    }
    return rows;
  }

  private async replay(user: CurrentUser, batchId: string, fingerprint: string, kind: 'change' | 'undo'): Promise<CustomerSellerChangeResult | null> {
    const rows = await this.batchRows(batchId);
    if (rows.length === 0) return null;
    const mismatch = rows.some((row) => {
      const payload = row.payload as SwapPayload;
      return payload.accountId !== user.accountId || payload.requestHash !== fingerprint;
    });
    // Same id from another account or with other content: unusable, and it says nothing about the original.
    if (mismatch) throw new AppError('idempotency_conflict');
    return { response: await this.view(batchId, rows, [], kind), httpStatus: 200 };
  }

  private async view(batchId: string, rows: readonly BatchRow[], skipped: readonly CustomerSellerChangeItem[], forcedKind?: 'change' | 'undo'): Promise<CustomerSellerChangeResponse> {
    const codes = rows.map((row) => (row.payload as SwapPayload).customerCode as number);
    const current = new Map<number, number>();
    if (codes.length > 0) {
      const mirror = await this.db.select({ code: erpCustomer.code, sellerCode: erpCustomer.sellerCode }).from(erpCustomer).where(inArray(erpCustomer.code, codes));
      for (const row of mirror) current.set(row.code, row.sellerCode ?? 0);
    }
    const items: CustomerSellerChangeItem[] = rows.map((row) => {
      const payload = row.payload as SwapPayload;
      const code = payload.customerCode as number;
      const to = payload.changes?.sellerCode as number;
      const sent = row.status === 'confirmed';
      const reason = reasonOfUpdate({ status: row.status, nextAttemptAt: row.nextAttemptAt, lastErrorMessage: row.lastErrorMessage });
      const state = sent ? 'sent' : row.status === 'rejected' ? 'refused' : 'pending';
      return {
        customerCode: code,
        fromSellerCode: payload.sellerSwap?.fromSellerCode as number,
        toSellerCode: to,
        state,
        updateId: row.aggregateId,
        reasonCode: reason === null ? null : reason.code === 'erp_refused' ? 'erp_refused' : 'review_needed',
        reasonMessage: row.status === 'rejected' ? updateRefusalText(row.lastErrorMessage) : (reason?.message ?? null),
        undoable: sent && current.get(code) === to,
      };
    });
    const all = [...items, ...skipped];
    const first = rows[0]?.payload as SwapPayload | undefined;
    const kind = forcedKind ?? (first?.sellerSwap?.undoOf === undefined ? 'change' : 'undo');
    return {
      batchId,
      kind,
      items: all,
      total: all.length,
      sent: all.filter((i) => i.state === 'sent').length,
      pending: all.filter((i) => i.state === 'pending').length,
      refused: all.filter((i) => i.state === 'refused').length,
      skipped: all.filter((i) => i.state === 'skipped').length,
    };
  }

  private async record(
    tx: Executor,
    input: { user: CurrentUser; at: Date; batchId: string; code: number; from: number; to: number; fingerprint: string; undoOf: string | null },
  ): Promise<void> {
    const { user, at, batchId, code, from, to, fingerprint, undoOf } = input;
    const updateId = uuidv7(at.getTime());
    await tx.insert(integrationOutbox).values({
      id: uuidv7(at.getTime()),
      aggregateType: CUSTOMER_UPDATE_AGGREGATE,
      aggregateId: updateId,
      operation: CUSTOMER_UPDATE_OPERATION,
      payload: {
        customerCode: code,
        accountId: user.accountId,
        requestHash: fingerprint,
        changes: { sellerCode: to },
        sellerSwap: { fromSellerCode: from, batchId, ...(undoOf === null ? {} : { undoOf }) },
      },
      originId: `force-seller:${batchId}:${code}`,
      status: 'pending',
      nextAttemptAt: at,
      createdAt: at,
      updatedAt: at,
    });
    // Codes and ids only: who (actor), when (row), batch, from/to seller.
    await this.audit.record(
      {
        action: undoOf === null ? AUDIT_ACTIONS.customerSellerChangeRequested : AUDIT_ACTIONS.customerSellerChangeUndone,
        actorAccountId: user.accountId,
        detail: { updateId, batchId, customerCode: code, fromSellerCode: from, toSellerCode: to, ...(undoOf === null ? {} : { undoOf }) },
      },
      tx,
    );
  }

  private async visibleCustomer(scope: CustomerScope, code: number): Promise<{ sellerCode: number | null } | null> {
    try {
      return await this.customers.requireVisible(scope, code);
    } catch (error) {
      if (error instanceof AppError && error.code === 'not_found') return null;
      throw error;
    }
  }

  private async activeSellerExists(code: number): Promise<boolean> {
    const rows = await this.db
      .select({ code: erpSeller.code })
      .from(erpSeller)
      .where(and(eq(erpSeller.code, code), eq(erpSeller.active, true), isNull(erpSeller.deletedAt)))
      .limit(1);
    return rows.length > 0;
  }

  private async batchRows(batchId: string): Promise<BatchRow[]> {
    return this.db
      .select({
        aggregateId: integrationOutbox.aggregateId,
        payload: integrationOutbox.payload,
        status: integrationOutbox.status,
        nextAttemptAt: integrationOutbox.nextAttemptAt,
        lastErrorMessage: integrationOutbox.lastErrorMessage,
      })
      .from(integrationOutbox)
      .where(and(eq(integrationOutbox.aggregateType, CUSTOMER_UPDATE_AGGREGATE), sql`${integrationOutbox.payload} -> 'sellerSwap' ->> 'batchId' = ${batchId}`))
      .orderBy(asc(integrationOutbox.createdAt), asc(integrationOutbox.id));
  }

  private async hasOpenUpdate(code: number, tx: Executor): Promise<boolean> {
    const [row] = await tx
      .select({ id: integrationOutbox.id })
      .from(integrationOutbox)
      .where(
        and(
          eq(integrationOutbox.aggregateType, CUSTOMER_UPDATE_AGGREGATE),
          sql`${integrationOutbox.status} in ('pending', 'processing', 'unknown')`,
          sql`(${integrationOutbox.payload} ->> 'customerCode')::int = ${code}`,
        ),
      )
      .limit(1);
    return row !== undefined;
  }
}

function isOpen(row: BatchRow): boolean {
  return row.status === 'pending' || row.status === 'processing' || (row.status === 'unknown' && row.nextAttemptAt !== null);
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function skippedItem(customerCode: number, from: number, to: number, reason: NonNullable<CustomerSellerChangeItem['reasonCode']>): CustomerSellerChangeItem {
  return { customerCode, fromSellerCode: from, toSellerCode: to, state: 'skipped', updateId: null, reasonCode: reason, reasonMessage: MESSAGES[reason] ?? null, undoable: false };
}
