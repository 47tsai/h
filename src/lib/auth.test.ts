import { describe, expect, it } from 'vitest';
import { base64Url, buildAuthorizeUrl } from './auth';

describe('Chi Auth PKCE helpers', () => {
  it('encodes bytes as unpadded base64url', () => {
    expect(base64Url(new Uint8Array([251, 255, 254]))).toBe('-__-');
    expect(base64Url(new Uint8Array([104, 105]))).toBe('aGk');
  });

  it('builds the authorize URL with PKCE S256 parameters', () => {
    const url = new URL(buildAuthorizeUrl('client-1', 'challenge-1', 'state-1', 'https://h.chi.qzz.io/'));
    expect(url.origin + url.pathname).toBe('https://auth.chi.qzz.io/api/authorize');
    expect(url.searchParams.get('client_id')).toBe('client-1');
    expect(url.searchParams.get('redirect_uri')).toBe('https://h.chi.qzz.io/');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('state-1');
  });
});
