import assert from 'node:assert/strict';
import { timingSafeEqual } from 'node:crypto';
import { test } from 'node:test';
import worker from '../cloudflare/telegram-worker.mjs';

// Node's Web Crypto omits this Cloudflare extension.
crypto.subtle.timingSafeEqual ??= timingSafeEqual;

const env = {
  APP_URL: 'https://mini-app.example/',
  TELEGRAM_BOT_TOKEN: '12345:mock_bot_token',
  TELEGRAM_WEBHOOK_SECRET: 'Qa_02-',
};
const url = 'https://worker.example/api/telegram/webhook';
const update = { update_id: 12, message: { chat: { type: 'private', id: 135 }, text: '/start invite' } };
function webhook(body = update, secret = env.TELEGRAM_WEBHOOK_SECRET) {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test('Cloudflare: принимает только POST на webhook с правильным секретом', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }));
  assert.equal((await worker.fetch(new Request('https://worker.example/'), env)).status, 404);
  const get = await worker.fetch(new Request(url), env);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('Allow'), 'POST');
  assert.equal((await worker.fetch(webhook(update, 'Qa_03-'), env)).status, 403);
  assert.equal((await worker.fetch(webhook(update, ''), env)).status, 403);
  assert.equal((await worker.fetch(webhook('broken JSON'), env)).status, 400);
  assert.equal((await worker.fetch(webhook({ ...update, update_id: -1 }), env)).status, 400);
  assert.equal(outbound.mock.callCount(), 0);
});

test('Cloudflare: шестисимвольный секрет и кнопка Mini App по /start', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }));
  assert.equal((await worker.fetch(webhook(), env)).status, 204);
  assert.equal(outbound.mock.callCount(), 1);
  const [endpoint, request] = outbound.mock.calls[0].arguments;
  assert.equal(endpoint, 'https://api.telegram.org/bot12345:mock_bot_token/sendMessage');
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'manual');
  assert.deepEqual(JSON.parse(request.body), {
    chat_id: 135,
    text: 'Соберите команду для турнира по спортивной мафии.',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть Mafia Fantasy', web_app: { url: 'https://mini-app.example/' } }]] },
  });
});

test('Cloudflare: пропускает посторонние события и проверяет конфигурацию', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }));
  assert.equal((await worker.fetch(webhook({ update_id: 10, callback_query: {} }), env)).status, 204);
  const group = { update_id: 11, message: { chat: { type: 'group', id: -1 }, text: '/start' } };
  assert.equal((await worker.fetch(webhook(group), env)).status, 204);
  const otherText = { ...update, message: { ...update.message, text: '/starter' } };
  assert.equal((await worker.fetch(webhook(otherText), env)).status, 204);
  assert.equal((await worker.fetch(webhook(), { ...env, APP_URL: 'http://127.0.0.1:5173' })).status, 503);
  assert.equal((await worker.fetch(webhook(), { ...env, APP_URL: 'https://user:pass@mini-app.example/' })).status, 503);
  assert.equal((await worker.fetch(webhook(), { ...env, TELEGRAM_BOT_TOKEN: '' })).status, 503);
  for (const secret of ['', 'with space', 'x'.repeat(257)]) {
    assert.equal((await worker.fetch(webhook(), { ...env, TELEGRAM_WEBHOOK_SECRET: secret })).status, 503);
  }
  assert.equal(outbound.mock.callCount(), 0);
});

test('Cloudflare: запрашивает повтор доставки при лимите и временной ошибке, завершает постоянный отказ', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('network unavailable'); });
  outbound.mock.mockImplementationOnce(async () => Response.json({
    ok: false, error_code: 429, parameters: { retry_after: 7 },
  }, { status: 429 }), 0);
  outbound.mock.mockImplementationOnce(async () => Response.json({ ok: false, error_code: 502 }, { status: 502 }), 1);
  outbound.mock.mockImplementationOnce(async () => Response.json({ ok: false, error_code: 403 }, { status: 403 }), 3);
  t.mock.method(console, 'warn', () => {});
  const throttled = await worker.fetch(webhook(), env);
  assert.equal(throttled.status, 503);
  assert.equal(throttled.headers.get('Retry-After'), '7');
  assert.equal((await worker.fetch(webhook(), env)).status, 503);
  assert.equal((await worker.fetch(webhook(), env)).status, 503);
  assert.equal((await worker.fetch(webhook(), env)).status, 204);
});

test('Cloudflare: приветственное фото с кнопкой и текст при отказе в фотографии', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }));
  const photo = 'https://mini-app.example/media/arena.webp';
  assert.equal((await worker.fetch(webhook(), { ...env, WELCOME_PHOTO_URL: photo })).status, 204);
  const [endpoint, request] = outbound.mock.calls[0].arguments;
  const body = JSON.parse(request.body);
  assert.match(endpoint, /\/sendPhoto$/);
  assert.equal(body.photo, photo);
  assert.equal(body.caption, 'Соберите команду для турнира по спортивной мафии.');
  assert.equal(body.reply_markup.inline_keyboard[0][0].web_app.url, env.APP_URL);
  outbound.mock.mockImplementationOnce(async () => Response.json({ ok: false, error_code: 400 }, { status: 400 }), 1);
  assert.equal((await worker.fetch(webhook(), { ...env, WELCOME_PHOTO_URL: photo })).status, 204);
  assert.match(outbound.mock.calls[2].arguments[0], /\/sendMessage$/);
});
