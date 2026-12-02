import sharp from 'sharp';

/**
 * Rendition of the photo of an ERP user (`TSIUSU.FOTO`, owner item 1b). Like the profile photo and the product thumbnails,
 * the ERP bytes are NEVER stored or served as they came: they are decoded, squared from the centre, downsized (never
 * enlarged) and re-encoded as WebP, so no EXIF/GPS/profile/comment and no polyglot payload survives. Unlike the own upload it
 * accepts small pictures (an ERP avatar may be a few dozen pixels wide). sharp stays behind this module.
 */
export type UserPhotoRenderErrorCode = 'decode_failed' | 'animated' | 'too_many_pixels' | 'empty_output' | 'output_too_large';

export class UserPhotoRenderError extends Error {
  readonly code: UserPhotoRenderErrorCode;

  constructor(code: UserPhotoRenderErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'UserPhotoRenderError';
    this.code = code;
  }
}

export function isUserPhotoRenderError(value: unknown): value is UserPhotoRenderError {
  return value instanceof UserPhotoRenderError;
}

export interface RenderedUserPhoto {
  readonly bytes: Uint8Array;
  readonly contentType: 'image/webp';
  readonly sizePx: number;
}

/** What the worker needs from a renderer; tests inject their own. */
export interface UserPhotoRenderer {
  render(source: Uint8Array): Promise<RenderedUserPhoto>;
}

/** Largest side of the stored rendition: an avatar, shown at most a couple of hundred pixels wide. */
export const USER_PHOTO_MAX_SIDE = 256;
export const USER_PHOTO_WEBP_QUALITY = 85;
/** Decoded-pixel ceiling (decompression-bomb guard), same as the other photo pipelines. */
export const USER_PHOTO_MAX_INPUT_PIXELS = 32_000_000;
/** Largest stored rendition: a 256 px WebP is a few KiB; more is a defect. */
export const USER_PHOTO_MAX_OUTPUT_BYTES = 256 * 1024;

let configured = false;
function configureSharpOnce(): void {
  if (configured) return;
  configured = true;
  sharp.cache(false);
  sharp.concurrency(1);
}

export class SharpUserPhotoRenderer implements UserPhotoRenderer {
  async render(source: Uint8Array): Promise<RenderedUserPhoto> {
    configureSharpOnce();
    const input = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
    try {
      const probe = await sharp(input, { failOn: 'error', limitInputPixels: USER_PHOTO_MAX_INPUT_PIXELS, animated: false }).metadata();
      if ((probe.pages ?? 1) > 1) throw new UserPhotoRenderError('animated', 'Animated images are not accepted.');
      // Apply the EXIF orientation first so the square is cut from what the user sees; metadata is not carried over.
      const upright = await sharp(input, { failOn: 'error', limitInputPixels: USER_PHOTO_MAX_INPUT_PIXELS, animated: false })
        .rotate()
        .toBuffer({ resolveWithObject: true });
      const side = Math.min(upright.info.width, upright.info.height);
      if (side < 1) throw new UserPhotoRenderError('decode_failed', 'The image has no pixels.');
      const left = Math.floor((upright.info.width - side) / 2);
      const top = Math.floor((upright.info.height - side) / 2);
      const size = Math.min(USER_PHOTO_MAX_SIDE, side);
      const { data } = await sharp(upright.data, { failOn: 'error' })
        .extract({ left, top, width: side, height: side })
        .resize({ width: size, height: size, fit: 'cover' })
        .flatten({ background: '#ffffff' })
        .webp({ quality: USER_PHOTO_WEBP_QUALITY })
        .toBuffer({ resolveWithObject: true });
      if (data.length === 0) throw new UserPhotoRenderError('empty_output', 'The rendition is empty.');
      if (data.length > USER_PHOTO_MAX_OUTPUT_BYTES) throw new UserPhotoRenderError('output_too_large', 'The rendition is too large.');
      return { bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), contentType: 'image/webp', sizePx: size };
    } catch (error) {
      if (isUserPhotoRenderError(error)) throw error;
      const message = error instanceof Error ? error.message : '';
      if (/pixel limit|exceeds pixel/i.test(message)) throw new UserPhotoRenderError('too_many_pixels', 'The image has too many pixels.', { cause: error });
      throw new UserPhotoRenderError('decode_failed', 'The image could not be decoded.', { cause: error });
    }
  }
}
