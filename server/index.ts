import express from 'express';
import type { Request, Response } from 'express';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminView, execute, GameError, homeView, parseCommand, planImport, confirmImport, previewResults, viewLobby } from './game.ts';
import { demoState } from './state.ts';
import type { State } from './state.ts';
import type { Person } from '../src/model.ts';
import { postgresStore, sqliteStore } from './store.ts';
import { secureEqual, sendTelegram, validateTelegram } from './telegram.ts';

const mode = process.env.APP_MODE ?? 'demo';
if (mode !== 'demo' && mode !== 'telegram') throw new Error('APP_MODE must be demo or telegram');
const demo = mode === 'demo';
const built = process.argv.includes('--production');
const port = Number(process.env.PORT ?? 5173);
const origin = demo ? null : new URL(required('APP_URL'));
if (origin && origin.protocol !== 'https:') throw new Error('APP_URL must use HTTPS');
const miniApp = !demo && process.env.MINI_APP_URL?.trim() ? new URL(process.env.MINI_APP_URL.trim()) : origin;
if (miniApp && (miniApp.protocol !== 'https:' || miniApp.username || miniApp.password)) throw new Error('MINI_APP_URL must use HTTPS');
const secret = demo ? randomBytes(32).toString('hex') : required('SESSION_SECRET', 32);
const token = demo ? '' : required('TELEGRAM_BOT_TOKEN');
const webhookSecret = demo ? '' : (process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? '');
const serviceUrl = demo ? '' : required('SUPABASE_URL');
const publishableKey = demo ? '' : required('SUPABASE_PUBLISHABLE_KEY');
const dataPath = resolve(process.env.DATA_DIR ?? '.data');
const service = demo ? null : createClient(serviceUrl, required('SUPABASE_SECRET_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
const store = demo ? sqliteStore(resolve(dataPath, 'demo.sqlite'), demoState) : await postgresStore(required('DATABASE_URL'));
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  if (req.method === 'POST' && req.path.startsWith('/api/') && req.path !== '/api/telegram/webhook') {
    const allowed = origin?.origin ?? req.protocol + '://' + req.get('host');
    if ((!demo && (!req.is('application/json') || req.get('X-Mafia-Fantasy') !== '1')) || (req.headers.origin && req.headers.origin !== allowed)) return next(new GameError(403, 'Недопустимый источник запроса'));
  }
  next();
});
app.use(express.json({ limit: '4.2mb' }));
const subscriptions = new Map<string, Set<Response>>();

