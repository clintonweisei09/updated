import { auth, getCachedGoogleAccessToken } from './firebase.ts';

type ApiFetchOptions = RequestInit & {
  includeGoogleAccessToken?: boolean;
  googleAccessToken?: string | null;
};

function attachGoogleAccessToken(
  headers: Headers,
  options: ApiFetchOptions,
  requirePresent: boolean
): BodyInit | null | undefined {
  if (!options.includeGoogleAccessToken) {
    return options.body;
  }

  const googleToken = options.googleAccessToken || getCachedGoogleAccessToken();
  if (!googleToken) {
    if (requirePresent) {
      throw new Error('Missing Google OAuth access token. Reconnect Gmail first.');
    }
    return options.body;
  }

  headers.set('x-google-access-token', googleToken);

  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && typeof options.body === 'string') {
    try {
      const parsed = JSON.parse(options.body) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && !parsed.googleAccessToken) {
        return JSON.stringify({ ...parsed, googleAccessToken: googleToken });
      }
    } catch {
      // Non-JSON body; header carries token
    }
  }

  return options.body;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in first.');
  }

  const idToken = await user.getIdToken();
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${idToken}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const body = attachGoogleAccessToken(headers, options, true);

  const response = await fetch(url, {
    ...options,
    body,
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : { error: await response.text() };

  if (!response.ok) {
    throw new Error(data?.error || `Request failed with status ${response.status}`);
  }

  return data as T;
}

export async function apiFetchRaw<T = unknown>(
  url: string,
  options: ApiFetchOptions = {}
): Promise<{ httpStatus: number; ok: boolean; data: T }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in first.');
  }

  const idToken = await user.getIdToken();
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${idToken}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const body = attachGoogleAccessToken(headers, options, false);

  const response = await fetch(url, {
    ...options,
    body,
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  const data = (
    contentType.includes('application/json')
      ? await response.json()
      : { error: await response.text() }
  ) as T;

  return {
    httpStatus: response.status,
    ok: response.ok,
    data,
  };
}
