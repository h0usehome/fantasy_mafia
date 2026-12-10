# Telegram-бот Mafia Fantasy на Cloudflare Workers

Worker принимает Telegram webhook. В личном чате команда `/start` возвращает кнопку «Открыть Mafia Fantasy». Кнопка ведёт на опубликованное Mini App по HTTPS. Игровые уведомления о драфте, ходе и результатах отправляет существующий сервер Mafia Fantasy.

## Настройка Worker

### Через панель Cloudflare

1. Создайте Worker в **Workers & Pages** и вставьте содержимое [telegram-worker.mjs](telegram-worker.mjs) в редактор.
2. В **Settings → Variables and Secrets** добавьте три значения.

   | Имя | Тип | Значение |
   | --- | --- | --- |
   | `APP_URL` | Text | HTTPS-адрес опубликованного Mini App |
   | `WELCOME_PHOTO_URL` | Text | Необязательный публичный HTTPS-адрес изображения для приветствия |
   | `TELEGRAM_BOT_TOKEN` | Secret | Токен бота из BotFather |
   | `TELEGRAM_WEBHOOK_SECRET` | Secret | Секрет для проверки webhook из 1–256 символов `A–Z`, `a–z`, `0–9`, `_` или `-`. Подойдёт вывод `openssl rand -hex 32` |

3. Опубликуйте Worker. Для Mini App и рабочего сервера используйте токен того же бота.

Документация [Cloudflare Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

### Через Wrangler

В каталоге `cloudflare` откройте [wrangler.jsonc](wrangler.jsonc) и заполните `vars.APP_URL`. Для локальной проверки скопируйте [.dev.vars.example](.dev.vars.example) в `.dev.vars`, заполните переменные и выполните `npx wrangler dev`. Для публикации через Wrangler передайте файл с двумя секретами через `npx wrangler deploy --secrets-file <путь-к-файлу>`. В этом файле используйте строки `TELEGRAM_BOT_TOKEN=…` и `TELEGRAM_WEBHOOK_SECRET=…`. Храните его вне репозитория.

Документация [Wrangler](https://developers.cloudflare.com/workers/wrangler/configuration/).

## Регистрация webhook

Укажите в Telegram адрес Worker с путём `/api/telegram/webhook`. Для вызова ниже загрузите `TELEGRAM_BOT_TOKEN` и `TELEGRAM_WEBHOOK_SECRET` в переменные окружения текущего терминала, а `WEBHOOK_URL` задайте с фактическим адресом Worker. Скрипт выводит только итог регистрации.

```sh
WEBHOOK_URL=https://your-worker.example/api/telegram/webhook node --input-type=module <<'JS'
const { TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, WEBHOOK_URL } = process.env;
if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_WEBHOOK_SECRET || !WEBHOOK_URL) {
  console.error('Заполните переменные окружения webhook.');
  process.exit(1);
}

try {
  const response = await fetch('https://api.telegram.org/bot' + TELEGRAM_BOT_TOKEN + '/setWebhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      url: WEBHOOK_URL,
      secret_token: TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ['message'],
    }),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error('registration failed');
  console.log('Webhook зарегистрирован.');
} catch {
  console.error('Регистрация не удалась. Проверьте адрес Worker и переменные.');
  process.exitCode = 1;
}
JS
```

Регистрация меняет текущий webhook этого бота. Для первой проверки используйте отдельного тестового бота, затем отправьте ему `/start` в личном чате и откройте кнопку. Локальные тесты из корня проекта запускаются командой `node --test tests/cloudflare-worker.test.mjs` и используют имитацию ответа Telegram API. Маршрут webhook и отправка кнопки также проверены в локальной среде workerd с имитацией Telegram.

Документация [Telegram Bot API](https://core.telegram.org/bots/api#setwebhook).

## Интерфейс Mini App на Cloudflare

Публикуйте интерфейс отдельным Worker с конфигурацией [wrangler.mini-app.jsonc](wrangler.mini-app.jsonc). В нём нет токена бота. Адрес игрового API задан в [mini-app-worker.mjs](mini-app-worker.mjs).

Из корня проекта:

    pnpm build
    npx wrangler deploy --config cloudflare/wrangler.mini-app.jsonc --dry-run
    npx wrangler deploy --config cloudflare/wrangler.mini-app.jsonc

Worker отдаёт собранный интерфейс с Cloudflare. Игровой API и фотографии участников загружаются с Render по тому же адресу, который видит клиент. При пробуждении Render автоматически повторяется только первоначальная загрузка приложения.

После публикации проверьте новый HTTPS-адрес Worker. Откройте его в обычной вкладке и убедитесь, что отобразился экран MafiaFantasy и появился запрос входа через Telegram. В Telegram проверьте авторизацию и открытие конкретного лобби.

Для переключения пользователей сохраните прежние адреса:

1. Укажите новый URL в переменной **APP_URL** действующего Worker бота. Если в BotFather настроена отдельная кнопка меню Mini App, обновите и её адрес.
2. В Render оставьте **APP_URL** с прежним адресом Render для проверки запросов. Добавьте **MINI_APP_URL** с адресом нового Worker, чтобы новые уведомления тоже открывали Cloudflare. Эта переменная доступна после развёртывания обновлённого сервера.
3. Отправьте боту **/start** и откройте приложение из нового сообщения. Старые сообщения сохраняют прежний URL.

Для отката верните адрес Render в настройках бота и очистите **MINI_APP_URL** на Render. База данных общая для обоих адресов.
