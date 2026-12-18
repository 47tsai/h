// Chi Auth OAuth + PKCE（比照 nav 模式）。
// client_id 是公開識別碼（非密鑰），已登記的預設值直接寫在程式裡，
// 建置不需帶任何變數；PUBLIC_CHI_AUTH_CLIENT_ID 僅供覆寫。
// access token 只存 sessionStorage，關分頁即失效。

const AUTHORIZATION_ENDPOINT = 'https://auth.chi.qzz.io/api/authorize';
const TOKEN_ENDPOINT = 'https://auth.chi.qzz.io/api/token';
const USERINFO_ENDPOINT = 'https://auth.chi.qzz.io/api/userinfo';

const TOKEN_KEY = 'h-tools-chi-auth-token';
const STATE_KEY = 'h-tools-chi-auth-state';
const VERIFIER_KEY = 'h-tools-chi-auth-verifier';

const DEFAULT_CLIENT_ID = '0Q5GFATIyM4tWxh7kn2K1GVOSS5BSnuV';

export const chiAuthClientId = (import.meta.env.PUBLIC_CHI_AUTH_CLIENT_ID ?? '').trim() || DEFAULT_CLIENT_ID;

export function isChiAuthConfigured(): boolean {
  return chiAuthClientId.length > 0;
}

function redirectUri(): string {
  return window.location.origin + '/';
}

export function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function buildAuthorizeUrl(clientId: string, challenge: string, state: string, redirect: string): string {
  const url = new URL(AUTHORIZATION_ENDPOINT);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirect);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  return url.toString();
}

export function getStoredToken(): string {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function clearStoredToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // sessionStorage 不可用時 token 本來就存不住。
  }
}

export async function beginChiAuthLogin(): Promise<void> {
  if (!isChiAuthConfigured()) {
    throw new Error('Chi Auth 尚未設定，同步登入停用中。');
  }
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
  const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(STATE_KEY, state);
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64Url(new Uint8Array(digest));
  window.location.assign(buildAuthorizeUrl(chiAuthClientId, challenge, state, redirectUri()));
}

// 處理授權回跳（?code= / ?error=）。非回跳時回傳 null；
// 成功回傳 access token 並存入 sessionStorage；失敗丟中文錯誤。
export async function finishChiAuthLoginIfCallback(): Promise<string | null> {
  const current = new URL(window.location.href);
  const code = current.searchParams.get('code');
  const oauthError = current.searchParams.get('error');
  if (!code && !oauthError) return null;

  const description = current.searchParams.get('error_description');
  const returnedState = current.searchParams.get('state') ?? '';
  for (const key of ['code', 'state', 'error', 'error_description']) current.searchParams.delete(key);
  window.history.replaceState({}, document.title, current.pathname + current.search + current.hash);

  const expectedState = sessionStorage.getItem(STATE_KEY) ?? '';
  const verifier = sessionStorage.getItem(VERIFIER_KEY) ?? '';
  sessionStorage.removeItem(STATE_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);

  if (oauthError) {
    throw new Error(description
      ? 'Chi Auth 授權未完成：' + description.slice(0, 240)
      : 'Chi Auth 授權未完成，你可以重新登入。');
  }
  if (!isChiAuthConfigured()) throw new Error('Chi Auth 尚未設定，同步登入停用中。');
  if (!expectedState || returnedState !== expectedState || !verifier) {
    throw new Error('Chi Auth state 驗證失敗，請重新登入。');
  }

  let tokenBody: { access_token?: string; error?: string };
  try {
    const response = await fetch(TOKEN_ENDPOINT + '?client_id=' + encodeURIComponent(chiAuthClientId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: chiAuthClientId,
        code,
        redirect_uri: redirectUri(),
        code_verifier: verifier,
      }),
    });
    tokenBody = await response.json().catch(() => ({}));
    if (!response.ok || !tokenBody.access_token) {
      throw new Error(tokenBody.error || '授權碼交換失敗，請重新登入。');
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('授權碼')) throw error;
    throw new Error('無法連線 Chi Auth，請檢查網路後重新登入。');
  }

  let user: { sub?: string; aud?: string };
  try {
    const response = await fetch(USERINFO_ENDPOINT + '?client_id=' + encodeURIComponent(chiAuthClientId), {
      headers: { authorization: 'Bearer ' + tokenBody.access_token },
    });
    user = await response.json().catch(() => ({}));
    if (!response.ok || user.sub !== 'chi-owner' || user.aud !== chiAuthClientId) {
      throw new Error('Chi Auth 身分驗證失敗，請重新登入。');
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('身分驗證')) throw error;
    throw new Error('無法連線 Chi Auth，請檢查網路後重新登入。');
  }

  sessionStorage.setItem(TOKEN_KEY, tokenBody.access_token);
  return tokenBody.access_token;
}
