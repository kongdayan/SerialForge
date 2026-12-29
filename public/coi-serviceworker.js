/* Scoped opt-in Cross-Origin Isolation Service Worker for SerialForge SharedArrayBuffer Turbo Mode */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') {
    return;
  }
  event.respondWith(
    fetch(req).then((response) => {
      if (!response || response.status === 0 || response.type === 'opaque') {
        return response;
      }
      const headers = new Headers(response.headers);
      headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      const nullBody = [101, 204, 205, 304].includes(response.status);
      return new Response(nullBody ? null : response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    })
  );
});
