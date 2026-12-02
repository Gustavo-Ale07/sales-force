import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  account,
  accountSellerLink,
  erpDirectoryUser,
  erpSeller,
  installationConfigurationVersion,
  session,
  syncState,
  type Database,
} from '@salesforce/db';
import { decideDirectoryAccess, parseDirectoryUserCode, type DirectoryRefusal } from '@salesforce/domain';
import { and, count, eq, gte, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { errorLogFields, type Logger } from '../observability/logger.js';
import { uuidv7 } from '../platform/ids.js';
import { DATABASE, LOGGER } from '../platform/tokens.js';
import { rejectPendingPhotoErpWrites } from './photo-erp-invalidation.js';
import { AUDIT_ACTIONS, AuditService } from './audit.service.js';
import { UnvalidatedDirectoryBlockSource, type DirectoryBlockSource, type DirectorySyncOutcome, type ExternalAccountLinks } from './external-identity.js';
import { DIRECTORY_BLOCK_SOURCE } from './iam-tokens.js';

/** Not an Argon2id string: `PasswordHasher.verify` answers false on it, so a provisioned account has no local password. */
export const UNUSABLE_PASSWORD_HASH = '!external-directory-account';

/** How long an operator-created pending account stays claimable by a first login (PROD-GL-3); afterwards the operator must recreate it. */
export const PENDING_LINK_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/** Login handle of a provisioned account (stored in the legacy `account.email` column, which holds the login identifier). */
export const externalAccountHandle = (externalUserId: string): string => `sankhya:${externalUserId}`;

/** `sync_state.entity` of the mirror of the official ERP user -> seller relation. */
const DIRECTORY_ENTITY = 'directoryUsers';

/**
 * Refusals that say the ERP relation really no longer supports the link (an automatic link is then removed and the sessions are
 * revoked). `directory_stale` is not one of them: an old or missing mirror proves nothing, so it changes nothing (AUTH-6 addendum: an
 * existing session keeps working; only a new login is refused). `user_blocked` is definitive but only ever arrives from a fresh mirror.
 */
const DEFINITIVE: ReadonlySet<DirectoryRefusal> = new Set(['user_missing', 'no_seller', 'seller_inactive', 'seller_ambiguous', 'seller_claimed', 'user_blocked']);

/**
 * `ExternalAccountLinks` over PostgreSQL. Identity is `account.external_user_id` (the stable ERP user code), never a name.
 * The sync creates/reconciles a `seller` account only, in one transaction with its link and audit row, from the mirrored official
 * relation (`erp_directory_user`: CODUSU -> CODVEND) for a seller that is active, not deleted, claimed by no other user and linked to no
 * other account. No seller is ever matched by name, e-mail or a coincidence of codes; manual links and other roles are never touched.
 */
@Injectable()
export class DrizzleExternalAccountLinks implements ExternalAccountLinks {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Optional() @Inject(DIRECTORY_BLOCK_SOURCE) private readonly blockSource: DirectoryBlockSource = new UnvalidatedDirectoryBlockSource(),
    @Optional() @Inject(LOGGER) private readonly logger?: Logger,
  ) {}

  async findAccountId(externalUserId: string): Promise<string | null> {
    const [row] = await this.db.select({ id: account.id }).from(account).where(eq(account.externalUserId, externalUserId));
    return row?.id ?? null;
  }

  async findPendingAccountId(login: string, now: Date): Promise<string | null> {
    const normalized = login.trim().toLowerCase();
    if (normalized === '') return null;
    // Only an active account with NO identity yet, the unusable (directory-only) password and a recent creation qualifies, so a local
    // administrator/technical account (real hash) can never be claimed by a directory user that shares its login text, and an
    // account nobody completed within the window stops being claimable.
    const [row] = await this.db
      .select({ id: account.id })
      .from(account)
      .where(
        and(
          sql`lower(${account.email}) = ${normalized}`,
          isNull(account.externalUserId),
          eq(account.passwordHash, UNUSABLE_PASSWORD_HASH),
          eq(account.status, 'active'),
          gte(account.createdAt, new Date(now.getTime() - PENDING_LINK_WINDOW_MS)),
        ),
      );
    return row?.id ?? null;
  }

  async claimPendingLink(
    accountId: string,
    login: string,
    externalUserId: string,
    auditMeta: Readonly<Record<string, string | null>>,
  ): Promise<boolean> {
    const normalized = login.trim().toLowerCase();
    if (normalized === '' || externalUserId === '') return false;
    try {
      return await this.db.transaction(async (tx) => {
        const claimed = await tx
          .update(account)
          .set({ externalUserId })
          .where(
            and(
              eq(account.id, accountId),
              sql`lower(${account.email}) = ${normalized}`,
              isNull(account.externalUserId),
              eq(account.passwordHash, UNUSABLE_PASSWORD_HASH),
              eq(account.status, 'active'),
            ),
          )
          .returning({ id: account.id });
        if (claimed.length !== 1) return false;
        await this.audit.record({ action: AUDIT_ACTIONS.accountExternalLinked, actorAccountId: accountId, detail: { ...auditMeta, accountId } }, tx);
        return true;
      });
    } catch (error) {
      // identity already bound to another account (unique index) or a storage/audit error: the transaction rolled back, nothing linked
      this.logger?.warn({ ...errorLogFields(error) }, 'could not complete the link of a pending external account (fail closed)');
      return false;
    }
  }

  async hasAutomaticLink(accountId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ sellerCode: accountSellerLink.sellerCode })
      .from(accountSellerLink)
      .where(and(eq(accountSellerLink.accountId, accountId), eq(accountSellerLink.source, 'sankhya_auto')))
      .limit(1);
    return row !== undefined;
  }

  async isSellerActive(sellerCode: number): Promise<boolean> {
    const [row] = await this.db
      .select({ code: erpSeller.code })
      .from(erpSeller)
      .where(and(eq(erpSeller.code, sellerCode), eq(erpSeller.active, true), isNull(erpSeller.deletedAt)));
    return row !== undefined;
  }

  async revokeSessionsIfDirectoryBlocked(input: { externalUserId: string; now: Date; maxMirrorAgeMs: number }): Promise<boolean> {
    const userCode = parseDirectoryUserCode(input.externalUserId);
    if (userCode === null) return false;
    // Only an explicit `true` counts; unknown or a failing source is not "blocked".
    const blocked = await this.blockSource.isBlocked(userCode).catch(() => null);
    if (blocked !== true) return false;
    return this.db.transaction(async (tx) => {
      const [state] = await tx.select({ lastSuccessAt: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, DIRECTORY_ENTITY));
      if (state?.lastSuccessAt == null || input.now.getTime() - state.lastSuccessAt.getTime() > input.maxMirrorAgeMs) return false;
      const [existing] = await tx.select({ id: account.id }).from(account).where(eq(account.externalUserId, input.externalUserId));
      if (existing === undefined) return false;
      await tx.update(session).set({ revokedAt: input.now }).where(and(eq(session.accountId, existing.id), isNull(session.revokedAt)));
      await this.audit.record({ action: AUDIT_ACTIONS.directorySessionRevoked, actorAccountId: existing.id, detail: { reason: 'user_blocked', userCode } }, tx);
      return true;
    });
  }

  async syncFromDirectory(input: { externalUserId: string; now: Date; maxMirrorAgeMs: number; allowCreate: boolean; managerGroupCode?: number | null }): Promise<DirectorySyncOutcome> {
    const userCode = parseDirectoryUserCode(input.externalUserId);
    if (userCode === null) {
      // An operator's non-seller account (e.g. the SUP manager, CODUSU 0) is never managed here, whatever its identity looks like.
      const [operator] = await this.db
        .select({ id: account.id, role: account.role })
        .from(account)
        .where(eq(account.externalUserId, input.externalUserId));
      if (operator !== undefined && operator.role !== 'seller') return { ok: true, accountId: operator.id, action: 'not_managed' };
      return { ok: false, refusal: 'invalid_identity', accountId: null, revoked: false };
    }

    // Unknown (null) never blocks, and a failing source is unknown, not blocked: only an explicit true counts (and the domain
    // ignores it on a stale mirror).
    const userBlocked = await this.blockSource.isBlocked(userCode).catch(() => null);

    return this.db.transaction(async (tx) => {
      const [mirrored] = await tx
        .select({ sellerCode: erpDirectoryUser.sellerCode })
        .from(erpDirectoryUser)
        .where(and(eq(erpDirectoryUser.code, userCode), isNull(erpDirectoryUser.deletedAt)));
      let wantedSeller = mirrored?.sellerCode ?? null;

      // Serializes every claim on the same seller (`account_seller_link.seller_code` has no unique index and force_api cannot lock
      // `erp_seller` rows: it holds SELECT only), so two first logins for one seller cannot both pass the checks below.
      if (wantedSeller !== null) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'seller-link:' + String(wantedSeller)}, 0))`);
      // The worker may have moved the user while we waited for the lock: lock the seller we will actually decide on too.
      const [reread] = await tx
        .select({ sellerCode: erpDirectoryUser.sellerCode, groupCode: erpDirectoryUser.groupCode })
        .from(erpDirectoryUser)
        .where(and(eq(erpDirectoryUser.code, userCode), isNull(erpDirectoryUser.deletedAt)));
      const settled = reread?.sellerCode ?? null;
      if (settled !== wantedSeller) {
        wantedSeller = settled;
        if (wantedSeller !== null) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'seller-link:' + String(wantedSeller)}, 0))`);
      }

      const [existing] = await tx
        .select({ id: account.id, role: account.role, handle: account.email })
        .from(account)
        .where(eq(account.externalUserId, input.externalUserId))
        // Serializes concurrent logins of the same directory user. (force_api holds UPDATE on `account`.)
        .for('update');
      // Only accounts this sync created (its own handle) follow the ERP role; an operator's manager/admin/technical account is never touched.
      const autoCreated = existing !== undefined && existing.handle === externalAccountHandle(input.externalUserId);
      if (existing !== undefined && existing.role !== 'seller' && !(existing.role === 'manager' && autoCreated)) return { ok: true, accountId: existing.id, action: 'not_managed' } as const;
      if (existing === undefined && !input.allowCreate) return { ok: false, refusal: 'user_missing', accountId: null, revoked: false } as const;

      const [link] =
        existing === undefined
          ? []
          : await tx
              .select({ sellerCode: accountSellerLink.sellerCode, source: accountSellerLink.source })
              .from(accountSellerLink)
              .where(eq(accountSellerLink.accountId, existing.id));
      // An administrator's link is authoritative: the ERP relation never moves, removes or second-guesses it.
      if (existing !== undefined && link !== undefined && link.source === 'manual') return { ok: true, accountId: existing.id, action: 'not_managed' } as const;

      const [state] = await tx.select({ lastSuccessAt: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, DIRECTORY_ENTITY));
      const mirrorAgeMs = state?.lastSuccessAt == null ? null : Math.max(0, input.now.getTime() - state.lastSuccessAt.getTime());

      const isManagerUser = input.managerGroupCode != null && reread?.groupCode === input.managerGroupCode;
      let sellerActive = false;
      let otherUsersOfSeller = 0;
      let otherAccountsOfSeller = 0;
      if (wantedSeller !== null) {
        const [seller] = await tx
          .select({ code: erpSeller.code })
          .from(erpSeller)
          .where(and(eq(erpSeller.code, wantedSeller), eq(erpSeller.active, true), isNull(erpSeller.deletedAt)));
        sellerActive = seller !== undefined;
        const [users] = await tx
          .select({ n: count() })
          .from(erpDirectoryUser)
          .where(
            and(
              eq(erpDirectoryUser.sellerCode, wantedSeller),
              isNull(erpDirectoryUser.deletedAt),
              ne(erpDirectoryUser.code, userCode),
              // A manager (ERP group) that only shares the seller code never makes the real seller ambiguous: the manager yields (never blocks a seller).
              ...(isManagerUser || input.managerGroupCode == null ? [] : [or(isNull(erpDirectoryUser.groupCode), ne(erpDirectoryUser.groupCode, input.managerGroupCode))!]),
            ),
          );
        otherUsersOfSeller = users?.n ?? 0;
        // For a seller, a manager's automatic link is not a claim (it is released below); for a manager every other link counts.
        const claim = [
          eq(accountSellerLink.sellerCode, wantedSeller),
          ...(existing === undefined ? [] : [ne(accountSellerLink.accountId, existing.id)]),
          ...(isManagerUser ? [] : [or(ne(account.role, 'manager'), ne(accountSellerLink.source, 'sankhya_auto'))!]),
        ];
        const [accounts] = await tx.select({ n: count() }).from(accountSellerLink).innerJoin(account, eq(account.id, accountSellerLink.accountId)).where(and(...claim));
        otherAccountsOfSeller = accounts?.n ?? 0;
      }

      const decision = decideDirectoryAccess(
        {
          user: reread === undefined ? null : { sellerCode: wantedSeller, groupCode: reread.groupCode },
          managerGroupCode: input.managerGroupCode ?? null,
          userBlocked,
          sellerActive,
          otherUsersOfSeller,
          otherAccountsOfSeller,
          mirrorAgeMs,
        },
        input.maxMirrorAgeMs,
      );

      if (!decision.ok) {
        const accountId = existing?.id ?? null;
        let revoked = false;
        if (existing !== undefined && (link !== undefined || existing.role === 'manager') && DEFINITIVE.has(decision.refusal)) {
          await rejectPendingPhotoErpWrites(tx, existing.id, 'erp_user_changed', input.now);
          await tx.delete(accountSellerLink).where(and(eq(accountSellerLink.accountId, existing.id), eq(accountSellerLink.source, 'sankhya_auto')));
          await tx.update(session).set({ revokedAt: input.now }).where(and(eq(session.accountId, existing.id), isNull(session.revokedAt)));
          revoked = true;
          await this.audit.record(
            { action: AUDIT_ACTIONS.directoryLinkRevoked, actorAccountId: existing.id, detail: { reason: decision.refusal, sellerCode: link?.sellerCode ?? null, userCode } },
            tx,
          );
        } else if (input.allowCreate) {
          // Session re-checks are denied without a row each: a stale mirror would otherwise write one per request.
          await this.audit.record(
            { action: AUDIT_ACTIONS.directoryLinkRefused, actorAccountId: accountId, detail: { reason: decision.refusal, userCode } },
            tx,
          );
        }
        return { ok: false, refusal: decision.refusal, accountId, revoked } as const;
      }

      const sellerCode = decision.sellerCode;
      const role = decision.role;
      const [version] = await tx
        .select({ id: installationConfigurationVersion.id })
        .from(installationConfigurationVersion)
        .where(eq(installationConfigurationVersion.isCurrent, true));
      if (version === undefined) {
        await this.audit.record({ action: AUDIT_ACTIONS.directoryLinkRefused, actorAccountId: existing?.id ?? null, detail: { reason: 'no_configuration', userCode } }, tx);
        return { ok: false, refusal: 'no_configuration', accountId: existing?.id ?? null, revoked: false } as const;
      }

      if (role === 'seller' && sellerCode !== null) {
        // The real seller wins the seller code: a manager's automatic link to it is released (never the reverse), and that manager's sessions end.
        const yielded = await tx
          .select({ id: accountSellerLink.accountId })
          .from(accountSellerLink)
          .innerJoin(account, eq(account.id, accountSellerLink.accountId))
          .where(and(eq(accountSellerLink.sellerCode, sellerCode), eq(accountSellerLink.source, 'sankhya_auto'), eq(account.role, 'manager')));
        const yieldedIds = yielded.map((r) => r.id).filter((id) => id !== existing?.id);
        if (yieldedIds.length > 0) {
          await tx.delete(accountSellerLink).where(and(inArray(accountSellerLink.accountId, yieldedIds), eq(accountSellerLink.source, 'sankhya_auto')));
          await tx.update(session).set({ revokedAt: input.now }).where(and(inArray(session.accountId, yieldedIds), isNull(session.revokedAt)));
          for (const yieldedId of yieldedIds) {
            await rejectPendingPhotoErpWrites(tx, yieldedId, 'erp_user_changed', input.now);
            await this.audit.record({ action: AUDIT_ACTIONS.directoryLinkRevoked, actorAccountId: yieldedId, detail: { reason: 'seller_yielded_to_seller', sellerCode, claimingAccountId: existing?.id ?? null, claimingUserCode: userCode } }, tx);
          }
        }
      }

      if (existing !== undefined) {
        if (existing.role !== role && !autoCreated) return { ok: true, accountId: existing.id, action: 'not_managed' } as const;
        if (existing.role !== role) {
          // The ERP moved the user between the manager group and the sellers: follow it (never keep the old role), re-sign-in required.
          if (!input.allowCreate) {
            // A session re-check never changes the role, but the old role must not outlive the ERP change: end the sessions;
            // the next real login applies the new role.
            await tx.update(session).set({ revokedAt: input.now }).where(and(eq(session.accountId, existing.id), isNull(session.revokedAt)));
            await this.audit.record(
              { action: AUDIT_ACTIONS.accountSellerLinked, actorAccountId: existing.id, detail: { previousRole: existing.role, role, source: 'sankhya_auto', sessionsRevoked: true } },
              tx,
            );
            return { ok: true, accountId: existing.id, action: 'role_changed' } as const;
          }
          await rejectPendingPhotoErpWrites(tx, existing.id, 'erp_user_changed', input.now);
          await tx.update(account).set({ role }).where(eq(account.id, existing.id));
          await tx.delete(accountSellerLink).where(and(eq(accountSellerLink.accountId, existing.id), eq(accountSellerLink.source, 'sankhya_auto')));
          if (sellerCode !== null) await tx.insert(accountSellerLink).values({ accountId: existing.id, sellerCode, configVersionId: version.id, source: 'sankhya_auto' });
          await tx.update(session).set({ revokedAt: input.now }).where(and(eq(session.accountId, existing.id), isNull(session.revokedAt)));
          await this.audit.record(
            { action: AUDIT_ACTIONS.accountSellerLinked, actorAccountId: existing.id, detail: { sellerCode, previousRole: existing.role, role, source: 'sankhya_auto' } },
            tx,
          );
          return { ok: true, accountId: existing.id, action: 'role_changed' } as const;
        }
        if (sellerCode === null) {
          // A manager the ERP no longer ties to a valid seller keeps no automatic link.
          if (link !== undefined) {
            await tx.delete(accountSellerLink).where(and(eq(accountSellerLink.accountId, existing.id), eq(accountSellerLink.source, 'sankhya_auto')));
            return { ok: true, accountId: existing.id, action: 'relinked' } as const;
          }
          return { ok: true, accountId: existing.id, action: 'unchanged' } as const;
        }
        if (link === undefined) {
          // A re-check never grants: a link someone removed stays removed until the next real login.
          if (!input.allowCreate) return { ok: true, accountId: existing.id, action: 'not_managed' } as const;
          await tx.insert(accountSellerLink).values({ accountId: existing.id, sellerCode, configVersionId: version.id, source: 'sankhya_auto' });
          await this.audit.record({ action: AUDIT_ACTIONS.accountSellerLinked, actorAccountId: existing.id, detail: { sellerCode, source: 'sankhya_auto' } }, tx);
          return { ok: true, accountId: existing.id, action: 'linked' } as const;
        }
        if (link.sellerCode === sellerCode) return { ok: true, accountId: existing.id, action: 'unchanged' } as const;
        // The ERP moved the user to another (valid, unclaimed) seller: follow it, never keep the old scope.
        await rejectPendingPhotoErpWrites(tx, existing.id, 'erp_user_changed', input.now);
        await tx
          .update(accountSellerLink)
          .set({ sellerCode, configVersionId: version.id })
          .where(and(eq(accountSellerLink.accountId, existing.id), eq(accountSellerLink.source, 'sankhya_auto')));
        await tx.update(session).set({ revokedAt: input.now }).where(and(eq(session.accountId, existing.id), isNull(session.revokedAt)));
        await this.audit.record(
          { action: AUDIT_ACTIONS.accountSellerLinked, actorAccountId: existing.id, detail: { sellerCode, previousSellerCode: link.sellerCode, source: 'sankhya_auto' } },
          tx,
        );
        return { ok: true, accountId: existing.id, action: 'relinked' } as const;
      }

      const [seller] = sellerCode === null ? [] : await tx.select({ name: erpSeller.name }).from(erpSeller).where(eq(erpSeller.code, sellerCode));
      const id = uuidv7(input.now.getTime());
      const inserted = await tx
        .insert(account)
        .values({
          id,
          email: externalAccountHandle(input.externalUserId),
          displayName: seller?.name ?? externalAccountHandle(input.externalUserId),
          passwordHash: UNUSABLE_PASSWORD_HASH,
          role,
          status: 'active',
          createdAt: input.now,
          externalUserId: input.externalUserId,
        })
        .onConflictDoNothing()
        .returning({ id: account.id });
      if (inserted.length === 0) {
        // The handle or the directory id is taken by an account this sync does not own: never overwrite it.
        await this.audit.record({ action: AUDIT_ACTIONS.directoryLinkRefused, actorAccountId: null, detail: { reason: 'conflict', userCode } }, tx);
        return { ok: false, refusal: 'conflict', accountId: null, revoked: false } as const;
      }
      if (sellerCode !== null) await tx.insert(accountSellerLink).values({ accountId: id, sellerCode, configVersionId: version.id, source: 'sankhya_auto' });
      await this.audit.record(
        { action: AUDIT_ACTIONS.accountCreated, actorAccountId: null, detail: { accountId: id, role, sellerCode, source: 'sankhya_directory' } },
        tx,
      );
      return { ok: true, accountId: id, action: 'created' } as const;
    });
  }
}