function required(key: string, min = 1) {
  const value = process.env[key]?.trim();
  if (!value || value.length < min) throw new Error('Set ' + key + ' in the server environment');
  return value;
}
function sign(text: string) { return createHmac('sha256', secret).update(text).digest('base64url'); }
function setSession(res: Response, id: string) {
  const claims = id + '.' + (Date.now() + 8 * 3_600_000);
  res.cookie('mf_session', claims + '.' + sign(claims), {
    secure: !demo, httpOnly: true, sameSite: demo ? 'lax' : 'none', partitioned: !demo, maxAge: 8 * 3_600_000, path: '/',
  });
}
function sessionUser(req: Request, state: State): Person {
  const demoUser = demo ? req.get('X-Demo-User') ?? ((req.path === '/api/events' || req.path.startsWith('/uploads/')) ? req.query.demoUser : undefined) : undefined;
  if (typeof demoUser === 'string' && Object.hasOwn(state.people, demoUser)) return state.people[demoUser];
  const raw = req.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith('mf_session='))?.slice(11);
  const [id, expires, signature] = raw?.split('.') ?? [];
  if (id && Number(expires) > Date.now() && signature && secureEqual(sign(id + '.' + expires), signature) && Object.hasOwn(state.people, id)) {
    const person = state.people[id];
    if (!demo && (person.blocked || person.test)) throw new GameError(403, 'Доступ закрыт');
    return person;
  }
  if (demo) return state.people.u1;
  throw new GameError(401, 'Войдите через Telegram');
}
function signal(users: string[] = []) {
  for (const id of new Set(users)) for (const response of subscriptions.get(id) ?? []) {
    response.write('event: change\ndata: {}\n\n');
  }
}
const telegramSessions = new Map<string, { id: string; access: string; expires: number }>();
const pendingIdentities = new Map<string, Promise<{ id: string; access: string; expires: number }>>();
async function supabaseSession(telegramId: string) {
  const cached = telegramSessions.get(telegramId);
  if (cached && cached.expires > Date.now() + 60_000) return cached;
  const pending = pendingIdentities.get(telegramId);
  if (pending) return pending;
  if (!service) throw new GameError(404, 'Telegram недоступен в деморежиме');
  const provision = async () => {
    const email = 't' + telegramId + '@identity.mafia-fantasy.invalid';
    const link = await service.auth.admin.generateLink({ type: 'magiclink', email });
    if (link.error || !link.data.properties.hashed_token) throw new GameError(502, 'Supabase Auth не создал сессию');
    const auth = createClient(serviceUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const verified = await auth.auth.verifyOtp({ type: 'email', token_hash: link.data.properties.hashed_token });
    const session = verified.data.session;
    if (verified.error || !session) throw new GameError(502, 'Supabase Auth не подтвердил сессию');
    const identity = { id: session.user.id, access: session.access_token, expires: (session.expires_at ?? 0) * 1000 };
    telegramSessions.set(telegramId, identity);
    return identity;
  };
  const task = provision().finally(() => pendingIdentities.delete(telegramId));
  pendingIdentities.set(telegramId, task);
  return task;
}
app.post('/api/session', async (req, res) => {
  if (demo) {
    const id = z.string().max(64).parse(req.body.userId);
    if (!Object.hasOwn((await store.read()).people, id)) throw new GameError(404, 'Тестовый пользователь не найден');
    setSession(res, id);
    return res.json({ ok: true });
  }
  const user = validateTelegram(z.string().min(1).max(16_000).parse(req.body.initData), token);
  const telegramId = String(user.id);
  const people = Object.values((await store.read()).people);
  if (people.some(person => person.telegramId === telegramId && person.blocked)) throw new GameError(403, 'Доступ закрыт');
  const identity = await supabaseSession(telegramId);
  const { result } = await store.write(state => {
    const previous = Object.values(state.people).find(person => person.telegramId === telegramId);
    if (previous?.blocked) throw new GameError(403, 'Доступ закрыт');
    const id = previous?.id ?? identity.id;
    state.people[id] = { ...previous, id, name: [user.first_name, user.last_name].filter(Boolean).join(' '),
      telegramId, authId: identity.id, username: user.username, lastSeen: new Date().toISOString(),
      avatar: user.photo_url?.startsWith('https://') ? user.photo_url : undefined };
    return { result: id };
  });
  setSession(res, result);
  return res.json({ ok: true });
});
app.get('/api/realtime-token', async (req, res) => {
  const user = sessionUser(req, await store.read());
  if (!user.telegramId) throw new GameError(404, 'Сервис недоступен');
  const identity = await supabaseSession(user.telegramId);
  if (identity.id !== user.authId) throw new GameError(401, 'Откройте приложение заново из Telegram');
  res.json({ access: identity.access, expires: identity.expires });
});
app.get('/api/home', async (req, res) => {
  const state = await store.read();
  const user = sessionUser(req, state);
  const home = homeView(state, user, demo);
  res.json({ ...home, realtime: demo ? undefined : { url: serviceUrl, key: publishableKey, userId: user.authId } });
});
app.get('/api/lobbies/:id', async (req, res) => {
  const state = await store.read();
  res.json(viewLobby(state, req.params.id, sessionUser(req, state)));
});
app.get('/api/admin', async (req, res) => {
  const state = await store.read();
  res.json(adminView(state, sessionUser(req, state)));
});
app.post('/api/admin/preview', async (req, res) => {
  const state = await store.read();
  res.json(previewResults(state, sessionUser(req, state), req.body));
});
const importInput = z.object({
  tournamentId: z.string().max(64), file: z.string().trim().min(1).max(255),
  csv: z.string().min(1).max(1_800_000), aliases: z.record(z.string().max(100), z.string().max(64)),
});
function importPreviewToken(input: z.infer<typeof importInput>, user: Person, base: string) {
  const digest = createHash('sha256').update(input.csv).digest('hex');
  return sign(JSON.stringify([user.id, input.tournamentId, input.file, digest, Object.entries(input.aliases).sort(), base]));
}
app.post('/api/admin/import/preview', async (req, res) => {
  const input = importInput.parse(req.body);
  const state = await store.read();
  const user = sessionUser(req, state);
  const { base, rows, ...preview } = planImport(state, user, input.tournamentId, input.csv, input.aliases);
  res.json({ ...preview, errors: preview.errors.slice(0, 50), recordCount: rows.length,
    proof: importPreviewToken(input, user, base) });
});
app.post('/api/admin/import/confirm', async (req, res) => {
  const input = importInput.extend({ proof: z.string().length(43), allowMissing: z.boolean(), final: z.boolean() }).parse(req.body);
  const { users } = await store.write(state => {
    const user = sessionUser(req, state);
    const plan = planImport(state, user, input.tournamentId, input.csv, input.aliases);
    if (!secureEqual(input.proof, importPreviewToken(input, user, plan.base))) {
      throw new GameError(409, 'Данные изменились. Проверьте CSV ещё раз');
    }
    const result = confirmImport(state, user, input.tournamentId, input.file, plan, input.allowMissing, input.final);
    return { result, users: result.users };
  });
  if (demo) signal(users);
  res.json({ ok: true });
});
app.post('/api/actions', async (req, res) => {
  const command = parseCommand(req.body);
  const { result, users } = await store.write(state => {
    const result = execute(state, sessionUser(req, state), command);
    return { result, users: result.users };
  });
  if (demo) signal(users);
  if (result.error) throw result.error;
  res.json({ ok: true, id: result.id, replayed: result.replayed });
});
app.get('/api/events', async (req, res) => {
  if (!demo) throw new GameError(404, 'Используйте Supabase Realtime');
  const user = sessionUser(req, await store.read());
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const clients = subscriptions.get(user.id) ?? new Set<Response>();
  subscriptions.set(user.id, clients);
  clients.add(res);
  res.write('retry: 1000\nevent: ready\ndata: {}\n\n');
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 10_000);
  res.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
    if (!clients.size) subscriptions.delete(user.id);
  });
});

