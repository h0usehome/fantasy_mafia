const webhookPath = '/api/telegram/webhook';
const encoder = new TextEncoder();

function validWebhookSecret(request, expected) {
  const received = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
  const actual = encoder.encode(received);
  const secret = encoder.encode(expected);
  return actual.byteLength === secret.byteLength && crypto.subtle.timingSafeEqual(actual, secret);
}

function miniAppUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    return undefined;
  }
}

function unavailable(retryAfter) {
  const headers = Number.isSafeInteger(retryAfter) && retryAfter > 0 ? { 'Retry-After': String(retryAfter) } : {};
  return new Response('Temporarily unavailable', { status: 503, headers });
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== webhookPath) return new Response('Not found', { status: 404 });
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });

    const webhookSecret = env.TELEGRAM_WEBHOOK_SECRET;
    if (typeof webhookSecret !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret)) return unavailable();
    if (!validWebhookSecret(request, webhookSecret)) return new Response('Forbidden', { status: 403 });

    const update = await request.json().catch(() => undefined);
    if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) {
      return new Response('Invalid Telegram update', { status: 400 });
    }

    const message = update.message;
    const chatId = message?.chat?.id;
    if (message?.chat?.type !== 'private' || !Number.isSafeInteger(chatId) || chatId <= 0
      || typeof message.text !== 'string' || !/^\/start(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(message.text)) {
      return new Response(null, { status: 204 });
    }

    const appUrl = miniAppUrl(env.APP_URL);
    const botToken = env.TELEGRAM_BOT_TOKEN;
    if (!appUrl || typeof botToken !== 'string' || !/^\d+:[A-Za-z0-9_-]+$/.test(botToken)) return unavailable();

    const greeting = 'Соберите команду для турнира по спортивной мафии.';
    const replyMarkup = { inline_keyboard: [[{ text: 'Открыть Mafia Fantasy', web_app: { url: appUrl } }]] };
    const photo = miniAppUrl(env.WELCOME_PHOTO_URL);
    async function send(method, content) {
      const response = await fetch('https://api.telegram.org/bot' + botToken + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
        body: JSON.stringify({ chat_id: chatId, ...content, reply_markup: replyMarkup }),
      });
      return { response, result: await response.json().catch(() => undefined) };
    }
    let delivery;
    try {
      if (photo) delivery = await send('sendPhoto', { photo, caption: greeting });
      if (!delivery || [400, 404].includes(delivery.result?.error_code ?? delivery.response.status)) {
        delivery = await send('sendMessage', { text: greeting });
      }
    } catch {
      return unavailable();
    }

    const { response, result } = delivery;
    if (response.ok && result?.ok === true) return new Response(null, { status: 204 });

    const apiStatus = Number.isSafeInteger(result?.error_code) ? result.error_code : response.status;
    if (apiStatus < 400 || apiStatus === 408 || apiStatus === 429 || apiStatus >= 500) {
      return unavailable(result?.parameters?.retry_after);
    }

    console.warn('Telegram rejected sendMessage', apiStatus);
    return new Response(null, { status: 204 });
  },
};
