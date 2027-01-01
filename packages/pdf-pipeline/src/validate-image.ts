import { IMAGE_MAX_BYTES } from '@guara/core';

export type SupportedImageFormat = 'png' | 'jpeg' | 'webp';

export type ImageValidationErrorCode =
  | 'EMPTY_IMAGE'
  | 'IMAGE_TOO_LARGE'
  | 'INVALID_IMAGE_MAGIC';

export type ImageValidationResult =
  | { readonly ok: true; readonly format: SupportedImageFormat }
  | {
      readonly ok: false;
      readonly code: ImageValidationErrorCode;
      readonly message: string;
    };

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50] as const;

function matchesBytes(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (bytes.byteLength < offset + expected.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (bytes[offset + i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

export function validateImageMagicBytes(
  input: ArrayBuffer | Uint8Array,
  maxBytes: number = IMAGE_MAX_BYTES,
): ImageValidationResult {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  if (bytes.byteLength === 0) {
    return {
      ok: false,
      code: 'EMPTY_IMAGE',
      message: 'A imagem selecionada está vazia.',
    };
  }

  if (bytes.byteLength > maxBytes) {
    return {
      ok: false,
      code: 'IMAGE_TOO_LARGE',
      message: 'A imagem excede o limite máximo de 2 MB.',
    };
  }

  if (matchesBytes(bytes, 0, PNG_MAGIC)) {
    return { ok: true, format: 'png' };
  }

  if (matchesBytes(bytes, 0, JPEG_MAGIC)) {
    return { ok: true, format: 'jpeg' };
  }

  if (matchesBytes(bytes, 0, RIFF_MAGIC) && matchesBytes(bytes, 8, WEBP_MAGIC)) {
    return { ok: true, format: 'webp' };
  }

  return {
    ok: false,
    code: 'INVALID_IMAGE_MAGIC',
    message: 'Formato de imagem inválido. Envie um arquivo PNG, JPEG ou WebP válido.',
  };
}
