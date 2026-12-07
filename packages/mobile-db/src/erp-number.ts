import type { SqlDatabase, SqlExecutor, SqlRow } from "./connection";
import type { OfflineEnv } from "./offline-env";
import { isoNow } from "./offline-env";
import type { DraftErpStage } from "./local-orders";
import { deleteMeta, getMeta, setMeta } from "./reference-cache";

/**
 * The ONE place that writes the Sankhya number (NUNOTA) of an order the server holds.
 *
 * The number is NOT permanent: editing a sent order (or turning a quotation into an order) deletes the note in Sankhya and
 * creates a new one (EDIT-1). So the device always takes what the server says now, `null` included, and a number known to be
 * replaced never comes back while the replacement is running (the server still reports the old one until the worker deletes it).
 * It comes back only when the server answers that the edit did not happen (order `sent`/`rejected` again, newer version).
 */

export interface ErpNumberReading {
  /** The number the server reports now; `null` = it has none. */
  readonly number: number | null;
  /** Stage sent with it; absent/`null` = keep the stored one (unless it describes another note). */
  readonly stage?: DraftErpStage | null | undefined;
  /** Server order status and version of the same answer, when the endpoint gives them. */
  readonly status?: string | undefined;
  readonly version?: number | undefined;
}

interface Replaced {
  readonly number: number;
  readonly version: number;
}

const keyOf = (remoteId: string) => `cache.order_erp_replaced.${remoteId}`;

export async function forgetReplacedErpNumber(tx: SqlExecutor, remoteId: string): Promise<void> {
  await deleteMeta(tx, keyOf(remoteId));
}

async function readReplaced(tx: SqlExecutor, remoteId: string): Promise<Replaced | null> {
  const raw = await getMeta(tx, keyOf(remoteId));
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as Replaced;
    return typeof parsed.number === "number" ? parsed : null;
  } catch {
    return null;
  }
}

const stageNumberOf = (json: unknown): number | null => {
  if (typeof json !== "string") return null;
  try {
    return (JSON.parse(json) as { nunota?: number | null }).nunota ?? null;
  } catch {
    return null;
  }
};

const rowsOf = (tx: SqlExecutor, ownerAccountId: string, remoteId: string) =>
  tx.query<SqlRow>("SELECT local_id, erp_number, erp_stage_json, send_code FROM local_order_draft WHERE owner_account_id = ? AND remote_id = ?", [ownerAccountId, remoteId]);

const heldNumberOf = (row: SqlRow): number | null => (row.erp_number === null || row.erp_number === undefined ? stageNumberOf(row.erp_stage_json) : Number(row.erp_number));

/** Applies one server answer to the local copy and returns the number the device now holds. Runs inside a transaction. */
export async function applyErpNumberReading(tx: SqlExecutor, env: OfflineEnv, ownerAccountId: string, remoteId: string, reading: ErpNumberReading): Promise<number | null> {
  const rows = await rowsOf(tx, ownerAccountId, remoteId);
  let number = reading.number;
  let replaced = await readReplaced(tx, remoteId);
  // An edit made elsewhere (site, another device, or a lost response): a delivered order went back to the queue with the same note.
  if (replaced === null && reading.status === "queued" && number !== null && rows.some((row) => row.send_code === "sent" && heldNumberOf(row) === number)) {
    replaced = { number, version: reading.version ?? 0 };
    await setMeta(tx, keyOf(remoteId), JSON.stringify(replaced), isoNow(env));
  }
  let suppressed = false;
  if (replaced !== null && number === replaced.number) {
    const restored = (reading.status === "sent" || reading.status === "rejected") && reading.version !== undefined && reading.version > replaced.version;
    if (restored) await forgetReplacedErpNumber(tx, remoteId);
    else {
      number = null;
      suppressed = true;
    }
  } else if (replaced !== null && number !== null) {
    await forgetReplacedErpNumber(tx, remoteId);
  }
  for (const row of rows) {
    const localId = String(row.local_id);
    await tx.execute("UPDATE local_order_draft SET erp_number = ? WHERE local_id = ?", [number, localId]);
    const stage = reading.stage;
    if (!suppressed && stage !== undefined && stage !== null) {
      const { stage: code, ...rest } = stage;
      await tx.execute("UPDATE local_order_draft SET erp_stage = ?, erp_stage_json = ? WHERE local_id = ?", [code, JSON.stringify(rest), localId]);
    } else {
      // The stored stage describes a note that is not the current one any more: it goes with the number.
      const stored = stageNumberOf(row.erp_stage_json);
      if (stored !== null && stored !== number) await tx.execute("UPDATE local_order_draft SET erp_stage = NULL, erp_stage_json = NULL WHERE local_id = ?", [localId]);
    }
  }
  return number;
}

/**
 * Called right after the server ACCEPTED an edit or a quote conversion made on this device: `answer` is the order as the server
 * returned it. While it is `queued` the note held until now is being replaced, so its number leaves the device immediately.
 */
export async function noteErpReplacement(
  db: SqlDatabase,
  env: OfflineEnv,
  ownerAccountId: string,
  answer: { readonly id: string; readonly status: string; readonly version: number; readonly erpNumber: number | null },
): Promise<void> {
  await db.transaction(async (tx) => {
    const rows = await rowsOf(tx, ownerAccountId, answer.id);
    if (rows.length === 0) return;
    if (answer.status === "queued") {
      const old = answer.erpNumber ?? rows.map(heldNumberOf).find((held) => held !== null) ?? null;
      if (old !== null) await setMeta(tx, keyOf(answer.id), JSON.stringify({ number: old, version: answer.version }), isoNow(env));
      await applyErpNumberReading(tx, env, ownerAccountId, answer.id, { number: old, status: answer.status, version: answer.version });
      await tx.execute("UPDATE local_order_draft SET send_code = 'queued' WHERE owner_account_id = ? AND remote_id = ? AND send_state = 'submitted'", [ownerAccountId, answer.id]);
      return;
    }
    await applyErpNumberReading(tx, env, ownerAccountId, answer.id, { number: answer.erpNumber, status: answer.status, version: answer.version });
  });
}
