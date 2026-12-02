import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { isUserPhotoRenderError, SharpUserPhotoRenderer } from '../../src/media/user-photo-renderer.js';

const solid = (width: number, height: number, channels: 3 | 4 = 3) =>
  sharp({ create: { width, height, channels, background: { r: 10, g: 120, b: 200, alpha: channels === 4 ? 0 : 1 } } });
const renderer = new SharpUserPhotoRenderer();

describe('SharpUserPhotoRenderer', () => {
  it('squares a wide picture and caps it at 256 px as WebP', async () => {
    const out = await renderer.render(await solid(1200, 500).jpeg().toBuffer());
    const meta = await sharp(out.bytes).metadata();
    expect([meta.format, meta.width, meta.height, out.sizePx, out.contentType]).toEqual(['webp', 256, 256, 256, 'image/webp']);
  });

  it('accepts a small ERP avatar and never enlarges it', async () => {
    const out = await renderer.render(await solid(40, 30).png().toBuffer());
    const meta = await sharp(out.bytes).metadata();
    expect([meta.width, meta.height]).toEqual([30, 30]);
  });

  it('flattens transparency on white and drops metadata', async () => {
    const withExif = await solid(200, 200, 4).png().withExif({ IFD0: { Copyright: 'secret-copyright' } }).toBuffer();
    const out = await renderer.render(withExif);
    const stats = await sharp(out.bytes).stats();
    expect(stats.channels.slice(0, 3).every((c) => c.mean > 250)).toBe(true);
    expect(Buffer.from(out.bytes).includes(Buffer.from('secret-copyright'))).toBe(false);
  });

  it('refuses bytes that are not a decodable image, with a stable code', async () => {
    const whole = await solid(200, 200).png().toBuffer();
    for (const bad of [whole.subarray(0, 40), Buffer.from('not an image at all, just text')]) {
      const error = await renderer.render(bad).catch((e: unknown) => e);
      expect(isUserPhotoRenderError(error)).toBe(true);
      expect((error as { code: string }).code).toBe('decode_failed');
    }
  });
});