const mimeTypes = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
function fileType(buffer: Buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpg';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
}
app.post('/api/images', async (req, res) => {
  const actor = sessionUser(req, await store.read());
  if (!actor.admin) throw new GameError(403, 'Требуются права администратора');
  const bytes = Buffer.from(z.base64().max(4_194_304).parse(req.body.content), 'base64');
  const ext = fileType(bytes);
  if (!ext || bytes.length > 3 * 1024 * 1024) throw new GameError(400, 'Загрузите JPG, PNG или WebP до 3 МБ');
  const name = randomUUID() + '.' + ext;
  if (service) {
    const { error } = await service.storage.from('fantasy-media').upload(name, bytes, { contentType: mimeTypes[ext] });
    if (error) throw new GameError(502, 'Хранилище не приняло изображение');
  } else {
    await mkdir(resolve(dataPath, 'uploads'), { recursive: true });
    await writeFile(resolve(dataPath, 'uploads', name), bytes, { flag: 'wx' });
  }
  const expiry = Date.now() + 60 * 60_000;
  res.json({ image: '/uploads/' + name, preview: expiry + '.' + sign(actor.id + '/' + name + '/' + expiry) });
});
app.get('/uploads/:name', async (req, res) => {
  const name = req.params.name;
  if (!/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(name)) throw new GameError(404, 'Изображение не найдено');
  const state = await store.read();
  const user = sessionUser(req, state);
  const path = '/uploads/' + name;
  const canManage = (id: string) => Boolean(demo && user.admin || user.role || user.manages?.includes(id));
  const preview = typeof req.query.preview === 'string' ? req.query.preview.split('.') : [];
  const canPreview = user.admin && Number(preview[0]) > Date.now() &&
    secureEqual(preview[1] ?? '', sign(user.id + '/' + name + '/' + preview[0]));
  const visible = canPreview || Object.values(state.tournaments).some(tournament => {
    if (tournament.deletedAt || tournament.test && user.role !== 'owner') return false;
    const admin = canManage(tournament.id);
    if (tournament.draft && !admin) return false;
    if (tournament.cover === path) return true;
    const rooms = Object.values(state.lobbies).filter(lobby => lobby.tournamentId === tournament.id && !lobby.deletedAt && !lobby.cancelled && (
      lobby.members.includes(user.id) || lobby.allowSpectators && ['playing', 'completed'].includes(lobby.stage)));
    return (admin || rooms.length > 0) && tournament.roster.some(entry => (entry.image || state.players[entry.playerId]?.image) === path)
      || (admin || rooms.some(lobby => !['recruiting', 'draft'].includes(lobby.stage))) && tournament.abilities.some(ability => ability.image === path);
  }) || (demo && user.admin || Boolean(user.role)) && (
    Object.values(state.players).some(player => player.image === path) || Object.values(state.abilities).some(ability => ability.image === path));
  if (!visible) throw new GameError(404, 'Изображение не найдено');
  res.set('Cache-Control', 'private, no-store');
  if (service) {
    const { data, error } = await service.storage.from('fantasy-media').download(name);
    if (error || !data) throw new GameError(404, 'Изображение не найдено');
    res.type(mimeTypes[name.split('.').at(-1) as keyof typeof mimeTypes]).send(Buffer.from(await data.arrayBuffer()));
  } else {
    res.sendFile(name, { root: resolve(dataPath, 'uploads'), cacheControl: false });
  }
});

