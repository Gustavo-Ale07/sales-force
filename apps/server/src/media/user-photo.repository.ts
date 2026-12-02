import { erpUserPhoto, type Database } from '@salesforce/db';
import { eq, inArray, sql } from 'drizzle-orm';

/**
 * Persistence of the ERP user photo metadata (`erp_user_photo`, module media). The worker writes it; the API reads it
 * (AccountPhotoRepository). Bytes are never here (P-17): only the object-store key.
 */
export type ErpUserPhotoRow = typeof erpUserPhoto.$inferSelect;

export async function loadUserPhotoRows(db: Database, codes: readonly number[]): Promise<Map<number, ErpUserPhotoRow>> {
  if (codes.length === 0) return new Map();
  const rows = await db.select().from(erpUserPhoto).where(inArray(erpUserPhoto.userCode, [...codes]));
  return new Map(rows.map((row) => [row.userCode, row]));
}

export interface UserPhotoWrite {
  readonly userCode: number;
  readonly contentType: 'image/webp' | 'image/jpeg' | 'image/png';
  readonly byteLength: number;
  readonly contentHash: string;
  readonly storageKey: string;
  readonly sourceLength: number;
  readonly sourceFingerprint: string;
  readonly at: Date;
}

/** One row per ERP user: replaced when the photo changes. */
export async function upsertUserPhoto(db: Database, input: UserPhotoWrite): Promise<void> {
  const values = {
    contentType: input.contentType,
    byteLength: input.byteLength,
    contentHash: input.contentHash,
    storageKey: input.storageKey,
    sourceLength: input.sourceLength,
    sourceFingerprint: input.sourceFingerprint,
    syncedAt: input.at,
    updatedAt: input.at,
  };
  await db
    .insert(erpUserPhoto)
    .values({ userCode: input.userCode, createdAt: input.at, ...values })
    .onConflictDoUpdate({ target: erpUserPhoto.userCode, set: values });
}

/** Marks a verified-unchanged row as seen (no content change: `updated_at` stays, so the public version is untouched). */
export async function touchUserPhoto(db: Database, userCode: number, at: Date): Promise<void> {
  await db.update(erpUserPhoto).set({ syncedAt: at }).where(eq(erpUserPhoto.userCode, userCode));
}

export async function deleteUserPhotoRow(db: Database, userCode: number): Promise<void> {
  await db.delete(erpUserPhoto).where(eq(erpUserPhoto.userCode, userCode));
}

export async function listAllUserPhotoKeys(db: Database): Promise<{ userCode: number; storageKey: string }[]> {
  return db.select({ userCode: erpUserPhoto.userCode, storageKey: erpUserPhoto.storageKey }).from(erpUserPhoto);
}

export async function countUserPhotos(db: Database): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(erpUserPhoto);
  return row?.count ?? 0;
}
