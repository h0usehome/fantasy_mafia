import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../cloudflare/mini-app-worker.mjs';

const entry = 'https://mini-app.example';
const render = 'https://fantasy-mafia.onrender.com';
const env = { ASSETS: { fetch: request => new Response(new URL(request.url).pathname) } };

test('Cloudflare отдаёт интерфейс и заменяет страницу запуска Render на служебный JSON', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    new Response('Render Application Loading', { headers: { 'Content-Type': 'text/html' } }));
  const shell = await worker.fetch(new Request(entry + '/?lobby=table'), env);
  assert.equal(await shell.text(), '/');
  assert.equal(upstream.mock.callCount(), 0);

  const response = await worker.fetch(new Request(entry + '/api/home'), env);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal((await response.json()).code, 'upstream_unavailable');
  assert.equal(String(upstream.mock.calls[0].arguments[0]), render + '/api/home');
});

test('Cloudflare сохраняет тело, статус и cookie сессии и проверяет POST Origin', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url), render + '/api/session');
    assert.equal(init.headers.get('Origin'), render);
    assert.equal(init.headers.get('Cookie'), 'mf_session=example');
    assert.deepEqual(await new Response(init.body).json(), { initData: 'fixture' });
    assert.equal(init.redirect, 'manual');
    return Response.json({ ok: true }, {
      headers: { 'Set-Cookie': 'mf_session=next; Path=/; Secure; HttpOnly; SameSite=None; Partitioned' },
    });
  });
  const post = (origin, path = '/api/session') => worker.fetch(new Request(entry + path, {
    method: 'POST', headers: { Origin: origin, Cookie: 'mf_session=example', 'Content-Type': 'application/json', 'X-Mafia-Fantasy': '1' },
    body: JSON.stringify({ initData: 'fixture' }),
  }), env);
  assert.equal((await post('https://other.example')).status, 403);
  assert.equal((await post(entry, '/api/telegram/webhook')).status, 404);
  assert.equal(upstream.mock.callCount(), 0);

  const response = await post(entry);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('Set-Cookie'), 'mf_session=next; Path=/; Secure; HttpOnly; SameSite=None; Partitioned');
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(upstream.mock.callCount(), 1);
});