app.post('/api/telegram/webhook', async (req, res) => {
  if (demo || !miniApp || !webhookSecret || !secureEqual(req.get('x-telegram-bot-api-secret-token') ?? '', webhookSecret)) throw new GameError(404, 'Маршрут не найден');
  const message = req.body?.message;
  if (message?.chat?.type === 'private' && Number.isSafeInteger(message.chat.id) && /^\/start(?:\s|$)/.test(message.text ?? '')) {
    const delivery = await sendTelegram(token, String(message.chat.id), 'Соберите команду для турнира по спортивной мафии.', miniApp.href);
    if (!delivery.ok && delivery.retry) throw new GameError(503, 'Telegram временно недоступен');
  }
  res.sendStatus(200);
});
if (!demo && miniApp) {
  let sending = false;
  setInterval(async () => {
    if (sending) return;
    sending = true;
    try {
      const now = Date.now();
      if (!(await store.hasDueNotice(now))) return;
      const { result } = await store.write(state => {
        const next = state.outbox.find(item => item.due <= now);
        if (!next) return { result: null };
        next.attempts++;
        next.state = 'processing';
        next.due = now + 60_000;
        const person = state.people[next.recipient];
        const room = next.lobbyId ? state.lobbies[next.lobbyId] : undefined;
        const tournament = next.tournamentId ? state.tournaments[next.tournamentId] : undefined;
        const allowed = !person?.blocked && !room?.cancelled && !room?.deletedAt && !tournament?.test && !tournament?.deletedAt
          && (next.key?.startsWith('draft_turn:') && !next.tournamentId || !next.kind || person?.notifications?.[next.kind] !== false);
        return { result: { next, telegramId: allowed ? person?.telegramId : undefined } };
      });
      if (!result) return;
      const { next, telegramId } = result;
      const link = new URL(miniApp.href);
      if (next.lobbyId) link.searchParams.set('lobby', next.lobbyId);
      const delivery = telegramId ? await sendTelegram(token, telegramId, next.text, link.href).catch(() => ({ ok: false, retry: true, delay: 0 }))
        : { ok: false, retry: false, delay: 0 };
      await store.write(state => {
        const item = state.outbox.find(item => item.id === next.id);
        if (item?.attempts === next.attempts) {
          state.deliveries?.push({ id: item.id, attempts: item.attempts, ok: delivery.ok,
            messageId: 'messageId' in delivery && typeof delivery.messageId === 'number' ? delivery.messageId : undefined });
          if (delivery.ok || !delivery.retry || item.attempts >= 6) item.state = delivery.ok ? 'sent' : 'failed';
          else {
            item.state = 'pending';
            item.due = Date.now() + Math.max(delivery.delay, 5000 * 2 ** item.attempts);
          }
        }
        return { result: true };
      });
    } catch { console.error('Telegram outbox processing failed'); }
    finally { sending = false; }
  }, 1500).unref();
}
app.use('/api', (_req, _res, next) => next(new GameError(404, 'Маршрут не найден')));
if (built) {
  app.use(express.static(resolve('dist')));
  app.get('/{*path}', (_req, res) => res.sendFile(resolve('dist/index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'spa' });
  app.use(vite.middlewares);
}
app.use((error: unknown, _req: Request, res: Response, next: express.NextFunction) => {
  if (res.headersSent) return next(error);
  if (error instanceof GameError) return res.status(error.status).json({ error: error.message });
  if (error instanceof z.ZodError) return res.status(400).json({ error: 'Проверьте данные запроса' });
  const status = (error as { status?: number } | null)?.status;
  if (status && status >= 400 && status < 500) return res.status(status).json({ error: 'Не удалось обработать запрос' });
  console.error('Request failed', (error as { code?: string } | null)?.code ?? 'internal');
  res.status(500).json({ error: 'Сервер не смог выполнить запрос. Попробуйте ещё раз' });
});
app.listen(port, process.env.HOST ?? '127.0.0.1', () => {
  console.log('Mafia Fantasy: http://' + (process.env.HOST ?? '127.0.0.1') + ':' + port + ' (' + (demo ? 'demo' : 'telegram') + ')');
});
