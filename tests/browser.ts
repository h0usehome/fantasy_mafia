import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';

const holder = createServer();
await new Promise<void>(resolve => holder.listen(0, '127.0.0.1', resolve));
const address = holder.address();
assert.ok(address && typeof address !== 'string');
await new Promise<void>((resolve, reject) => holder.close(error => error ? reject(error) : resolve()));
const origin = 'http://127.0.0.1:' + address.port;
const dir = await mkdtemp(join(tmpdir(), 'mafia-fantasy-test-'));
const server = spawn(process.execPath, ['server/index.ts', '--production'], {
  env: { ...process.env, APP_MODE: 'demo', HOST: '127.0.0.1', PORT: String(address.port), DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', stream => { log += stream; });
server.stderr.on('data', stream => { log += stream; });
let browser: Browser | undefined;
const errors: string[] = [];
const proof = process.env.MAFIA_SCREENSHOTS;
async function assertOnline(page: Page) { await page.getByRole('status').filter({ hasText: 'В сети' }).waitFor({ state: 'attached' }); }
async function choose(page: Page, nickname: string) {
  await page.getByRole('button', { name: 'Выбрать ' + nickname, exact: true }).click();
  await page.getByRole('button', { name: 'Подтвердить пик' }).click();
}
async function mobileWidth(page: Page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}
try {
  for (let i = 0; ; i++) {
    if (await fetch(origin + '/api/home').then(response => response.ok).catch(() => false)) break;
    if (server.exitCode !== null || i > 40) throw new Error('Demo server startup failed\n' + log);
    await delay(150);
  }
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
  const other = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const observer = await browser.newContext();
  const a = await desktop.newPage();
  const b = await other.newPage();
  const c = await observer.newPage();
  for (const page of [a, b, c]) page.on('pageerror', error => errors.push(error.message));
  const cold = await other.newPage();
  let attempts = 0;
  await cold.route('**/api/home', route => {
    if (++attempts > 2) return route.continue();
    return route.fulfill({ status: 503, json: { error: 'Сервер пока недоступен', code: 'upstream_unavailable' } });
  });
  await cold.goto(origin + '/?lobby=main-table#original-fragment');
  await cold.getByText('Открываем приложение…', { exact: true }).waitFor();
  await cold.getByText('Первое открытие после перерыва может занять около минуты.').waitFor();
  await cold.locator('.arena').waitFor();
  assert.ok(attempts >= 3);
  assert.ok(cold.url().endsWith('/?lobby=main-table#original-fragment'));
  await cold.close();

  await a.goto(origin);
  await b.goto(origin + '/?lobby=main-table');
  await c.goto(origin + '/?lobby=main-table');
  await b.getByLabel('Тестовый пользователь').selectOption('u4');
  await c.getByLabel('Тестовый пользователь').selectOption('u2');
  await assertOnline(a);
  await assertOnline(b);
  await assertOnline(c);
  await a.getByText('Ваш ход', { exact: true }).waitFor();
  await b.getByText('Ход участника «Алекс»', { exact: true }).waitFor();
  await mobileWidth(b);
  if (proof) {
    await mkdir(proof, { recursive: true });
    await a.screenshot({ path: join(proof, 'draft-desktop.png') });
    await b.screenshot({ path: join(proof, 'draft-mobile.png') });
  }
  await other.setOffline(true);
  await b.getByText('Связь потеряна', { exact: false }).waitFor();
  await choose(a, 'Raven');
  await c.getByText('Ход участника «Ника»', { exact: true }).waitFor();
  await c.getByText('3/12', { exact: true }).waitFor();
  await other.setOffline(false);
  await b.getByText('Ваш ход', { exact: true }).waitFor();
  await assertOnline(b);
  await choose(b, 'Mira');
  await a.getByText('Ход участника «Денис»', { exact: true }).waitFor();
  await a.getByText('4/12', { exact: true }).waitFor();
  await b.reload();
  await b.getByText('4/12', { exact: true }).waitFor();
  assert.equal(await b.getByLabel('Тестовый пользователь').inputValue(), 'u4');
  await mobileWidth(b);
  console.log('Independent browser clients: live picks in both directions, offline recovery, and persistence after reload');

  await a.goto(origin + '/?page=history&lobby=archive-table');
  const standings = a.getByRole('table', { name: 'Общий зачёт' });
  await standings.getByRole('columnheader', { name: 'Баллы за игру' }).waitFor();
  const ownRow = standings.getByRole('button', { name: /Твоя команда/ });
  await ownRow.click();
  assert.equal(await ownRow.getAttribute('aria-expanded'), 'true');
  await standings.getByText('Начисления по партиям').first().waitFor();
  await a.getByRole('button', { name: 'Моя команда', exact: true }).click();
  const exported = a.waitForEvent('download');
  await a.getByRole('button', { name: 'Постер команды' }).click();
  assert.match((await exported).suggestedFilename(), /\.png$/);
  await a.getByLabel('Тестовый пользователь').selectOption('admin');
  await a.getByRole('button', { name: 'Админка', exact: true }).first().click();
  await a.getByRole('button', { name: 'Новый турнир' }).click();
  await a.getByLabel('Название', { exact: true }).fill('Кубок проверки');
  await a.getByLabel('Число игроков').selectOption('10');
  await a.locator('input[type="file"]').setInputFiles('public/media/arena.webp');
  await a.locator('.image-control img').waitFor();
  await a.waitForFunction(() => (document.querySelector('.image-control img') as HTMLImageElement | null)?.naturalWidth);
  await a.getByRole('button', { name: 'Далее' }).click();
  for (let i = 1; i <= 10; i++) {
    await a.getByRole('combobox', { name: 'Игрок', exact: true }).selectOption('p' + i);
    await a.getByRole('button', { name: 'Добавить в состав' }).click();
  }
  await a.getByRole('button', { name: 'Далее' }).click();
  await a.getByLabel('Способностей на игрока').fill('0');
  await a.getByRole('button', { name: 'Далее' }).click();
  await a.getByRole('button', { name: 'Далее' }).click();
  await a.getByRole('button', { name: 'Сохранить турнир' }).click();
  await a.getByText('Кубок проверки', { exact: true }).waitFor();
  await a.getByRole('button', { name: 'Лобби', exact: true }).click();
  await a.getByRole('button', { name: 'Новое лобби' }).click();
  await a.getByRole('combobox', { name: 'Турнир', exact: true }).selectOption({ label: 'Кубок проверки' });
  await a.getByLabel('Название лобби').fill('Тестовый стол');
  await a.getByLabel('Вместимость').fill('2');
  await a.getByLabel('Пароль для вступления').fill('demo-pass');
  await a.getByLabel('Режим бонусов').selectOption('none');
  await a.getByRole('button', { name: 'Создать лобби' }).click();
  await a.getByText('Тестовый стол', { exact: true }).waitFor();
  await a.goto(origin + '/?page=tournaments');
  const adminCard = a.locator('.tournament-tile').filter({ hasText: 'Кубок проверки' });
  await adminCard.getByRole('button', { name: 'Вступить' }).click();
  await a.getByLabel('Пароль лобби').fill('wrong-pass');
  await a.getByRole('dialog').getByRole('button', { name: 'Вступить' }).click();
  await a.getByRole('alert').filter({ hasText: 'Неверный пароль лобби' }).waitFor();
  await a.getByLabel('Пароль лобби').fill('demo-pass');
  await a.getByRole('dialog').getByRole('button', { name: 'Вступить' }).click();
  await a.getByRole('heading', { name: 'Участники лобби' }).waitFor();
  await a.reload();
  await a.getByRole('heading', { name: 'Участники лобби' }).waitFor();
  await a.goto(origin + '/?page=my');
  await a.locator('.lobby-tile').filter({ hasText: 'Тестовый стол' }).waitFor();
  await b.goto(origin + '/?page=tournaments');
  const card = b.locator('.tournament-tile').filter({ hasText: 'Кубок проверки' });
  await card.getByRole('button', { name: 'Вступить' }).click();
  await b.getByLabel('Пароль лобби').fill('wrong-pass');
  await b.getByRole('dialog').getByRole('button', { name: 'Вступить' }).click();
  await b.getByRole('alert').filter({ hasText: 'Неверный пароль лобби' }).waitFor();
  await b.getByLabel('Пароль лобби').fill('demo-pass');
  await b.getByRole('dialog').getByRole('button', { name: 'Вступить' }).click();
  await b.getByRole('heading', { name: 'Участники лобби' }).waitFor();
  await b.reload();
  await b.getByRole('heading', { name: 'Участники лобби' }).waitFor();
  assert.equal(await b.getByRole('button', { name: 'Бонусы', exact: true }).count(), 0);
  await b.getByRole('button', { name: 'Игроки', exact: true }).click();
  await b.getByRole('heading', { name: 'Игроки турнира' }).waitFor();
  assert.equal(await b.locator('.players-grid article').count(), 10);
  await b.getByRole('button', { name: 'Таблица', exact: true }).click();
  const preview = b.getByRole('table', { name: 'Общий зачёт' });
  assert.equal(await preview.getByRole('row').count(), 3);
  assert.ok((await preview.getByRole('cell').allTextContents()).every(value => value.trim() === '—'));
  await b.getByRole('button', { name: 'Лобби', exact: true }).click();
  await mobileWidth(b);
  await a.locator('.lobby-tile').filter({ hasText: 'Тестовый стол' }).getByRole('button', { name: 'Открыть лобби' }).click();
  await a.getByRole('heading', { name: 'Участники лобби' }).waitFor();
  await assertOnline(a);
  await assertOnline(b);
  if (proof) await b.screenshot({ path: join(proof, 'lobby-ready-mobile.png') });
  await b.getByRole('button', { name: 'Готов', exact: true }).click();
  await a.getByText('Готовы 1 из 2', { exact: true }).waitFor();
  await b.getByRole('button', { name: 'Выйти из лобби', exact: true }).click();
  await b.getByRole('dialog').getByRole('button', { name: 'Выйти', exact: true }).click();
  await b.getByRole('heading', { name: 'Мои фэнтези', exact: true }).waitFor();
  await a.getByText('Готовы 0 из 2', { exact: true }).waitFor();
  await a.getByRole('button', { name: 'Готов', exact: true }).click();
  await a.getByText('Готовы 1 из 2', { exact: true }).waitFor();
  await a.reload();
  await a.getByRole('heading', { name: 'Участники лобби' }).waitFor();
  await a.getByRole('button', { name: 'Снять готовность', exact: true }).waitFor();
  await b.goto(origin + '/?page=tournaments');
  await card.getByRole('button', { name: 'Вступить' }).click();
  await b.getByLabel('Пароль лобби').fill('demo-pass');
  await b.getByRole('dialog').getByRole('button', { name: 'Вступить' }).click();
  await b.getByRole('button', { name: 'Готов', exact: true }).click();
  await Promise.all([a, b].map(page => page.getByRole('button', { name: 'Драфт', exact: true }).waitFor()));
  assert.equal(await b.getByRole('button', { name: 'Выйти из лобби', exact: true }).count(), 0);
  await mobileWidth(b);
  const phoneAdmin = await other.newPage();
  await phoneAdmin.setViewportSize({ width: 320, height: 750 });
  // Use the real demo persistence behind the catalog controls normally enabled in Telegram mode.
  await phoneAdmin.route('**/api/admin', async route => {
    const response = await route.fetch();
    if (!response.ok()) { await route.fulfill({ response }); return; }
    await route.fulfill({ response, json: { ...await response.json(), relational: true } });
  });
  await phoneAdmin.goto(origin + '/?page=my');
  await phoneAdmin.getByLabel('Тестовый пользователь').selectOption('admin');
  await phoneAdmin.goto(origin + '/?page=admin');
  await phoneAdmin.getByLabel('Раздел администрирования').selectOption('abilities');
  await phoneAdmin.getByLabel('Поиск по названию способности').fill('Хладнокровие');
  assert.equal(await phoneAdmin.getByText('Хладнокровие', { exact: true }).count(), 1);
  await phoneAdmin.getByRole('button', { name: 'Наборы', exact: true }).click();
  await phoneAdmin.getByRole('button', { name: 'Создать набор' }).click();
  await phoneAdmin.getByLabel('Название набора').fill('Мобильный набор');
  await phoneAdmin.getByRole('button', { name: 'Выбрать из библиотеки' }).click();
  await phoneAdmin.getByLabel('Поиск в библиотеке').fill('Хладнокровие');
  await phoneAdmin.getByRole('checkbox', { name: 'Хладнокровие' }).check();
  await phoneAdmin.getByRole('button', { name: 'Готово', exact: true }).click();
  await phoneAdmin.getByLabel('Копии: Хладнокровие').fill('3');
  await phoneAdmin.getByRole('button', { name: 'Новая способность', exact: true }).click();
  const abilityDialog = phoneAdmin.getByRole('dialog');
  await abilityDialog.getByLabel('Название', { exact: true }).fill('Мобильный бонус');
  await abilityDialog.getByLabel('Что начислять').selectOption('positive_metric_multiplier');
  await abilityDialog.getByLabel('Процент (%)').fill('20');
  const abilityRequest = phoneAdmin.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/actions'));
  await abilityDialog.getByRole('button', { name: 'Сохранить способность' }).click();
  assert.equal((await abilityRequest).postDataJSON().ability.effect.amount, 0.2);
  await phoneAdmin.getByLabel('Копии: Мобильный бонус, версия 1').waitFor();
  assert.equal(await phoneAdmin.getByLabel('Название набора').inputValue(), 'Мобильный набор');
  assert.equal(await phoneAdmin.getByLabel('Копии: Хладнокровие').inputValue(), '3');
  await mobileWidth(phoneAdmin);
  if (proof) await phoneAdmin.screenshot({ path: join(proof, 'catalog-mobile.png') });
  await phoneAdmin.getByRole('button', { name: 'Сохранить набор', exact: true }).click();
  await phoneAdmin.getByText('Мобильный набор', { exact: true }).click();
  await phoneAdmin.getByText('Хладнокровие × 3', { exact: true }).waitFor();
  await phoneAdmin.getByText('Мобильный бонус × 1', { exact: true }).waitFor();
  await phoneAdmin.getByRole('button', { name: 'Библиотека', exact: true }).click();
  await phoneAdmin.getByLabel('Поиск по названию способности').fill('Мобильный бонус');
  await phoneAdmin.getByText('Мобильный бонус', { exact: true }).waitFor();
  console.log('Mobile administration: searched, created an ability inside a set and saved both');
  assert.deepEqual(errors, []);
  console.log('Browser: registration, leaving and rejoining, saved readiness, automatic draft in two sessions, mobile width and PNG poster');
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    server.kill();
    await new Promise<void>(resolve => server.once('exit', () => resolve()));
  }
  await rm(dir, { recursive: true, force: true });
}
