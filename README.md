# Mafia Fantasy MVP v0.1

Фэнтези по спортивной мафии. Мини-приложение, бот, игровой сервер и веб-админка находятся в одном независимом проекте.

## Запуск демо

Нужны Node.js 24 и pnpm. На macOS используйте обычную установку Node.js. Если команда запускается встроенным Node.js из ChatGPT.app, macOS может заблокировать загрузку нативного модуля Vite.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Откройте [http://127.0.0.1:5173](http://127.0.0.1:5173). Ключи и внешние сервисы для демо не нужны.

- Приложение открывает «Кубок полуночи» за Алекса. Его пик третий, затем ходит Ника. Откройте две вкладки, выберите этих участников в списке «Демо» и подтвердите пик за Алекса. Вкладки сохраняют выбор пользователя отдельно.
- «Мои фэнтези» показывает активные лобби, «История» — завершённый «Пробный стол» с тремя играми и начислениями. Постер скачивается в PNG. На устройствах с поддержкой Web Share файл можно передать в Telegram через системное меню.
- Переключитесь на «Администратор» и откройте «Админка», чтобы создать турнир, лобби и проверить вступление по паролю. «Основной стол» уже на этапе драфта, «Пробный стол» завершён. Для проверки набора создайте новое лобби.
- SQLite сохраняет состояние в `.data/demo.sqlite`, а фотографии — в `.data/uploads/`. Чтобы запустить отдельный чистый экземпляр, задайте новый каталог `DATA_DIR` и при необходимости другой `PORT`.

В демо клиенты получают события от одного сервера по SSE и каждый раз запрашивают сохранённый снимок состояния. Переключение пользователей работает только в этом режиме. Правила драфта, расчёт очков, проверки членства и приватности выполняются на сервере в обоих режимах. Демо рассчитано на локальный запуск.

## Подключение Telegram и Supabase

1. Создайте отдельный тестовый проект Supabase и тестового бота через BotFather. Подготовьте HTTPS-адрес для приложения и webhook.
2. Примените [миграцию](supabase/migrations/20261208130236_fantasy_mvp.sql) в SQL Editor нового проекта. Она создаёт приватное игровое хранилище, таблицу сигналов с RLS, подключает её к публикации `supabase_realtime` и создаёт приватный бакет изображений. Используйте проект с включёнными Auth, Realtime и Storage. Настройте Auth для входа по email и закройте публичную регистрацию пользователей проекта. Сервер создаёт учётные записи через Admin API.
3. Скопируйте [.env.example](.env.example) в `.env`. Установите `APP_MODE=telegram`, `APP_URL` с HTTPS, URL Supabase, его publishable и серверный secret key. В `DATABASE_URL` укажите строку подключения PostgreSQL для серверной роли с доступом к таблицам миграции и чтением `auth.users`. Для нового тестового проекта можно взять прямое подключение или Session Pooler из панели Connect. Добавьте токен бота, отдельный случайный `SESSION_SECRET` длиной от 32 символов и `TELEGRAM_WEBHOOK_SECRET` из допустимых Telegram символов. Для обоих секретов подойдёт вывод `openssl rand -hex 32`. В `TELEGRAM_ADMIN_IDS` перечислите числовые Telegram ID администраторов через запятую.
4. Соберите `pnpm build` и запустите `pnpm start` за HTTPS-прокси. На хостинге, где это нужно, задайте `HOST=0.0.0.0`. Не передавайте серверные переменные в клиентскую сборку.
5. Настройте у бота Menu Button с адресом Mini App и зарегистрируйте `setWebhook` на `<APP_URL>/api/telegram/webhook`, передав тот же `secret_token`. Участникам нужно написать боту `/start`, чтобы он мог отправлять им сообщения. Проверьте открытие Mini App, два независимых Telegram-аккаунта, паузу, повторное подключение и уведомления. Режим Telegram начинает с пустой базы.

Сервер проверяет подпись и возраст Telegram `initData`, сопоставляет проверенный Telegram ID с пользователем Supabase Auth и выдаёт сессию. Серверный ключ используется только на сервере. Клиент подписывается по Supabase Realtime на собственный счётчик изменений. В событиях нет пиков, составов, результатов или идентификаторов лобби. Доступ к снимку лобби отдельно проверяется на каждом запросе.

PostgreSQL блокирует одну строку с состоянием во время игровых транзакций. Пик, смена хода и запись сигнала фиксируются вместе. Уведомления записываются в очередь в той же транзакции, а отправляются после неё. Для небольшого тестового турнира подходит одна транзакционная запись. До запуска нескольких крупных одновременных турниров стоит отдельно измерить нагрузку и вынести состояние и блокировки по лобби.

Ссылки на документацию [Telegram Mini Apps](https://core.telegram.org/bots/webapps), [Telegram Bot API](https://core.telegram.org/bots/api#setwebhook), [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes).

## Проверки

```sh
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:browser
```

Можно задать `BROWSER_PATH` до установленного Chrome и `MAFIA_SCREENSHOTS` до каталога для скриншотов. Браузерная проверка запускает отдельное демо на временном порту. Она проверяет обмен пиками между независимыми контекстами Chrome, обрыв сети и восстановление, сохранение прогресса после перезагрузки, мобильную ширину, создание турнира и лобби, вступление по паролю и загрузку PNG. Серверные тесты покрывают четыре размера пула, конкурентные пики и повторы, права доступа, оба режима способностей, пересчёт результатов, а также подпись Telegram и политики RLS в тестовом PostgreSQL. Адаптер PostgreSQL также проверен двумя отдельными соединениями на локальном PostgreSQL 18. Для проверки реальной доставки Supabase Realtime, входа в Telegram и сообщений бота нужен подключённый тестовый проект.

## Правила для согласования

- Размер состава равен целой части от деления пула на число вступивших участников. Минимум для запуска — два участника. Свободные способности открываются после подтверждения всеми. Редактирование подтверждённого состава до старта снимает подтверждение этого участника. При эксклюзивном выборе используется отдельная случайная змейка.
- Баллы судей прибавляются к базовым. Положительные бонусы способностей суммируются. При нескольких множителях каждый рассчитывает прибавку от одной и той же суммы базовых и судейских баллов. Лимит считается на способность конкретного игрока за весь турнир. При равных очках сначала сравниваются победы игроков команды, затем бонусы способностей. При полном равенстве место делится.
- Замена игрока сохраняет слот, способности и предыдущие начисления. В одной игре для слота учитывается одна строка. При повторном сохранении той же игры и слота строка заменяется. Формат будущего импорта можно свести к типу `Result` и подавать партии в серверную операцию `saveResults`, сохраняя единые проверки и отдельную публикацию. Формат Google Sheets предстоит согласовать.
- Статус турнира в каталоге задаётся отдельно от статуса каждого лобби. Это позволяет одновременно провести пробное и основное фэнтези.

## Демонстрационные изображения

Обложка и портреты сгенерированы встроенным ImageGen и сохранены в [public/media](public/media). Использованы два запроса.

> Project asset for Mafia Fantasy, a fictional competitive mind sport tournament web app. Generate an ultra-wide panoramic editorial sports photography header, horizontal at least 3:1 crop-safe. Dark graphite enclosed modern arena, a round empty matte competitive table in the lower right with a thin spectral violet ring above it and a few tightly controlled white spotlights cutting through fine haze, subtle blurred bleachers. Composition: left half is near black with gradual lighting for HTML headline overlay; visual subject far to the right. Midnight indigo, black, ultraviolet and cold white only, sophisticated printed esports editorial feeling. Photoreal texture and beautiful atmospheric lighting. No lettering, numbers, logos, people, violence, guns, playing cards or mob references.

> Fictional social deduction sport tournament player portraits. Output exactly a 4 columns by 3 rows tightly fitted uniform edge-to-edge contact sheet, 12 different compelling adult people in 12 separate tiles, each in a head and shoulders chest-up portrait framed a bit wide with the face positioned about 43% down tile. Four across and three down, no borders or gutters, no overlapping across tiles. Violet/blue high-contrast dark sports editorial studio light, purple black uniformish background, modern streetwear in dark neutrals, restrained and editorial, photoreal. Row 1: olive-skinned man 30 short black hair and pale blue shirt; fair woman 27 straight dark brown hair; Black man 30 short curls; East Asian man 28 black hair. Row 2: fair man 36 buzzcut stubble; light olive woman 30 long black hair; East Asian woman 25 short dark bob; fair man 34 black hair and beard. Row 3: South Asian woman 25 with curly hair; Black woman 28 with braids; fair blond man 27; tan woman 32 headband. No text, numbers, logos, hats, weapons, collage borders or watermark. Landscape 4:3 composition.
