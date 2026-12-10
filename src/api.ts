import type { Home } from './model.ts';
import type { Command } from '../server/game.ts';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string, readonly code?: string) { super(message); this.status = status; }
}
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const user = sessionStorage.getItem('mf-demo-user');
  const headers: Record<string, string> = {};
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['X-Mafia-Fantasy'] = '1'; }
  if (user) headers['X-Demo-User'] = user;
  const response = await fetch('/api/' + path, { method: body === undefined ? 'GET' : 'POST', headers,
    body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(10000) })
    .catch(() => { throw new ApiError(0, 'Не удалось связаться с сервером. Проверьте соединение'); });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data?.error ?? 'Не удалось связаться с сервером', data?.code);
  return data;
}
export const act = (command: Command) => api<{ id?: string; replayed?: boolean }>('actions', command);

type TelegramBackButton = { show(): void; hide(): void; onClick(callback: () => void): void; offClick(callback: () => void): void };
type TelegramApp = { initData: string; BackButton?: TelegramBackButton; ready(): void; expand(): void; openTelegramLink?(link: string): void };
let telegramLoader: Promise<TelegramApp | undefined> | undefined;
function telegramApp() { return (window as Window & { Telegram?: { WebApp?: TelegramApp } }).Telegram?.WebApp; }
function loadTelegram() {
  if (telegramApp()) return Promise.resolve(telegramApp());
  telegramLoader ??= new Promise(resolve => {
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-web-app.js';
    const finish = () => { window.clearTimeout(timeout); resolve(telegramApp()); };
    const timeout = window.setTimeout(finish, 5000);
    script.onload = finish;
    script.onerror = finish;
    document.head.append(script);
  });
  return telegramLoader;
}
export function telegramBack(handler: () => void) {
  let active = true;
  let button: TelegramBackButton | undefined;
  void loadTelegram().then(app => {
    if (!active || !app?.BackButton) return;
    button = app.BackButton;
    button.onClick(handler);
    button.show();
  });
  return () => {
    active = false;
    button?.offClick(handler);
    button?.hide();
  };
}
let pendingLogin: Promise<Home> | undefined;
let initializedMiniApp = false;
function readyMiniApp(telegram?: TelegramApp) {
  if (!telegram || initializedMiniApp) return;
  initializedMiniApp = true;
  telegram.ready();
  telegram.expand();
}
async function getHome(waitForServer: boolean): Promise<Home> {
  const deadline = Date.now() + 90_000;
  for (;;) {
    try { return await api<Home>('home'); }
    catch (error) {
      if (!waitForServer || !(error instanceof ApiError) || error.code !== 'upstream_unavailable') throw error;
      if (Date.now() >= deadline) throw new ApiError(503, 'Сервер пока недоступен. Попробуйте ещё раз.');
      await new Promise(resolve => window.setTimeout(resolve, 3000));
    }
  }
}

export async function loadHome(waitForServer = false): Promise<Home> {
  if (waitForServer && (telegramApp()?.initData || location.hash.includes('tgWebAppData='))) {
    void loadTelegram().then(app => { if (app?.initData) readyMiniApp(app); });
  }
  try {
    const home = await getHome(waitForServer);
    if (!home.demo && !initializedMiniApp) void loadTelegram().then(readyMiniApp);
    return home;
  }
  catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    pendingLogin ??= (async () => {
      const telegram = await loadTelegram();
      if (!telegram?.initData) throw error;
      readyMiniApp(telegram);
      await api('session', { initData: telegram.initData });
      return api<Home>('home');
    })().finally(() => { pendingLogin = undefined; });
    return pendingLogin;
  }
}
export type Connection = 'connecting' | 'online' | 'offline';
export function subscribe(home: Home, connected: (value: Connection) => void, refresh: () => Promise<void>) {
  let disposed = false;
  let transportReady = false;
  const sync = async () => {
    try {
      await refresh();
      if (!disposed && (transportReady || !home.demo) && navigator.onLine) connected('online');
    } catch {
      if (!disposed) connected('offline');
    }
  };
  const onConnect = () => { transportReady = true; if (!disposed) void sync(); };
  const offline = () => { if (!disposed) connected('offline'); };
  const disconnected = () => { transportReady = false; if (home.demo) offline(); else void sync(); };
  let close: () => void;
  let reconnect = () => { void sync(); };
  if (home.demo) {
    let events: EventSource;
    const connect = () => {
      events?.close();
      transportReady = false;
      events = new EventSource('/api/events?demoUser=' + encodeURIComponent(home.me.id));
      events.addEventListener('ready', onConnect);
      events.addEventListener('change', () => { void sync(); });
      events.onerror = disconnected;
    };
    reconnect = connect;
    connect();
    close = () => events.close();
  } else if (home.realtime) {
    let cleanup: (() => void) | undefined;
    const account = home.realtime;
    void sync();
    void import('./realtime.ts').then(({ realtime }) => {
      if (!disposed) cleanup = realtime(account, account.userId ?? home.me.id, onConnect, disconnected, sync);
    }).catch(() => { if (!disposed) offline(); });
    close = () => cleanup?.();
  } else close = () => {};
  const poll = home.demo ? undefined : window.setInterval(() => { if (!document.hidden && !transportReady) void sync(); }, 5000);
  const wake = () => { if (!document.hidden) void sync(); };
  window.addEventListener('online', reconnect);
  window.addEventListener('offline', offline);
  document.addEventListener('visibilitychange', wake);
  return () => {
    disposed = true;
    close();
    window.clearInterval(poll);
    window.removeEventListener('online', reconnect);
    window.removeEventListener('offline', offline);
    document.removeEventListener('visibilitychange', wake);
  };
}

const previewImages = new Map<string, string>();
export async function uploadImage(file: File) {
  if (file.size > 3 * 1024 * 1024) throw new Error('Размер изображения должен быть до 3 МБ');
  const content = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
  const { image, preview } = await api<{ image: string; preview?: string }>('images', { content });
  if (preview) previewImages.set(image, preview);
  return image;
}


export function imageSrc(path: string) {
  const demoUser = sessionStorage.getItem('mf-demo-user');
  if (!path.startsWith('/uploads/')) return path;
  const params = new URLSearchParams();
  if (demoUser) params.set('demoUser', demoUser);
  const preview = previewImages.get(path);
  if (preview) params.set('preview', preview);
  return params.size ? path + '?' + params : path;
}

export function shareInTelegram(text: string, lobbyId: string) {
  const destination = new URL('/', location.origin);
  destination.searchParams.set('lobby', lobbyId);
  const link = new URL('https://t.me/share/url');
  link.searchParams.set('url', destination.href);
  link.searchParams.set('text', text);
  const webApp = telegramApp();
  if (webApp?.openTelegramLink) webApp.openTelegramLink(link.href);
  else window.open(link.href, '_blank', 'noopener,noreferrer');
}
