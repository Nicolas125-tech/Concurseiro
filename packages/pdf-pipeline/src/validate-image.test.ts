import { describe, expect, it } from 'vitest';
import { validateImageMagicBytes } from './validate-image';

describe('validateImageMagicBytes', () => {
  it('aceita PNG, JPEG e WEBP válidos', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46,
      0x10, 0x00, 0x00, 0x00,
      0x57, 0x45, 0x42, 0x50,
    ]);

    expect(validateImageMagicBytes(png)).toEqual({ ok: true, format: 'png' });
    expect(validateImageMagicBytes(jpeg)).toEqual({ ok: true, format: 'jpeg' });
    expect(validateImageMagicBytes(webp)).toEqual({ ok: true, format: 'webp' });
  });

  it('rejeita bytes vazios, HTML/texto disfarçado e arquivo acima de 2 MB', () => {
    expect(validateImageMagicBytes(new Uint8Array([]))).toMatchObject({
      ok: false,
      code: 'EMPTY_IMAGE',
    });

    const fakePng = new TextEncoder().encode('<script>alert(1)</script>');
    expect(validateImageMagicBytes(fakePng)).toMatchObject({
      ok: false,
      code: 'INVALID_IMAGE_MAGIC',
    });

    const oversized = new Uint8Array(2 * 1024 * 1024 + 1);
    oversized.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(validateImageMagicBytes(oversized)).toMatchObject({
      ok: false,
      code: 'IMAGE_TOO_LARGE',
    });
  });
});
