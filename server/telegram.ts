import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { GameError } from './game.ts';

export function secureEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
const telegramUser = z.object({ id: z.int().positive(), first_name: z.string().min(1).max(128), last_name: z.string().max(128).optional(),
  photo_url: z.url().optional(), username: z.string().max(64).optional() });
export function validateTelegram(initData: string, token: string, now = Date.now()) {
  const query = new URLSearchParams(initData);
  const hash = query.get('hash');
  const authDate = Number(query.get('auth_date'));
  if (!hash || !/^[a-f\d]{64}$/i.test(hash) || !Number.isSafeInteger(authDate) || now / 1000 - authDate > 600
    || authDate - now / 1000 > 30 || new Set(query.keys()).size !== [...query.keys()].length) {
    throw new GameError(401, 'Откройте приложение заново из Telegram');
  }
  query.delete('hash');
  query.sort();
  const data = [...query].map(([key, value]) => key + '=' + value).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  if (!secureEqual(createHmac('sha256', secret).update(data).digest('hex'), hash.toLowerCase())) {
    throw new GameError(401, 'Не удалось подтвердить вход через Telegram');
  }
  try { return telegramUser.parse(JSON.parse(query.get('user') ?? 'null')); }
  catch { throw new GameError(401, 'В данных Telegram отсутствует пользователь'); }
}

export async function sendTelegram(token: string, chatId: string, text: string, url: string, label = 'Открыть Mafia Fantasy') {
  const response = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ chat_id: chatId, text, reply_markup: { inline_keyboard: [[{ text: label, web_app: { url } }]] } }),
  });
  const data = await response.json().catch(() => null);
  if (response.ok && data?.ok) return { ok: true, retry: false, delay: 0, messageId: Number.isSafeInteger(data.result?.message_id) ? Number(data.result.message_id) : undefined };
  return { ok: false, retry: response.ok || response.status === 408 || response.status === 429 || response.status >= 500,
    delay: Math.max(0, Number(data?.parameters?.retry_after) || 0) * 1000 };
}
