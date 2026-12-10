const render = new URL('https://fantasy-mafia.onrender.com');
const apiRead = /^\/api\/(?:home|realtime-token|admin|lobbies\/[a-z0-9-]+)$/;
const apiWrite = /^\/api\/(?:session|images|actions|admin\/import\/(?:preview|confirm))$/;
const image = /^\/uploads\/[a-f0-9-]{36}\.(?:jpg|png|webp)$/;
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function problem(status, error, extra = {}) {
  return Response.json({ error, ...extra }, { status, headers: privateHeaders });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const write = request.method === 'POST';
    const read = request.method === 'GET' || request.method === 'HEAD';
    const api = url.pathname.startsWith('/api/');
    if (!(api || url.pathname.startsWith('/uploads/'))) {
      return env.ASSETS.fetch(request);
    }
    if (!(read && (apiRead.test(url.pathname) || image.test(url.pathname)) || write && apiWrite.test(url.pathname))) {
      return problem(404, 'Маршрут не найден');
    }
    if (write) {
      const origin = request.headers.get('Origin');
      if ((origin && origin !== url.origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site' ||
        request.headers.get('X-Mafia-Fantasy') !== '1' ||
        request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
        return problem(403, 'Недопустимый источник запроса');
      }
    }

    const upstream = new URL(render);
    upstream.pathname = url.pathname;
    upstream.search = url.search;
    const headers = new Headers({ Accept: api ? 'application/json' : 'image/*' });
    const cookies = request.headers.get('Cookie');
    if (cookies) headers.set('Cookie', cookies);
    if (write) {
      headers.set('Content-Type', 'application/json');
      headers.set('X-Mafia-Fantasy', '1');
      headers.set('Origin', render.origin);
    }

    let response;
    try {
      response = await fetch(upstream, {
        method: request.method, headers, body: write ? request.body : undefined,
        redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(8000),
        ...(write ? { duplex: 'half' } : {}),
      });
    } catch {
      return problem(503, 'Сервер пока недоступен', { code: 'upstream_unavailable' });
    }

    // Render returns HTML during wake-up. Keep the Mini App on our own screen.
    const contentType = response.headers.get('Content-Type') ?? '';
    const json = /^application\/json(?:;|$)/i.test(contentType);
    const photo = !api && /^image\/(?:jpeg|png|webp)(?:;|$)/i.test(contentType);
    if (response.status >= 300 && response.status < 400 || !(json || photo)) {
      await response.body?.cancel().catch(() => {});
      return problem(503, 'Сервер пока недоступен', { code: 'upstream_unavailable' });
    }

    const outgoing = new Response(response.body, response);
    for (const [name, value] of Object.entries(privateHeaders)) outgoing.headers.set(name, value);
    return outgoing;
  },
};
