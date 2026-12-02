import { SankhyaGatewayError } from './errors.js';
import { MAX_MEDIA_SIGNATURE_PAGE } from './media.js';

/**
 * ERP user photo READ contract (owner item 1b). Sales Force-shaped only: no ERP table, column or function
 * name appears in this file. The Sankhya SQL lives in `real/mapping.ts` / `real/real-gateway.ts`.
 *
 * Read-only. The write path is a different port (`write/profile-photo-contract.ts`) and stays untouched.
 * Unlike the directory mirror (users with a code above 0), the technical user 0 may have a photo and is
 * listed here, so `afterCode` starts at -1.
 */

export interface UserPhotoSignature {
  readonly userCode: number;
  /** Size of the stored image in bytes (always > 0). */
  readonly byteLength: number;
  /** Same sampled fingerprint as the product photos (`mediaFingerprint`); residual risk documented in `media.ts`. */
  readonly fingerprint: string;
}

export interface ReadUserPhotoSignaturesOptions {
  /** Keyset cursor: only users with a code strictly greater than this are returned. Default -1 (user 0 included). */
  readonly afterCode?: number;
  /** Page size, 1..`MAX_MEDIA_SIGNATURE_PAGE`. A larger value is refused (never silently clamped). */
  readonly limit: number;
  readonly signal?: AbortSignal;
}

export interface ReadUserPhotoBytesOptions {
  /** ERP user code, 0 allowed. */
  readonly userCode: number;
  /** Length announced by the signature; the assembled bytes must match it exactly. */
  readonly expectedLength: number;
  /** Hard ceiling; `expectedLength` above it is refused WITHOUT downloading. */
  readonly maxBytes: number;
  readonly signal?: AbortSignal;
}

export interface SankhyaUserPhotoReadPort {
  /** Users that have a non-empty photo, ascending by code, strictly after `afterCode`, at most `limit`. Never transfers the image. */
  readUserPhotoSignatures(options: ReadUserPhotoSignaturesOptions): Promise<readonly UserPhotoSignature[]>;
  /** The complete photo of one user, exactly `expectedLength` bytes, or a classified `SankhyaGatewayError`. */
  readUserPhotoBytes(options: ReadUserPhotoBytesOptions): Promise<Uint8Array>;
}

export function assertUserPhotoSignaturesOptions(options: ReadUserPhotoSignaturesOptions): number {
  const { limit } = options;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_MEDIA_SIGNATURE_PAGE) {
    throw new RangeError(`limit must be an integer between 1 and ${MAX_MEDIA_SIGNATURE_PAGE}`);
  }
  const after = options.afterCode ?? -1;
  if (!Number.isSafeInteger(after) || after < -1) throw new RangeError('afterCode must be an integer >= -1');
  return after;
}

export function assertUserPhotoBytesOptions(options: ReadUserPhotoBytesOptions): void {
  const { userCode, expectedLength, maxBytes } = options;
  if (!Number.isSafeInteger(userCode) || userCode < 0) throw new RangeError('userCode must be a non-negative integer');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError('maxBytes must be a positive integer');
  if (!Number.isSafeInteger(expectedLength) || expectedLength < 1) throw new RangeError('expectedLength must be a positive integer');
  if (expectedLength > maxBytes) {
    throw new SankhyaGatewayError('permanent', {
      code: 'media_too_large',
      message: `User ${userCode}: the photo (${expectedLength} bytes) exceeds the allowed maximum (${maxBytes} bytes); not downloaded.`,
    });
  }
}

export function userPhotoChangedDuringRead(userCode: number, detail: string): SankhyaGatewayError {
  return new SankhyaGatewayError('temporary', {
    code: 'media_changed_during_read',
    message: `User ${userCode}: the photo changed or was incomplete while reading (${detail}). Nothing was kept; retry later.`,
  });
}
