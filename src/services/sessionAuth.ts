// Holds optional authenticated workspace Bearer token strictly in JS memory
// (never persisted to localStorage or sessionStorage).

let memoryBearerToken: string | null = null;

export function setMemorySessionToken(token: string | null): void {
  memoryBearerToken = token && token.trim() ? token.trim() : null;
}

export function getMemorySessionToken(): string | null {
  return memoryBearerToken;
}

export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (memoryBearerToken) {
    headers.Authorization = `Bearer ${memoryBearerToken}`;
  }
  return headers;
}

export function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const mergedHeaders = new Headers(init.headers ?? {});
  if (memoryBearerToken && !mergedHeaders.has('Authorization')) {
    mergedHeaders.set('Authorization', `Bearer ${memoryBearerToken}`);
  }
  return fetch(input, { ...init, headers: mergedHeaders });
}
