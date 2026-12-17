export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'SILACIA-App');
  }
  return fetch(input, {
    ...init,
    credentials: 'include',
    headers,
  });
}
