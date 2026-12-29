# NEXOLAB Platform

**Локальна інженерна IoT-платформа для моніторингу лабораторного та холодильного обладнання.**

NEXOLAB об'єднує реальні вимірювальні прилади, температурні датчики, холодильні контролери, енергомоніторинг, інтерактивні схеми, графіки, тривоги та інженерну аналітику в одному вебінтерфейсі. Платформа створюється для щоденної роботи лабораторії — від підключення приладу й спостереження за його показниками до аналізу історії та результатів випробувань.

**Профіль:** `LOCAL_LAN` · **Етап:** діючий пілот, контрольоване приймання · **Оновлено:** 14 грудня 2026 року.

[Поточний стан](.project/CURRENT_STATE.md) · [Дорожня карта](docs/operations/nexolab-execution-roadmap.md) · [Архітектура](docs/adr/README.md) · [Розробка](CONTRIBUTING.md) · [CI](https://github.com/eNgine9r/nexolab-platform/actions)

## Можливості платформи

- **Огляд:** оперативні показники, групи датчиків, стани обладнання, тривоги й перехід до детальних графіків.
- **Холодильне обладнання:** реєстр вітрин, прив'язка та іменування датчиків, фотографії, схеми розташування, моніторинг контролерів і параметрів холодильного контуру.
- **Графіки:** спільна система на базі Apache ECharts, багатосерійне порівняння, збережені панелі, масштабування, синхронізований курсор, статистика та експорт. Пропуски й неякісні дані не видаються за безперервні вимірювання.
- **Енергомоніторинг:** поточні та історичні електричні параметри, енергія, порівняння лічильників і експорт; доступні величини визначає профіль приладу.
- **Обладнання та схеми:** реєстр приладів, майстер введення з read-only preflight, життєвий цикл каналів, збереження їхньої ідентичності та історії.
- **Тривоги:** локальні правила, порогові відхилення, стани зв'язку, журнал подій і підтвердження тривог.
- **Випробування та звіти:** сесії, етапи, прив'язка вимірювань, історія та звітність. Нові сценарії приймаються окремо від базового моніторингу.
- **AI Асистент:** запити українською до реальної телеметрії, інженерні розрахунки, графіки, оцінка якості даних і структуровані висновки.
- **Адміністрування:** вузли, стан сервісів, користувачі, права доступу, налаштування та контрольовані оновлення.

Основний пріоритет — простий і надійний моніторинг без зайвих операторських дій. Камери мають окремий робочий простір, але фактичне підключення потребує підтвердження на об'єкті. Розділ поштоматів залишається заготовкою інтерфейсу, а не готовою системою керування.

## Архітектура

NEXOLAB працює на локальному сервері Raspberry Pi 5 (ARM64); edge-збір і центральні сервіси можуть співіснувати на одному вузлі.

```text
Датчики / контролери / електролічильники
                    |
          RS-485 / Modbus RTU (read-only)
                    |
          Python Device Agent
          SQLite outbox + scheduler
                    |
              MQTT QoS 1
                    |
           FastAPI Telemetry Service
                    |
                PostgreSQL
                    |
          REST API + WebSocket
                    |
         Next.js / React Dashboard
             |              |
       LAN / local auth    HTTPS / protected gateway

   Local object storage: photos and report artifacts
   Observability: Prometheus / Alertmanager / Grafana
   AI Lite: read-only engineering tools via existing API
   Optional MCP: read-only API adapter for external AI clients
```

- **Device Agent** опитує лише дозволені цілі активного реєстру; локальна черга накопичує дані під час недоступності MQTT або центрального сервісу.
- **Telemetry Service** приймає, перевіряє та дедуплікує події, зберігає історію в PostgreSQL, надає REST/WebSocket-контракти.
- **Dashboard** використовує спільні контракти й історію. Взаємодія з графіком не змінює фізичну частоту опитування.
- **Об'єктне сховище:** локальне S3-сумісне VersityGW згідно з [ADR 0011](docs/adr/0011-local-object-storage-versitygw.md).
- **Доступ:** один same-origin frontend для LAN і захищеного зовнішнього HTTPS; локальна авторизація незалежна від Google. Див. [ADR 0013](docs/adr/0013-unified-frontend-runtime.md).

## Обладнання та вимірювання

Програмна підтримка профілю не означає, що кожен прилад цієї моделі вже встановлений і пройшов апаратне приймання.

- **Dixell XJP60D:** температурні канали, секційні профілі та read-only опитування.
- **F&F LE-01MP та Eastron SDM120M:** інтеграція електролічильників за відповідними профілями.
- **Embraco Sync:** read-only телеметрія холодильних контролерів залежно від моделі та підтверджених сигналів.
- **Danfoss AK-CC25 Pro:** окремий профіль discovery/preflight; не слід вважати його загальнодоступною завершеною production-інтеграцією.
- **Інженерні величини:** температури, тиски, параметри холодильного контуру, електричні параметри та похідні величини — лише за наявності валідних джерел і відповідного профілю.

### Розширення температурного моніторингу

У межах [#2230](https://github.com/eNgine9r/nexolab-platform/issues/2230) заплановано 11 контролерів Dixell К.115–К.125 із сумарно 66 входами. Фізично встановлено шість датчиків на К.115 і два на К.120. Решта входів — резерв, а не активні вимірювання.

Read-only перевірка від 11 грудня зафіксувала відповіді всіх 66 очікуваних адрес і вісім валідних вимірів, з повторними читаннями після тайм-аутів. Це доказ зв'язку, а не завершеного введення всіх приладів у штатне опитування. Перенесення К.120 зі збереженням ідентичності, введення дев'яти приладів без датчиків і приймання нового реєстру залишаються окремими контрольованими кроками.

[План введення К.115–К.125](docs/operations/dixell-k115-k125-commissioning.md) · [Активний реєстр](docs/operations/active-acquisition-registry.md)

## Інженерна аналітика та AI

### Холодильний контур

Розрахунки будуються поверх існуючої телеметрії: прилад, сигнал, прив'язка, контур і похідна величина. Архітектура передбачає явний холодоагент, абсолютний/надлишковий тиск, якість і походження вхідних даних.

Підтримуються детерміновані розрахунки температур кипіння й конденсації, перегріву та переохолодження за необхідних валідних входів, а також аналіз роботи компресора й розморожування за доступними станами. Холодопродуктивність та COP не можна вважати підтвердженими без достатніх фізичних вимірювань і окремої валідації.

[ADR 0010: холодильний моніторинг і термодинаміка](docs/adr/0010-refrigeration-monitoring-and-derived-thermodynamics.md)

### NEXOLAB AI Lite

**Fast Engineering Mode** — перша версія локального асистента, яка не потребує LLM, зовнішнього AI API чи доступу до інтернету. Асистент читає дані через існуючий API з правами поточного користувача.

- Поточні показники, мінімум, максимум, середнє, розкид, порівняння та графіки.
- Оцінка повноти, пропусків та якості даних.
- Аналіз доступних температур, тисків, станів компресора, розморожувань і похідних холодильних параметрів.
- Висновки з фактичними даними, можливими причинами, рівнем впевненості та рекомендованими перевірками; без автоматичного керування обладнанням.

Станом на 14 грудня 2026 року [PR #2434](https://github.com/eNgine9r/nexolab-platform/pull/2434) фіксує успішну активацію frontend-релізу `f896f8b2` з асистентом на LAN і зовнішньому HTTPS після контрольованого відкату попередньої спроби. Backend та Device Agent не оновлювалися. Операторське приймання ще відкрите, а AI-аналіз енергії залежить від нового backend.

**Local AI Mode з мовною моделлю:** не активований. Перевірені кандидати не задовольнили обмеження ресурсів Raspberry Pi 5 із 4 GB RAM; стабільність основного моніторингу має пріоритет.

[ADR 0012](docs/adr/0012-nexolab-ai-lite-local-engineering-assistant.md) · [Контракти інструментів AI](docs/architecture/ai-lite-tools.md) · [Приймання AI Lite #2288](https://github.com/eNgine9r/nexolab-platform/issues/2288)

### MCP та зовнішні AI-клієнти

Окремий [NEXOLAB MCP Server](services/nexolab-mcp/README.md) надає дозволеним клієнтам доступ до стану вузлів, поточної та історичної телеметрії й активних тривог через HTTP API. Він не потребує OpenAI API key, не має прямого доступу до БД, shell або Modbus write.

MCP є необов'язковою інтеграцією і використовує окрему обмежену сервісну ідентичність. Внутрішній AI Lite виконує запити з правами користувача вебінтерфейсу.

## Стан пілота — 14 грудня 2026 року

Активний Sprint: `PRODUCTION-READINESS-1` — контрольоване приймання та підготовка до надійної експлуатації.

- **Експлуатація:** реальний локальний збір даних, PostgreSQL, MQTT, вебмоніторинг, інтерактивні графіки та захищений зовнішній доступ.
- **Frontend:** останнє задокументоване встановлення `f896f8b2` за [#2434](https://github.com/eNgine9r/nexolab-platform/pull/2434); технічні post-checks пройшли, ручне приймання актуального інтерфейсу триває.
- **Backend:** у роботі залишається сумісний `75ceb465` із ревізією БД `0039`. Кандидат `0c784d156c0a` із міграціями до `0046` пройшов ізольовану репетицію upgrade/downgrade на Pi. Production-активація ще не виконана.
- **Реєстр:** виконано виведення застарілих тестових приладів і знятого контролера; нові Dixell потребують завершення штатного commissioning.
- **Smart Layout:** програмні зміни для компактних маркерів, масштабування та деталей датчиків підготовлено; повноцінне використання налаштувань потребує сумісного backend і site acceptance.
- **Авторизація:** локальні облікові записи й RBAC, зовнішній Google/OAuth gateway; повний Google SSO з індивідуальною прив'язкою та відновленням сесії ще не прийнятий на об'єкті.
- **Резервування:** ручні зашифровані Backup Lite копії та локальні ізольовані restore-перевірки підтверджено; таймер не ввімкнено. Незалежна копія на іншому носії й відновлення на окремому offline-хості залишаються відкритими ([#1428](https://github.com/eNgine9r/nexolab-platform/issues/1428)).
- **Формальний лабораторний контур:** подальше ISO/IEC 17025, метрологічне приймання та формальні процедури затвердження протоколів відкладені рішенням Product Owner; наявність сесій і звітів не є доказом акредитації або повної відповідності стандарту.

Цей зріз описує останні доступні репозиторні та операційні докази, а не результат нового опитування обладнання. `main`, перевірений артефакт, встановлений runtime і ручне приймання — різні стани.

Актуальні версії, обмеження та наступні дії ведуться в [CURRENT_STATE](.project/CURRENT_STATE.md), [ACTIVE_SPRINT](.project/ACTIVE_SPRINT.json), [BLOCKERS](.project/BLOCKERS.md) та [LAST_CHECKPOINT](.project/LAST_CHECKPOINT.json).

## Технологічний стек

- **Frontend:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Apache ECharts 6, Lucide.
- **Backend:** Python, FastAPI, SQLAlchemy, Alembic, PostgreSQL 16.
- **Edge:** Python Device Agent, Modbus RTU, SQLite, MQTT QoS 1, Eclipse Mosquitto.
- **Інфраструктура:** Raspberry Pi / ARM64, Docker Compose, systemd, Ansible, локальне S3-сумісне сховище VersityGW.
- **Спостережуваність:** Prometheus, Alertmanager, Grafana.
- **Доступ та інтеграції:** локальна авторизація, REST, WebSocket, захищений HTTPS через Tailscale, необов'язкові Google OAuth, MCP, Telegram.
- **Якість і доставка:** ESLint, Prettier, Vitest, Testing Library, Pytest, Playwright, GitHub Actions, Dependabot, перевірені ARM64 артефакти й offline bundles.

Точні версії frontend-залежностей визначає [package.json](package.json), а інфраструктурні — відповідні Compose-профілі та lockfiles. Необов'язкові онлайн-інтеграції не є залежностями основного LOCAL_LAN runtime.

## Швидкий старт для розробника

Потрібні Git, Node.js і npm за вимогами `package.json` та `.nvmrc`. Python і Docker Compose v2 потрібні для backend/edge та інтеграційних перевірок.

```bash
git clone https://github.com/eNgine9r/nexolab-platform.git
cd nexolab-platform
nvm use
npm ci
npm run dev
```

Відкрийте `http://localhost:3000`. Початковий frontend development mode — demo. Він не є підтвердженням роботи реальних приладів.

Шаблон локальної конфігурації: [.env.local.example](.env.local.example). Для підключення до довіреного тестового API використовуйте `NEXT_PUBLIC_NEXOLAB_DATA_MODE=live` і відповідні REST/WebSocket URL. Контрольовані site-збірки використовують same-origin і локальну авторизацію; не копіюйте development URL у production.

### Перевірки

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

Telemetry Service:

```bash
cd services/telemetry-service
python -m pip install -r requirements-dev.txt
python -m compileall -q app tests migrations
python -m pytest -q
```

Загальна перевірка з кореня репозиторію в PowerShell:

```powershell
./scripts/verify-project.ps1 -Component All
```

Релевантні browser/API, offline, security та hardware checks обираються відповідно до впливу змін і [матриці верифікації](docs/operations/nexolab-verification-matrix.md). Merge у `main` дозволений лише після необхідних exact-head GREEN checks і review.

## Експлуатація, offline та безпека

NEXOLAB проєктується для роботи без WAN, зовнішніх API, CDN, remote fonts, обов'язкових хмарних сервісів чи платних ліцензій. Зовнішній HTTPS, Google OAuth та необов'язкові сповіщення можуть бути недоступними без інтернету; локальний збір, зберігання й LAN-доступ не повинні від них залежати.

- [Offline installation](docs/operations/offline-installation.md) — локальні пакети та перевірка без інтернету.
- [Raspberry Pi runtime](docs/operations/raspberry-pi-standalone-offline-runtime.md) — окремий сценарій автономного вузла.
- [Backend release, грудень 2026](docs/operations/backend-release-2026-12-package.md) — актуальний пакет та release gates.
- [Backup Lite](docs/operations/backup-lite.md) і [ADR 0014](docs/adr/0014-backup-lite-and-release-gate-categories.md) — локальні резервні копії та класифікація ризику оновлення.
- [Disaster recovery](docs/operations/disaster-recovery.md) і [чекліст #1428](docs/operations/dr-1428-owner-checklist.md) — відновлення та незалежна копія.
- [Observability](docs/operations/observability.md) — метрики, діагностика й операційні тривоги.
- [Telemetry backend runbook](docs/operations/telemetry-backend-runbook.md) і [edge bootstrap](docs/edge-bootstrap.md) — базові процедури експлуатації.
- [Google SSO](docs/operations/google-single-sign-on.md) — окремий кандидат і приймання, не інструкція автоматичного ввімкнення.

### Обов'язкові межі

- Modbus write, зміни setpoint, реле, компресорів та інші фізичні команди не виконуються. Discovery і штатне опитування — read-only.
- Для фізичних адаптерів використовуються стабільні `/dev/serial/by-id/...` і версіоновані профілі.
- Дані `stale`, `offline` або `sensor_missing` не можуть підмінятися demo-даними чи вигаданими значеннями.
- Локальна авторизація, server-side RBAC та аудит залишаються обов'язковими; зовнішній gateway не замінює перевірки API.
- Заборонено зберігати секрети в Git, неконтрольовано видаляти persistent data або використовувати `docker compose down -v` в операційних процедурах.
- Релізи встановлюються після перевірки сумісності, потрібного backup/restore, готовності rollback та окремого погодження власника. Злиття PR не є дозволом на site cutover.

[Security Policy](SECURITY.md) · [PROJECT_PROFILE.yaml](PROJECT_PROFILE.yaml)

## Структура репозиторію

```text
src/                          # Next.js UI, API routes, domain features
services/
  device-agent/               # Read-only Modbus, scheduler, SQLite, MQTT
  telemetry-service/          # FastAPI, PostgreSQL, REST, WebSocket
  nexolab-mcp/                 # Read-only Model Context Protocol gateway
  telegram-gateway/           # Optional Telegram integration
infrastructure/               # Compose, observability, provisioning, gateways
config/                       # Runtime and device configuration
contracts/                    # Shared contracts
schemas/                      # Machine-readable schemas
tools/                        # Discovery and operational tooling
scripts/                      # Verification, release and maintenance tooling
e2e/                          # Browser acceptance scenarios
docs/
  adr/                        # Architectural decisions
  architecture/               # Domain and subsystem specifications
  operations/                 # Runbooks, evidence and release procedures
.project/                     # Durable state, sprint, blockers, checkpoint
.github/                      # CI/CD, dependency and contribution policies
```

## Розробка та керування проєктом

GitHub і репозиторій — джерело правди для NEXOLAB. Робота ведеться через один Issue, одну feature/docs-гілку та один сфокусований Pull Request на Work Package.

Перед початком роботи прочитайте [PROJECT_PROFILE.yaml](PROJECT_PROFILE.yaml), [AGENTS.md](AGENTS.md), [інженерний стандарт](docs/AI_DEVELOPMENT_OPERATING_STANDARD.md) і файли [.project](.project/). Статус задач, апаратні докази, deployment і CI перевіряються окремо. Непідтверджені можливості не позначаються як завершені.

[Issues](https://github.com/eNgine9r/nexolab-platform/issues) · [Pull Requests](https://github.com/eNgine9r/nexolab-platform/pulls) · [Roadmap](docs/operations/nexolab-execution-roadmap.md) · [Contributing](CONTRIBUTING.md)

## Ліцензування

Ліцензію проєкту ще не визначено. До додавання `LICENSE` усі права зберігаються за власником репозиторію.
