import { describe, expect, it } from 'vitest';
import {
  ALLOWED_STATIC_DESTINATIONS,
  SW_CACHE_NAME,
  classifySwRequest,
  shouldCacheResponse,
  type SwRequestDescriptor,
} from './sw-policy';

const ORIGIN = 'https://guara.local';

function makeRequest(overrides: Partial<SwRequestDescriptor> = {}): SwRequestDescriptor {
  return {
    url: `${ORIGIN}/assets/index.js`,
    method: 'GET',
    destination: 'script',
    origin: ORIGIN,
    ...overrides,
  };
}

describe('sw-policy (REACT-SW-001)', () => {
  it('restringe destinos estáticos permitidos e expõe nome versionado do cache', () => {
    expect(SW_CACHE_NAME).toBe('guara-static-v1');
    expect([...ALLOWED_STATIC_DESTINATIONS].sort()).toEqual(['font', 'image', 'script', 'style']);
  });

  it('usa cache-first para fontes .woff2 da mesma origem', () => {
    const req = makeRequest({
      url: `${ORIGIN}/assets/fonts/ibm-plex-sans-latin-400-normal.woff2`,
      destination: 'font',
    });
    expect(classifySwRequest(req)).toBe('cache-first');
  });

  it('usa stale-while-revalidate para scripts, estilos e imagens estáticos mesma origem', () => {
    expect(classifySwRequest(makeRequest({ destination: 'script', url: `${ORIGIN}/assets/app.js` }))).toBe(
      'stale-while-revalidate',
    );
    expect(classifySwRequest(makeRequest({ destination: 'style', url: `${ORIGIN}/assets/app.css` }))).toBe(
      'stale-while-revalidate',
    );
    expect(classifySwRequest(makeRequest({ destination: 'image', url: `${ORIGIN}/guara-mark.svg` }))).toBe(
      'stale-while-revalidate',
    );
  });

  it('nunca cacheia /api/v1/sync ou qualquer rota de API', () => {
    const syncReq = makeRequest({
      url: `${ORIGIN}/api/v1/sync`,
      destination: '',
    });
    expect(classifySwRequest(syncReq)).toBe('network-only');
    expect(shouldCacheResponse(syncReq, { ok: true, type: 'basic' })).toBe(false);

    const apiImageReq = makeRequest({
      url: `${ORIGIN}/api/v1/assets/avatar.png`,
      destination: 'image',
    });
    expect(classifySwRequest(apiImageReq)).toBe('network-only');
  });

  it('nunca cacheia URLs com token, otp ou header Authorization', () => {
    const tokenReq = makeRequest({
      url: `${ORIGIN}/assets/doc.js?token=secreto-123`,
      destination: 'script',
    });
    expect(classifySwRequest(tokenReq)).toBe('network-only');
    expect(shouldCacheResponse(tokenReq, { ok: true, type: 'basic' })).toBe(false);

    const authReq = makeRequest({
      url: `${ORIGIN}/assets/app.js`,
      destination: 'script',
      hasAuthorizationHeader: true,
    });
    expect(classifySwRequest(authReq)).toBe('network-only');
  });

  it('nunca cacheia navegação HTML, métodos não-GET ou origens externas', () => {
    expect(
      classifySwRequest(makeRequest({ destination: 'document', url: `${ORIGIN}/hoje` })),
    ).toBe('network-only');
    expect(
      classifySwRequest(makeRequest({ method: 'POST', url: `${ORIGIN}/assets/app.js` })),
    ).toBe('network-only');
    expect(
      classifySwRequest(makeRequest({ url: 'https://externo.exemplo/app.js', origin: ORIGIN })),
    ).toBe('network-only');
  });

  it('recusa armazenar respostas com no-store, private, Set-Cookie ou não-ok', () => {
    const validReq = makeRequest({ url: `${ORIGIN}/assets/app.js`, destination: 'script' });
    expect(shouldCacheResponse(validReq, { ok: true, type: 'basic' })).toBe(true);
    expect(shouldCacheResponse(validReq, { ok: false, type: 'basic' })).toBe(false);
    expect(shouldCacheResponse(validReq, { ok: true, type: 'cors' })).toBe(false);
    expect(
      shouldCacheResponse(validReq, {
        ok: true,
        type: 'basic',
        headers: { 'cache-control': 'no-store' },
      }),
    ).toBe(false);
    expect(
      shouldCacheResponse(validReq, {
        ok: true,
        type: 'basic',
        headers: { 'cache-control': 'private, max-age=60' },
      }),
    ).toBe(false);
    expect(
      shouldCacheResponse(validReq, {
        ok: true,
        type: 'basic',
        headers: { 'set-cookie': 'session=abc' },
      }),
    ).toBe(false);
  });
});
