# Mafia Fantasy MVP v0.2

Фэнтези по спортивной мафии. Мини-приложение, бот, игровой сервер и веб-админка находятся в одном независимом проекте.

## Запуск демо

Нужны Node.js 24 и pnpm. На macOS используйте обычную установку Node.js. Если команда запускается встроенным Node.js из ChatGPT.app, macOS может заблокировать загрузку нативного модуля Vite.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Откройте [http://127.0.0.1:5173](http://127.0.0.1:5173). Ключи и внешние сервисы для демо не нужны.

- Приложение открывает «Кубок полуночи» за Алекса. Его пик третий, затем ходит Ника. Откройте две вкладки, выберите этих участников в списке «Демо» и подтвердите пик за Алекса. Вкладки сохраняют выбор пользователя отдельно.
- «Мои фэнтези» показывает активные лобби, «Профиль» — завершённый «Пробный стол» с тремя играми и начислениями. Постер скачивается в PNG. На устройствах с поддержкой Web Share файл можно передать в Telegram через системное меню.
- Переключитесь на «Администратор» и откройте «Админка», чтобы создать турнир, лобби и проверить вступление по паролю. «Основной стол» уже на этапе драфта, «Пробный стол» завершён. Для проверки набора создайте новое лобби.
- SQLite сохраняет состояние в `.data/demo.sqlite`, а фотографии — в `.data/uploads/`. Чтобы запустить отдельный чистый экземпляр, задайте новый каталог `DATA_DIR` и при необходимости другой `PORT`.

В демо клиенты получают события от одного сервера по SSE и каждый раз запрашивают сохранённый снимок состояния. Переключение пользователей работает только в этом режиме. Правила драфта, расчёт очков, проверки членства и приватности выполняются на сервере в обоих режимах. Демо рассчитано на локальный запуск.

## Развёртывание в Render и Cloudflare

Render запускает веб-сервер Mini App. Он отдаёт интерфейс, проверяет вход, применяет игровые действия к PostgreSQL и отправляет уведомления. Supabase хранит данные и Auth-сессии. Realtime сообщает клиентам, когда нужно запросить новое состояние. Worker принимает Telegram webhook и отвечает на `/start` кнопкой открытия приложения.

### Действующий Supabase

1. Сохраните резервную копию схемы и данных `fantasy_private`. Отдельно проверьте восстановление на тестовом проекте. Миграции затрагивают только MafiaFantasy.
2. Для действующей базы проверьте наличие `fantasy_private.state`, `public.fantasy_signals` и бакета `fantasy-media`. Базовый SQL уже устанавливал эти объекты. Пустому проекту нужны все файлы из [supabase/migrations](supabase/migrations) по порядку.
3. Согласуйте окно переключения. Перед остановкой предыдущей версии проверьте, что из JSON перенесены все пользователи. Во время переключения остановите старый сервер и примените в Supabase новые SQL-миграции по порядку:
   - [20261208162820_relational_fantasy_schema.sql](supabase/migrations/20261208162820_relational_fantasy_schema.sql)
   - [20261208162822_relational_fantasy_runtime.sql](supabase/migrations/20261208162822_relational_fantasy_runtime.sql)
   - [20261208174201_lobby_member_readiness.sql](supabase/migrations/20261208174201_lobby_member_readiness.sql)
4. В общем проекте `top_films_by_me` история миграций содержит другие приложения. Применяйте только отсутствующие миграции MafiaFantasy через согласованный запуск SQL. Если реляционная версия уже работает, для добавления готовности достаточно последней миграции. Примените её перед деплоем. Проверка миграции перехода остановит переключение, если в JSON остались неперенесённые пользователи или игровые данные.
5. Разверните реляционную сборку и проверьте вход и доступ владельца. Аккаунт владельца в действующей базе уже назначен в `fantasy_private.admins` и сохраняет UUID.

После переключения `fantasy_private.state` остаётся снимком до перехода. До первой новой записи можно вернуться к прежней версии только в рамках согласованного восстановления резервной копии или после сверки снимка и снятия блокировки миграцией отката. После первой новой записи используйте предыдущую совместимую реляционную сборку. Возврат к записи в JSON потеряет изменения, сделанные после переключения.

### Render Environment

Откройте сервис `fantasy-mafia` → **Environment** → **Edit**. Установите переменные и запустите новый деплой после согласования миграций. Render использует команды `pnpm install --frozen-lockfile && pnpm build` и `pnpm start`.

| Переменная | Значение |
|---|---|
| `APP_MODE` | `telegram` |
| `APP_URL` | `https://fantasy-mafia.onrender.com` |
| `HOST` | `0.0.0.0` |
| `NODE_VERSION` | Node.js 24 |
| `SESSION_SECRET` | Постоянная случайная строка от 32 символов, например вывод `openssl rand -hex 32` |
| `TELEGRAM_BOT_TOKEN` | Токен бота из BotFather. Должен соответствовать боту в Cloudflare |
| `SUPABASE_URL` | HTTPS-адрес проекта Supabase из панели проекта |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable key Supabase |
| `SUPABASE_SECRET_KEY` | Серверный ключ Supabase для Auth и Storage |
| `DATABASE_URL` | PostgreSQL URI с SSL из **Connect → Direct → Session pooler**, если хост требует IPv4. Подставьте пароль PostgreSQL вместо шаблона |
| `TELEGRAM_WEBHOOK_SECRET` | Нужен в Render только если webhook направлен прямо на Render |

Права владельца и администраторов берутся из БД. На свежей изолированной установке сначала войдите через Telegram и назначьте владельца в `fantasy_private.admins`. Администраторов отдельных турниров затем можно назначать через интерфейс. Приложение не обращается к приватным таблицам с браузерным ключом.

### Cloudflare Worker

Webhook указывает на Worker с путём `/api/telegram/webhook`. Укажите в Worker `APP_URL=https://fantasy-mafia.onrender.com` и тот же `TELEGRAM_BOT_TOKEN`, что в Render. `TELEGRAM_WEBHOOK_SECRET` в Cloudflare должен совпадать с `secret_token` при регистрации webhook. Существующий короткий секрет поддерживается Worker. При необходимости добавьте `WELCOME_PHOTO_URL` с публичным HTTPS-адресом подготовленного изображения. Worker отправит его с подписью и кнопкой, а при отказе Telegram принять фотографию отправит текст. [Инструкция Worker](cloudflare/README.md).

Если бот уже присылает кнопку с правильным URL, после переключения Render заново открывать регистрацию webhook не требуется. Проверяйте через личный чат с ботом, поскольку при открытии обычной вкладки браузера Telegram не передаёт данные входа. [Telegram Mini Apps](https://core.telegram.org/bots/webapps).

## Как пройти MafiaFantasy TEST #1

1. В личном чате с ботом отправьте `/start` и нажмите кнопку открытия Mini App. Войдите под аккаунтом владельца. Откройте **Админка → Лобби → TEST — Лобби A → Управлять**.
2. Нажмите **Заполнить тестовыми менеджерами → Начать драфт**. Для ручной проверки откройте лобби и вверху выберите тестового менеджера, чей сейчас ход. Повторите для драфта способностей и распределения. Чтобы пройти оставшиеся действия автоматически, вернитесь в управление лобби и нажмите **Выполнить тестовые ходы**.
3. Когда пять менеджеров подтвердят составы, нажмите **Запустить турнир**. Повторите действия в лобби B. В каждом лобби можно выбрать тех же реальных игроков независимо.
4. В **Админка → Результаты** выберите тестовый турнир, загрузите CSV всех сыгранных партий и нажмите **Проверить CSV → Подтвердить импорт**. Для итоговой публикации загрузите все партии и запустите все участвующие лобби.
5. Для исправления обновите исходную таблицу и загрузите весь CSV заново. Приложение покажет изменения, пропуски и предварительные рейтинги. После завершения турнира подтверждение исправленного CSV сразу публикует новую итоговую версию.
6. Откройте лобби, выберите тестового менеджера и перейдите в **Моя команда**. Карточку можно скачать в PNG. Поделиться текстовым итогом можно через Telegram, а изображения доступны в системном меню на устройствах с Web Share.
7. Закройте Mini App и откройте через бота снова. Составы и таблицы загружаются из PostgreSQL. В управлении лобби **Сбросить тестовый драфт** возвращает его к набору, сохраняя импортированные партии, уже опубликованные версии и другое лобби.

Для проверки уведомлений владелец может открыть **Профиль → Проверить уведомление**. Тестовые турниры автоматически не отправляют сообщения. Уведомления рабочего турнира учитывают настройки пользователя. Очередь дедуплицирует задания, сохраняет попытки и повторяет временные ошибки. При обрыве между отправкой и записью подтверждения Telegram может показать повторное сообщение.

## Правила и проверки

- До драфта участники могут нажать **Готов**, снять готовность или выйти из лобби. Драфт начинается автоматически, когда лобби заполнено и все готовы. Администратор также может запустить драфт вручную.
- На сервере ходы проверяются по очереди змейки, номеру хода и ID запроса. После начала турнира составы закрываются. При включённом режиме зрителя после старта видны составы и опубликованная таблица.
- Исходные очки равны `base_points + bonus_points − penalty_points`. Эффекты способностей вычисляются независимо. Суммы ранжируются с точностью до восьми знаков после запятой. Равным суммам присваивается одинаковое место.
- В Telegram исходные баллы поступают из CSV. Поддерживаются исходная спортивная таблица с группами столбцов «Игра 1», «Игра 2» и прежний нормализованный CSV. Владелец может удалять тестовые лобби и турниры. В админке реальные турниры и лобби можно удалить из списков участников и вернуть через раздел «Удалённые». Завершённые турниры можно архивировать отдельно, сохраняя их в истории участников.

```sh
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:browser
```

Для теста реляционного адаптера задайте `MAFIA_TEST_DATABASE_URL` с URI **изолированного PostgreSQL на localhost**, где применены все миграции. Тест создаёт собственные записи и проверяет два одновременных подключения, права, драфт, пароль и повторную публикацию. Тесты Playwright можно запускать с переменной `BROWSER_PATH`, указывающей на установленный Chrome.

Для прогона 2 800 комбинаций на изолированной копии импортированных данных задайте `DATABASE_URL` и выполните `node scripts/skill-balance.ts`. Утилита читает данные и сверяет десять контрольных сумм. [Отчёт о балансе](SKILL_BALANCE.md).

## Демонстрационные изображения

Обложка и портреты сгенерированы встроенным ImageGen и сохранены в [public/media](public/media). Использованы два запроса.

> Project asset for Mafia Fantasy, a fictional competitive mind sport tournament web app. Generate an ultra-wide panoramic editorial sports photography header, horizontal at least 3:1 crop-safe. Dark graphite enclosed modern arena, a round empty matte competitive table in the lower right with a thin spectral violet ring above it and a few tightly controlled white spotlights cutting through fine haze, subtle blurred bleachers. Composition: left half is near black with gradual lighting for HTML headline overlay; visual subject far to the right. Midnight indigo, black, ultraviolet and cold white only, sophisticated printed esports editorial feeling. Photoreal texture and beautiful atmospheric lighting. No lettering, numbers, logos, people, violence, guns, playing cards or mob references.

> Fictional social deduction sport tournament player portraits. Output exactly a 4 columns by 3 rows tightly fitted uniform edge-to-edge contact sheet, 12 different compelling adult people in 12 separate tiles, each in a head and shoulders chest-up portrait framed a bit wide with the face positioned about 43% down tile. Four across and three down, no borders or gutters, no overlapping across tiles. Violet/blue high-contrast dark sports editorial studio light, purple black uniformish background, modern streetwear in dark neutrals, restrained and editorial, photoreal. Row 1: olive-skinned man 30 short black hair and pale blue shirt; fair woman 27 straight dark brown hair; Black man 30 short curls; East Asian man 28 black hair. Row 2: fair man 36 buzzcut stubble; light olive woman 30 long black hair; East Asian woman 25 short dark bob; fair man 34 black hair and beard. Row 3: South Asian woman 25 with curly hair; Black woman 28 with braids; fair blond man 27; tan woman 32 headband. No text, numbers, logos, hats, weapons, collage borders or watermark. Landscape 4:3 composition.
