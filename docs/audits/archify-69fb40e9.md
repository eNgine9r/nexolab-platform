# NEXOLAB · Аудит архітектури за 15 грудня 2026 року

[Задача №2492](https://github.com/eNgine9r/nexolab-platform/issues/2492) · [Карти системи](../operations/archify.md) · [Код 69fb40e9](https://github.com/eNgine9r/nexolab-platform/tree/69fb40e948374bbb0dede6006256fed283a08750) · [Початковий аналіз](https://github.com/eNgine9r/nexolab-platform/actions/runs/49491427926)

Archify 3.3.5 перевірив 493 файли JS/TS у src і 310 файлів Python у services. Отримано 114 і 42 попередження відповідно, без знахідок рівня error. Повторний аналіз знімка Git і окремий запуск за мовами дали ті самі 156 записів у 120 файлах. 146 функцій досягли порога цикломатичної складності (CC ≥ 25), ще дві спрацювали лише за глибиною вкладеності (≥ 6). Вісім файлів перевищили 1500 рядків.

## Як використовувати реєстр

Рівні визначають чергу перевірки гіпотез. Вони не встановлюють наявності дефекту. Для кожного запису наведено ідентифікатор, метрику й посилання на ревізію. Ризик і сценарій спільні для записів у відповідному підрозділі. Після зміни коду повторіть аналіз та звірте старі ідентифікатори з файлами й функціями. Некоректно прирівнювати зміну ідентифікатора до виправлення.

- **P1 · 29.** Спершу перевірити межі доступу, збереження даних, стан обладнання, доставлення й достовірність протоколу. Критерій відбору — можливий непомітний або дорогий для відтворення наслідок. Пріоритет стосується активного сценарію. Для функцій за прапорцем перевірка потрібна до їх увімкнення.
- **P2 · 101.** Перед змінами відповідного модуля перевірити вибір контексту, правильність розрахунків і відмови допоміжних функцій. Найбільші значення CC мають parsePlan (337) та answerPlan (203). Асистент допоміжний, тому прямий вплив на вимірювання й права має вищий пріоритет.
- **P3 · 26.** Перевірити відображення та межі модулів під час планової роботи. Показник розміру файла оцінюється окремо від попереджень його функцій.

## Що перевірено

- 18 тестів повторного доставлення квитанцій на локальній черзі пройшли. Це перевірка програмної логіки без фізичного брокера та контролерів.
- Чотири контрольні набори для статистики сесії та етапу пройшли. Перевірено сортування, паузу із включеним початком і виключеним кінцем, нечисловий або невалідний відлік та часовий розрив.
- П’ять ізольованих розрахунків на SQLite пройшли для функцій агрегації. Ряд 1, 2, 4 кВт·год дав приріст 3. При зменшенні лічильника, відсутності початкової точки, неоднозначному часі та довгій паузі приріст залишився невизначеним. Цей дослід не охоплює HTTP, PostgreSQL чи готовий файл.
- Решта сценаріїв нижче є планом цільових перевірок. Результати загального CI перевіряйте окремо. Жодних змін на майданчику.

## Межі аналізу

До 156 входять лише попередження профілю core. Цикли залежностей у вужчому аналізі агента залежать від кореня аналізу й до цієї кількості не входять. Покриття карт ширше за сканування. Окремо перевіряйте MCP на TypeScript у services, інфраструктуру, SQL, резервні копії, обладнання, режими без мережі та реальні права. На фізичному стенді нічого не запускали.

Для відтворення на повному клоні з перевіреним кешем виконайте команду з кореня проєкту. Порівняйте тільки записи severity=warning з обох локальних findings.json. Зберігайте сирі звіти за межами репозиторію.

```bash
python3 -I -B .github/archify/review.py review --profile core --base 4d811f8e269cd57e7d86ac7c19fd006bc597ad71 --head 69fb40e948374bbb0dede6006256fed283a08750 --out ../review-69fb40e9
```

## P1 · Перша черга

### Передавання програми дверей

Помилкове підтвердження може створити враження, що стенд отримав актуальну програму.

У тестовому кіоску змінити версію сесії, прострочити запит і надіслати запізніле підтвердження. Не показувати успіх або фізичний запуск.

- `COMP-92f171e13d69` · [door-program-panel.tsx · `ProgramEditor`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/door-program-panel.tsx#L85-L421) · CC 92 · вкладеність 1
- `COMP-4812413f2fee` · [door-program-panel.tsx · `ProgramEditor.<locals>.perform`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/door-program-panel.tsx#L147-L224) · CC 32 · вкладеність 3
- `COMP-0fb84e81c6c3` · [use-door-kiosk.ts · `kioskChannel.<locals>.subscribe.<locals>.receive`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/use-door-kiosk.ts#L107-L142) · CC 26 · вкладеність 1

### Повторне створення сесії

Обрив після приймання запиту може спричинити дублі.

Змоделювати втрату відповіді після запису. Повторити той самий запит із тим самим ключем та перевірити, що існує одна сесія.

- `COMP-46388ef8ece1` · [session-wizard.tsx · `SessionWizard.<locals>.submit`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/session-wizard.tsx#L212-L447) · CC 57 · вкладеність 4

### Зміна прав

Відкликана сесія може залишити дані доступними в іншій вкладці.

У двох тестових вкладках відкликати роль або завершити сесію. Перевірити захищений запит, наступне оновлення даних та видимість меню.

- `COMP-dd0c3fcef4d1` · [users-screen.tsx · `UsersScreen`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/settings/users-screen.tsx#L85-L733) · CC 66 · вкладеність 1
- `COMP-1fc21066d596` · [local-auth.ts · `ensureSessionChannel`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/security/local-auth.ts#L411-L482) · CC 26 · вкладеність 2
- `COMP-36b4dfde6436` · [use-dashboard-security.ts · `useDashboardSecurity`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/hooks/use-dashboard-security.ts#L192-L404) · CC 26 · вкладеність 2

### Відновлення потоку

Запізніла відповідь або повторна підписка може замінити актуальне значення старим.

Перервати WebSocket, змінити канал і подати старішу REST-відповідь після нової події. Звірити час, активну підписку, дублікати й позначку давності.

- `COMP-9d9d512b8d68` · [use-dashboard-telemetry.ts · `useDashboardTelemetry`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/hooks/use-dashboard-telemetry.ts#L191-L757) · CC 94 · вкладеність 2
- `COMP-96e1bd605335` · [use-energy-telemetry.ts · `useEnergyTelemetry`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/hooks/use-energy-telemetry.ts#L184-L1115) · CC 146 · вкладеність 2
- `COMP-f4d9715c4320` · [use-live-dashboard-telemetry.ts · `useLiveDashboardTelemetry`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/hooks/use-live-dashboard-telemetry.ts#L293-L1052) · CC 114 · вкладеність 6
- `COMP-5d8a90d4d7d5` · [use-live-telemetry.ts · `useLiveTelemetry`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/hooks/use-live-telemetry.ts#L297-L1098) · CC 103 · вкладеність 3
- `COMP-d8a4888c9a20` · [websocket-client.ts · `TelemetryWebSocketClient.subscribe.<locals>.connect`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/lib/telemetry/websocket-client.ts#L308-L543) · CC 50 · вкладеність 3

### Застосування реєстру

Часткова зміна реєстру може порушити прив’язки або збір на робочих каналах.

На копії реєстру подати конфлікт версій, відсутній адаптер і невдалу перевірку здоров’я. Звірити попередній знімок, відмову й відновлення без записів на обладнання.

- `COMP-1165d24b9e5d` · [acquisition_registry.py · `_validate_document`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/acquisition_registry.py#L129-L209) · CC 35 · вкладеність 3
- `COMP-f79a2a20b298` · [dual_bus_main.py · `DualBusAdaptiveRegistryDeviceAgent.commissioning_activation`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/dual_bus_main.py#L651-L778) · CC 41 · вкладеність 3
- `COMP-9283802ff09c` · [dual_bus_main.py · `DualBusAdaptiveRegistryDeviceAgent.preflight_read_profile`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/dual_bus_main.py#L464-L649) · CC 48 · вкладеність 5
- `COMP-fb4c44f8c1fb` · [dual_bus_main.py · `DualBusAdaptiveRegistryDeviceAgent.update_registry`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/dual_bus_main.py#L1114-L1188) · CC 27 · вкладеність 2
- `COMP-3f52ab4093c7` · [dual_bus_registry.py · `TopologyAwareEnrollmentStore.enroll_xjp60d`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/dual_bus_registry.py#L46-L248) · CC 32 · вкладеність 3
- `COMP-939aaf6494ab` · [activation_client.py · `validate_activation_health`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/commissioning/activation_client.py#L206-L271) · CC 36 · вкладеність 2
- `COMP-27340f433d79` · [activation_repository.py · `CommissioningActivationRepository._plan`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/commissioning/activation_repository.py#L522-L708) · CC 40 · вкладеність 3

### Квитанції та повтори

За ввімкненого режиму передчасна квитанція може спричинити пропуск або дублювання.

В ізольованій черзі відтворити втрату та повтор квитанції після перезапуску. Зіставити ідентифікатори, курсор, запис у БД й залишок черги.

- `COMP-53ca8eee898a` · [committed_receipt_mode.py · `parse_committed_receipt_config`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/committed_receipt_mode.py#L99-L242) · CC 34 · вкладеність 2
- `COMP-5a03280e05f9` · [durable_receipt_v1.py · `validate_for_pending`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/durable_receipt_v1.py#L57-L155) · CC 37 · вкладеність 1
- `COMP-5aaad86ee956` · [receipt_replay.py · `CommittedReceiptCatchUp.tick`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/receipt_replay.py#L341-L471) · CC 29 · вкладеність 3

### Конфігурація доступу

Некоректні параметри запуску можуть змінити межі доступу.

На штучних налаштуваннях перевірити відмову за неповного захищеного профілю й відсутність чутливих значень у діагностиці.

- `COMP-d25500defd2f` · [config.py · `Settings.validate_runtime_secrets`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/config.py#L242-L350) · CC 29 · вкладеність 2

### Енергетичні інтервали

Розрив або скидання лічильника може змінити підсумок протоколу.

Подати спад лічильника, відсутню опорну точку і запізнілий запис. Звірити ознаки неповноти та незмінність уже створеного знімка.

- `COMP-bc5c29ba2377` · [aggregation.py · `_bucket_cell`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/energy_export/aggregation.py#L49-L130) · CC 42 · вкладеність 3
- `COMP-27ef4a87edaa` · [source.py · `freeze_source`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/energy_export/source.py#L176-L254) · CC 23 · вкладеність 6

### Цілісність випробування

Зміна конфігурації або атрибуції впливає на достовірність історичного протоколу.

Повторити конфлікт версії та переприв’язку датчика біля паузи. Звірити журнал, межі паузи, належність подій і статистику з незалежним розрахунком.

- `COMP-d5dd54c5ea45` · [sensor_configuration_repository.py · `PostgresSensorConfigurationRepository.replace_configuration`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/refrigeration/sensor_configuration_repository.py#L355-L594) · CC 40 · вкладеність 6
- `COMP-2892a554c829` · [configuration.py · `ConfiguredSessionRepository.transition`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/sessions/configuration.py#L43-L205) · CC 13 · вкладеність 6
- `COMP-bb89d99c51f7` · [configuration_bindings.py · `BindingRepositoryMixin.add_binding`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/sessions/configuration_bindings.py#L33-L231) · CC 33 · вкладеність 5
- `COMP-ddc7e18b62d2` · [statistics.py · `_channel_statistics`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/sessions/statistics.py#L254-L346) · CC 41 · вкладеність 2

## P2 · Перед змінами модуля

### Тривоги

Ризик пропустити активну тривогу або повторно підтвердити її.

Дати дві тривоги з різних каналів, змінити фільтр і повторити підтвердження після тайм-ауту. Звірити ідентифікатори й історію переходів.

- `COMP-cd469b2848e9` · [alerts-telemetry-scope.tsx · `AlertsTelemetryScope`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/alerts/alerts-telemetry-scope.tsx#L18-L154) · CC 25 · вкладеність 1
- `COMP-72c40aa81039` · [alerts-workspace.tsx · `AlertsWorkspace`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/alerts/alerts-workspace.tsx#L116-L685) · CC 55 · вкладеність 2

### Доступ до сторінок

Розділ може лишитися видимим після зміни прав.

Змінити роль у тестовій сесії. Звірити меню, прямий URL і відповідь API для відкритого розділу.

- `COMP-50593b5cf9ae` · [dashboard-shell.tsx · `DashboardShell`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/dashboard/dashboard-shell.tsx#L70-L601) · CC 71 · вкладеність 1
- `COMP-ab2657a6b372` · [dashboard-shell.tsx · `DashboardShell.<locals>.renderModule`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/dashboard/dashboard-shell.tsx#L276-L475) · CC 29 · вкладеність 1
- `COMP-f1aa66ecfd52` · [sidebar.tsx · `Sidebar`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/dashboard/sidebar.tsx#L171-L418) · CC 44 · вкладеність 1
- `COMP-ecbcb616bf90` · [topbar.tsx · `Topbar`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/dashboard/topbar.tsx#L36-L235) · CC 33 · вкладеність 1

### Стан датчиків

Показник із застарілим часом можна сприйняти як поточний.

Подати застарілий канал, відключений канал і коректний нуль. Зіставити позначки в огляді й історії.

- `COMP-030882d5efaa` · [overview-layout-editor.tsx · `OverviewAttentionSignal`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/dashboard/overview-layout-editor.tsx#L373-L474) · CC 32 · вкладеність 1
- `COMP-8d02cb36e66f` · [temperature-monitoring.ts · `monitoredTemperatureChannels`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/acquisition/temperature-monitoring.ts#L25-L72) · CC 31 · вкладеність 2
- `COMP-107bb822174e` · [overview-sensor-rows.ts · `overviewSensorGroups`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/dashboard/overview-sensor-rows.ts#L141-L256) · CC 32 · вкладеність 3
- `COMP-323b1ecc9318` · [overview-sensor-rows.ts · `silentPlacedSensors`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/dashboard/overview-sensor-rows.ts#L262-L332) · CC 28 · вкладеність 3

### Споживання

Попередній результат може лишитися після зміни періоду.

Перемкнути період до завершення першого запиту. Відповідь старого запиту не повинна змінити поточне значення.

- `COMP-1e0bd753e909` · [energy-consumption-panel.tsx · `EnergyConsumptionValue`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/energy/energy-consumption-panel.tsx#L237-L385) · CC 31 · вкладеність 1
- `COMP-834bb422c857` · [use-energy-consumption.ts · `useEnergyConsumption`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/energy/use-energy-consumption.ts#L62-L221) · CC 29 · вкладеність 2

### Керування експортом

Скасоване завдання може показати файл попередньої вибірки.

Скасувати попередній перегляд і відкрити інший діапазон. Звірити ідентифікатор завдання, канал, квиток і вміст файла.

- `COMP-c87aa1f8c038` · [energy-export-dialog.tsx · `EnergyExportDialog`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/energy/energy-export-dialog.tsx#L160-L800) · CC 105 · вкладеність 1
- `COMP-bfb36f5c47e1` · [use-energy-export.ts · `useEnergyExport`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/energy/use-energy-export.ts#L39-L321) · CC 95 · вкладеність 2

### Додавання приладу

Повтор запиту або застарілий план може створити хибну прив’язку.

В ізольованій моделі повторити додавання й змінити версію реєстру перед підтвердженням. Перевірити відсутність дубля і явний конфлікт.

- `COMP-82374b10a1f3` · [commissioning-wizard-screen.tsx · `CommissioningWizardScreen`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/equipment/commissioning-wizard-screen.tsx#L91-L917) · CC 155 · вкладеність 2
- `COMP-1dad3653015b` · [quick-device-setup.tsx · `QuickDeviceSetup`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/equipment/quick-device-setup.tsx#L64-L532) · CC 81 · вкладеність 1
- `COMP-f4b5a4cd0609` · [quick-device-setup.tsx · `QuickDeviceSetup.<locals>.add`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/equipment/quick-device-setup.tsx#L152-L243) · CC 27 · вкладеність 3
- `COMP-5f1b85fae349` · [commissioning-repository.ts · `parseActivationPlan`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/equipment/commissioning-repository.ts#L849-L913) · CC 32 · вкладеність 1

### Виявлення й реєстр

Застарілий результат сканування може замінити чинну конфігурацію.

Подати два знімки в зворотному порядку. Зіставити шину, адресу та незмінний ідентифікатор на сервері й у каталозі.

- `COMP-9eaafdf4958b` · [equipment-connections-workspace.tsx · `EquipmentConnectionsWorkspace`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/equipment/equipment-connections-workspace.tsx#L58-L366) · CC 55 · вкладеність 1
- `COMP-b4368b092de2` · [equipment-discovery-inbox.tsx · `EquipmentDiscoveryInbox`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/equipment/equipment-discovery-inbox.tsx#L35-L392) · CC 38 · вкладеність 2
- `COMP-39249d38864e` · [equipment-registry-catalog.tsx · `EquipmentRegistryCatalog`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/equipment/equipment-registry-catalog.tsx#L117-L630) · CC 38 · вкладеність 1
- `COMP-3d4c7191a3ef` · [asset-registry.ts · `normalizeEquipmentRegistry`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/equipment/asset-registry.ts#L284-L380) · CC 33 · вкладеність 3
- `COMP-7f17040bbd3b` · [commissioning-repository.ts · `parseConnection`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/equipment/commissioning-repository.ts#L601-L662) · CC 38 · вкладеність 1
- `COMP-6966cca5fc23` · [repository.py · `EquipmentDiscoveryRepository.apply_scan_result`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/equipment_discovery/repository.py#L317-L527) · CC 31 · вкладеність 5

### Пошук RS-485

Однакова адреса на різних шинах може дати хибну відповідність.

Передати тестовому адаптеру два канали з однією адресою й тайм-аут. Приймати результат лише для запитаної шини, без записів на прилад.

- `COMP-a966cc0909bf` · [rs485-address-search.tsx · `SearchPanel`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/equipment/rs485-address-search.tsx#L49-L285) · CC 27 · вкладеність 1
- `COMP-ae51cf38c62e` · [rs485-address-search.tsx · `SearchPanel.<locals>.start`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/equipment/rs485-address-search.tsx#L97-L179) · CC 34 · вкладеність 4
- `COMP-665b3b9d73ab` · [commissioning-repository.ts · `HttpCommissioningRepository.searchAddress`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/equipment/commissioning-repository.ts#L294-L351) · CC 30 · вкладеність 1
- `COMP-420e49c61788` · [commissioning-repository.ts · `parsePreflightEvidence`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/equipment/commissioning-repository.ts#L754-L819) · CC 35 · вкладеність 1
- `COMP-b30a4963925b` · [commissioning_search.py · `SearchRequest.__post_init__`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/commissioning_search.py#L60-L97) · CC 28 · вкладеність 1
- `COMP-38d8ca067dac` · [commissioning_search.py · `_validate_connection`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/commissioning_search.py#L161-L223) · CC 36 · вкладеність 2
- `COMP-c50ab8d81295` · [commissioning_search.py · `parse_search_request`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/commissioning_search.py#L126-L158) · CC 26 · вкладеність 1
- `COMP-97919ff402ca` · [preflight_client.py · `validate_connection_inventory`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/commissioning/preflight_client.py#L105-L167) · CC 37 · вкладеність 3

### Засоби вимірювання

Редагування відомостей про прилад може змінити подання старого протоколу.

Зберегти тестову сесію й змінити картку приладу. Порівняти історичний знімок із новою версією, перевірити журнал.

- `COMP-3f687bbd3329` · [instrumentation-registry-workspace.tsx · `InstrumentationRegistryWorkspace`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/instrumentation/instrumentation-registry-workspace.tsx#L83-L611) · CC 75 · вкладеність 2
- `COUP-14ccace2d390` · [repository.py · `Весь файл`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/instrumentation/repository.py) · 1708 рядків

### Поточні дані

Старі події або вилучений канал можуть повернутися на екран.

Подати один дубль, старішу подію і вилучений канал після відновлення мережі. Перевірити кількість точок, час та склад панелі.

- `COMP-d57bdc034aa5` · [dashboard-live-view.tsx · `DashboardLiveView`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/live-dashboards/dashboard-live-view.tsx#L164-L896) · CC 59 · вкладеність 1
- `COMP-fb5d080fe697` · [live-screen.tsx · `LiveScreen`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/live/live-screen.tsx#L64-L273) · CC 31 · вкладеність 1
- `COMP-7b3fa02aef95` · [live-telemetry-explorer.tsx · `LiveTelemetryExplorer`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/live/live-telemetry-explorer.tsx#L302-L1510) · CC 148 · вкладеність 2
- `COMP-6ddabd5210c5` · [retired-channels.ts · `retiredChannelKeys`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/live-dashboards/retired-channels.ts#L30-L118) · CC 45 · вкладеність 2
- `COMP-8f721b17a1a6` · [live-history.ts · `appendLiveHistoryTail`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/live/live-history.ts#L507-L602) · CC 31 · вкладеність 3

### Вузли та версії

Недоступний вузол може виглядати готовим до оновлення.

Імітувати відсутність відповіді одного вузла. Зіставити версію, час останнього зв’язку і доступність дій без запуску оновлення.

- `COMP-b2c8fd348068` · [nodes-workspace.tsx · `NodesWorkspace`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/nodes/nodes-workspace.tsx#L82-L482) · CC 34 · вкладеність 3
- `COMP-4ae4aa6ce6a6` · [version-screen.tsx · `VersionScreen`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/settings/version-screen.tsx#L44-L703) · CC 84 · вкладеність 2

### Холодильні вітрини

Після перемикання обладнання можуть лишитися показники попередньої вітрини.

Швидко перейти між двома вітринами з однаковими назвами каналів. Звірити стабільні ідентифікатори, історію та заголовок.

- `COMP-5f1a84b29d9c` · [cabinet-comparison-screen.tsx · `CabinetComparisonScreen`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/cabinet-comparison-screen.tsx#L49-L427) · CC 65 · вкладеність 2
- `COMP-1ae9d396409c` · [refrigeration-catalog-screen.tsx · `RefrigerationCatalogScreen`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/refrigeration-catalog-screen.tsx#L80-L545) · CC 60 · вкладеність 1
- `COMP-7065f9e9e0b5` · [refrigeration-controller-history.tsx · `RefrigerationControllerHistory`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/refrigeration-controller-history.tsx#L70-L646) · CC 58 · вкладеність 1
- `COMP-58c36c8c976c` · [refrigeration-controller-overview.tsx · `RefrigerationControllerOverview`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/refrigeration-controller-overview.tsx#L15-L158) · CC 26 · вкладеність 2
- `COMP-44c88fae6b31` · [refrigeration-detail-screen.tsx · `RefrigerationDetailScreen`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/refrigeration-detail-screen.tsx#L135-L884) · CC 124 · вкладеність 2
- `COMP-0d5b688a8c7c` · [equipment-repository.ts · `parseEquipment`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/refrigeration/equipment-repository.ts#L414-L498) · CC 28 · вкладеність 1
- `COMP-3d614a0fe712` · [use-refrigeration-controller.ts · `useRefrigerationController`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/refrigeration/use-refrigeration-controller.ts#L59-L224) · CC 38 · вкладеність 1

### Прив’язки датчиків

Один фізичний канал можна помилково приписати іншому контуру.

Змінити зв’язок на тестових даних і перечитати конфігурацію. Перевірити адресу, контур, роль, одиниці та попередню історію.

- `COMP-5427334d1110` · [cabinet-energy-meters.tsx · `CabinetEnergyMeters`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/cabinet-energy-meters.tsx#L33-L276) · CC 34 · вкладеність 1
- `COMP-56c5dec711c4` · [cabinet-sensors-panel.tsx · `CabinetSensorsPanel`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/cabinet-sensors-panel.tsx#L51-L557) · CC 52 · вкладеність 1
- `COMP-020658facdee` · [refrigeration-circuit-configuration-workspace.tsx · `RefrigerationCircuitConfigurationWorkspace`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/refrigeration-circuit-configuration-workspace.tsx#L45-L505) · CC 51 · вкладеність 2
- `COMP-1c61846df3fa` · [sensor-placement-manager.tsx · `SensorPlacementManagerSession`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/sensor-placement-manager.tsx#L35-L513) · CC 34 · вкладеність 1
- `COMP-afeafa4e6d70` · [commissioned_channels.py · `parse_temperature_inventory`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/refrigeration/commissioned_channels.py#L58-L131) · CC 36 · вкладеність 2

### Статус обладнання

Поза роботою вітрина може залишатися активною у фільтрах.

Встановити кінцевий час у тестовій моделі та порівняти стан до нього, на межі й після відновлення.

- `COMP-8a3bb25afd91` · [equipment-lifecycle-panel.tsx · `EquipmentLifecyclePanel`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/equipment-lifecycle-panel.tsx#L47-L310) · CC 29 · вкладеність 1
- `COMP-2d2a9c22a7ee` · [equipment-out-of-service-panel.tsx · `EquipmentOutOfServicePanel`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/equipment-out-of-service-panel.tsx#L44-L315) · CC 36 · вкладеність 2

### Доступ до планів

Елемент редагування може лишитися доступним після відкликання права.

Відкрити план, забрати тестове право й повторити збереження. Сервер має відхилити дію, а клієнт зберегти пояснення.

- `COMP-e1126c3c269d` · [security-aware-layout-workspace.tsx · `SecurityAwareRefrigerationLayoutWorkspace`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/security-aware-layout-workspace.tsx#L71-L437) · CC 75 · вкладеність 1

### Вибірка сесії

До протоколу можуть потрапити інші канали чи інша сесія.

Порівняти звіт лише за двома вибраними каналами з повною історією сесії. Звірити межі, кількість подій і склад вибірки.

- `COMP-adb43c9aedcb` · [report-telemetry-selector.tsx · `ReportTelemetrySelector`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/reports/report-telemetry-selector.tsx#L21-L193) · CC 30 · вкладеність 1
- `COMP-b05b0fd6b724` · [reports-workspace.tsx · `ReportsWorkspace`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/reports/reports-workspace.tsx#L68-L523) · CC 53 · вкладеність 2
- `COMP-b04efb855b65` · [session-temperature-history.tsx · `SessionTemperatureHistory`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/session-temperature-history.tsx#L23-L160) · CC 29 · вкладеність 1
- `COMP-c114afcea795` · [sessions-list-screen.tsx · `SessionsListScreen`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/sessions-list-screen.tsx#L63-L326) · CC 40 · вкладеність 1

### Параметри сесії

Відновлена чернетка може містити нечинні параметри.

Відкрити стару чернетку після зміни каналу й перевірити повторну валідацію перед передаванням.

- `COMP-b58adcfc3c7b` · [session-wizard-draft.ts · `readWizardDraft`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/session-wizard-draft.ts#L41-L89) · CC 33 · вкладеність 2
- `COMP-f87f6f8e9327` · [session-wizard.tsx · `SessionWizard`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/session-wizard.tsx#L78-L594) · CC 65 · вкладеність 1
- `COMP-a17ba7fdc482` · [wizard-model.ts · `isWizardStepValid`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/wizard-model.ts#L106-L163) · CC 33 · вкладеність 1

### Адресат Telegram

Звіт може відкритися поза дозволеним контекстом.

У стендовому середовищі подати прострочені дані та невідповідний контекст групи. Очікувати відмову без видачі звіту і без зовнішнього надсилання.

- `COMP-6934f3e53a6d` · [telegram-miniapp-report.tsx · `TelegramMiniAppReport`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/telegram/telegram-miniapp-report.tsx#L50-L156) · CC 27 · вкладеність 3
- `COMP-17fb18c80a1a` · [group_identification.py · `identify_group`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telegram-gateway/app/group_identification.py#L31-L112) · CC 29 · вкладеність 2
- `COMP-ad2e3ca2911f` · [miniapp.py · `validate_init_data`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telegram-gateway/app/miniapp.py#L76-L147) · CC 27 · вкладеність 1

### Докази асистента

Відповідь може поєднати факти з різних контекстів або містити непідтверджене число.

Змінити вітрину між запитаннями, вимкнути модель та подати пояснення зі стороннім числом. Зіставити таблицю джерел і відмову.

- `COMP-4fdffa07bce5` · [assistant-evidence.ts · `evidenceTables`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/client/assistant-evidence.ts#L175-L443) · CC 72 · вкладеність 2
- `COMP-b31fc04df34c` · [use-assistant-dialogue.ts · `useAssistantDialogue`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/client/use-assistant-dialogue.ts#L98-L395) · CC 61 · вкладеність 3
- `COMP-483d6735b1b9` · [orchestrate.ts · `answerQuestion`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/orchestration/orchestrate.ts#L275-L488) · CC 55 · вкладеність 2
- `COMP-792e2c14c155` · [plan-schema.ts · `validatePlan`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/orchestration/plan-schema.ts#L134-L207) · CC 28 · вкладеність 2
- `COMP-f5e9c9e223d4` · [rule-conclusions.ts · `ruleFindings`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/orchestration/rule-conclusions.ts#L91-L260) · CC 56 · вкладеність 1
- `COMP-31dd41d050d3` · [engineering-tools.ts · `getStatistics`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/tools/engineering-tools.ts#L432-L693) · CC 46 · вкладеність 4

### Намір і відповідь AI

Найскладніші розгалуження можуть обрати інший показник або неправильний розрахунок.

Порівняти схожі запити про кількість відліків, середнє та діапазон. Звірити план і результат з одним еталонним рядом, перевірити уточнення неоднозначності.

- `COMP-f5b3421807d5` · [fast-answer.ts · `answerPlan`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/fast-answer.ts#L931-L1578) · CC 203 · вкладеність 4
- `COMP-05c40bbad21f` · [parse-query.ts · `parsePlan`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/parse-query.ts#L2510-L3205) · CC 337 · вкладеність 3

### Метрики асистента

Текст може змішати цикл, температуру та споживання.

Поставити три запитання про одну вітрину. Для кожного зіставити одиницю й результат із відповідним графіком.

- `COMP-e2cd87671d96` · [fast-answer.ts · `defrostCyclesText`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/fast-answer.ts#L439-L531) · CC 35 · вкладеність 2
- `COMP-8ffc4f328a28` · [fast-answer.ts · `energyConsumptionText`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/fast-answer.ts#L351-L433) · CC 28 · вкладеність 2
- `COMP-bd740847f74f` · [fast-answer.ts · `refrigerationPeriodText`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/fast-answer.ts#L654-L734) · CC 25 · вкладеність 3
- `COMP-6243d2cded3f` · [parse-query.ts · `metricIntent`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/parse-query.ts#L1737-L1785) · CC 37 · вкладеність 2

### Періоди запитів

Неправильне трактування доби змінить вибірку.

Звірити запит «вчора» й явні межі Europe/Kyiv під час зміни часу. Порівняти UTC та кількість точок.

- `COMP-6932e2c304b4` · [parse-query.ts · `clockPeriod`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/parse-query.ts#L775-L949) · CC 39 · вкладеність 2
- `COMP-31d36784e9a2` · [parse-query.ts · `periodOf`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/parse-query.ts#L1253-L1637) · CC 91 · вкладеність 4

### Підрахунок за умовою

Знак нерівності або включення межі може змінити кількість відліків.

Порівняти значення нижче, на межі й вище порога, зокрема від’ємні. Звірити строгі та включні умови і відсутні значення.

- `COMP-c43d4c00aeaa` · [parse-query.ts · `parseQueryPlan`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/parse-query.ts#L2349-L2474) · CC 69 · вкладеність 1
- `COMP-b710b1bd9c19` · [parse-query.ts · `plannedSampleCount`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/parse-query.ts#L2048-L2313) · CC 120 · вкладеність 2
- `COMP-43a1e7ddd748` · [sample-count-answer.ts · `sampleCountText`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/sample-count-answer.ts#L52-L150) · CC 43 · вкладеність 1
- `COMP-ba6cb9f414aa` · [value-predicate.ts · `extractFromText`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/value-predicate.ts#L688-L906) · CC 78 · вкладеність 3
- `COMP-7c547495b48c` · [value-predicate.ts · `extractValuePredicate`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/value-predicate.ts#L437-L516) · CC 34 · вкладеність 2
- `COMP-5affeb7236e9` · [value-predicate.ts · `validatePredicate`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/value-predicate.ts#L968-L1007) · CC 25 · вкладеність 2

### Прогалини енергії

Зменшення кількості точок може приховати розрив збору.

Подати дві групи відліків із довгою паузою. Перевірити збереження розриву після агрегації та зміни масштабу.

- `COMP-32d43a21f8bd` · [energy-history.ts · `annotateSourceSegments`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/energy/energy-history.ts#L177-L242) · CC 25 · вкладеність 3
- `COMP-9f5489ca43de` · [energy-history.ts · `bucketDownsampleAnnotated`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/energy/energy-history.ts#L273-L359) · CC 30 · вкладеність 4

### Похідні величини

Розрахунок може змішати неузгоджені в часі або некоректні вхідні дані.

Подати один давній і один актуальний канал із несумісними одиницями. Перевірити статус недоступності похідної величини.

- `COMP-967914952f69` · [thermodynamics-repository.ts · `parseDerivedValue`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/refrigeration/thermodynamics-repository.ts#L147-L194) · CC 26 · вкладеність 3
- `COMP-f06e55581b0c` · [derived_thermodynamics.py · `DerivedThermodynamicsKernel._validate_source`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/refrigeration/derived_thermodynamics.py#L570-L693) · CC 37 · вкладеність 3

### Частота та шини

Перевантаження або хибна конфігурація можуть збільшити пропуски.

На симуляторі відтворити дві шини, зміну частоти та повільну відповідь. Зіставити розрахунок місткості з фактичним інтервалом.

- `COMP-599c8ada4582` · [acquisition_cadence.py · `apply_mutation`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/acquisition_cadence.py#L269-L372) · CC 25 · вкладеність 3
- `COMP-b4a69ee03c0a` · [acquisition_capacity.py · `evaluate_capacity`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/acquisition_capacity.py#L103-L265) · CC 27 · вкладеність 3
- `COMP-c5926e5b1e67` · [acquisition_registry.py · `build_initial_document`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/acquisition_registry.py#L478-L607) · CC 27 · вкладеність 2
- `COMP-d61773de31c2` · [dual_bus_main.py · `DualBusAdaptiveRegistryDeviceAgent.__init__`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/dual_bus_main.py#L125-L241) · CC 26 · вкладеність 2
- `COMP-2c37c4ec966a` · [main.py · `Settings.from_env`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/main.py#L181-L360) · CC 48 · вкладеність 2
- `COMP-8271da85ae74` · [rs485_buses.py · `RS485BusTopology.from_environment`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/rs485_buses.py#L105-L250) · CC 32 · вкладеність 3

### Добовий звіт

Пропущені канали можуть спотворити підсумок.

Звірити звіт за добу з відсутнім каналом і зміненим обладнанням. Відрізнити відсутність даних від нульового вимірювання.

- `COMP-dfb6a3880359` · [repository.py · `DailyReportRepository._m_packet_summary`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/daily_reports/repository.py#L594-L683) · CC 32 · вкладеність 2

### Каталог і файл експорту

Ряди або одиниці можуть не відповідати параметрам вибору.

На однакових даних звірити порядок, назви, одиниці, час і кількість рядків у CSV та XLSX.

- `COMP-bb0cc90811ef` · [source.py · `catalog`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/energy_export/source.py#L29-L106) · CC 27 · вкладеність 3
- `COMP-c1bfa23f94bf` · [writer.py · `write_artifact`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/energy_export/writer.py#L79-L184) · CC 39 · вкладеність 5

### Профілі випробування

Неоднозначний профіль може підставити інші канали.

Подати два сумісні профілі й один неповний. Перевірити прозорий вибір та відсутність автоматичної підміни.

- `COMP-fd9d1ca7ae8d` · [commissioned_profiles.py · `_candidate`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/sessions/commissioned_profiles.py#L53-L129) · CC 30 · вкладеність 2
- `COMP-96a97cbea0d2` · [commissioned_profiles.py · `profile_candidates`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/sessions/commissioned_profiles.py#L132-L190) · CC 30 · вкладеність 3

## P3 · Планове вдосконалення

### Осі графіка

Масштаб може приховати значення поза типовим діапазоном.

Перевірити від’ємну температуру, постійне значення та порожній ряд. Підпис осі й підказка мають збігатися з джерелом.

- `COMP-f3f32feca4a1` · [chart-shell.tsx · `ChartShell`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/charts/chart-shell.tsx#L87-L528) · CC 53 · вкладеність 0
- `COMP-c62315d022d9` · [temperature-chart.tsx · `HistoryChart`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/dashboard/temperature-chart.tsx#L76-L366) · CC 27 · вкладеність 1
- `COMP-63f2335d0f43` · [echarts-adapter.ts · `rendererOption`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/charts/echarts-adapter.ts#L278-L542) · CC 29 · вкладеність 2
- `COMP-c48fc3bb4783` · [y-axis-bounds.ts · `computeChartYAxisBounds`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/charts/y-axis-bounds.ts#L176-L269) · CC 37 · вкладеність 4

### Налаштування панелі

Після збереження може відновитися старий вибір каналів.

Додати й прибрати канал, закрити діалог без збереження, перезавантажити панель. Кінцевий набір має збігтися з останнім збереженим.

- `COMP-a7e2269a0001` · [sensor-management-dialog.tsx · `SensorManagementDialogContent`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/dashboard/sensor-management-dialog.tsx#L54-L268) · CC 31 · вкладеність 2
- `COMP-599ee6a463d9` · [use-overview-layout.ts · `useOverviewLayout`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/dashboard/use-overview-layout.ts#L104-L274) · CC 38 · вкладеність 1
- `COMP-253603f7e839` · [dashboard-channel-picker.tsx · `DashboardChannelPicker`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/live-dashboards/dashboard-channel-picker.tsx#L27-L227) · CC 25 · вкладеність 2
- `COMP-a82dd6756e00` · [use-live-dashboard-library.ts · `useLiveDashboardLibrary`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/hooks/use-live-dashboard-library.ts#L62-L216) · CC 33 · вкладеність 3

### Параметри енергії

Різні одиниці та вибрані ряди можуть змішатися.

Вибрати напругу й потужність двох лічильників, вилучити один ряд. Звірити підписи, осі й легенду.

- `COMP-a943355e41c8` · [energy-parameter-dialog.tsx · `EnergyParameterDialog`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/energy/energy-parameter-dialog.tsx#L18-L244) · CC 25 · вкладеність 1
- `COMP-2331d7e5d551` · [energy-workspace.tsx · `EnergyWorkspace`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/energy/energy-workspace.tsx#L647-L1090) · CC 33 · вкладеність 1
- `COMP-02e84c7d1655` · [energy-workspace.tsx · `HistoryPanel`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/energy/energy-workspace.tsx#L408-L645) · CC 31 · вкладеність 2
- `COMP-eaa74695cd0e` · [energy-chart.ts · `buildEnergyChartScene`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/energy/energy-chart.ts#L211-L335) · CC 26 · вкладеність 2

### Плани та маркери

Зміна масштабу або зображення може змістити маркер.

Зберегти точку на краю, змінити розмір вікна й відкрити попередню версію. Порівняти відносні координати.

- `COMP-4bdd065e263e` · [camera-scoped-image-canvas.tsx · `CameraScopedImageCanvas`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/camera-scoped-image-canvas.tsx#L62-L545) · CC 77 · вкладеність 1
- `COMP-d66b2d446e14` · [camera-scoped-layout-editor-implementation.tsx · `CameraScopedLayoutEditor`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/camera-scoped-layout-editor-implementation.tsx#L91-L836) · CC 72 · вкладеність 1
- `COMP-36529f745cb7` · [refrigeration-image-canvas.tsx · `RefrigerationImageCanvas`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/refrigeration-image-canvas.tsx#L46-L328) · CC 31 · вкладеність 1
- `COMP-ece3d3aba418` · [refrigeration-layout-editor.tsx · `RefrigerationLayoutEditor`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/refrigeration-layout-editor.tsx#L93-L671) · CC 33 · вкладеність 2
- `COMP-5e0ddfa73ed2` · [refrigeration-layout-lifecycle-panel.tsx · `RefrigerationLayoutLifecyclePanel`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/refrigeration/refrigeration-layout-lifecycle-panel.tsx#L32-L332) · CC 27 · вкладеність 1

### Шкала циклів

Час на межі етапів може відображатися двічі.

Порівняти тривалість першого й останнього циклів із журналом. Перевірити нульову тривалість і пропуски.

- `COMP-22583d64e322` · [door-stand-panel.tsx · `DoorTimeline`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/sessions/door-stand-panel.tsx#L235-L469) · CC 37 · вкладеність 1

### Межі модулів

У великих файлах змішані обов’язки ускладнюють локалізацію регресії.

Визначити окремі обов’язки та зафіксувати вхідні й вихідні контракти. Виділяти один блок за раз лише за наявності тестів поведінки.

- `COUP-4881f6591d9c` · [commissioning-wizard-screen.tsx · `Весь файл`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/equipment/commissioning-wizard-screen.tsx) · 1882 рядків
- `COUP-66b5a7623d60` · [live-telemetry-explorer.tsx · `Весь файл`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/components/live/live-telemetry-explorer.tsx) · 1510 рядків
- `COUP-e7f8429b1d16` · [fast-answer.ts · `Весь файл`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/fast-answer.ts) · 1578 рядків
- `COUP-3ba49d53e447` · [parse-query.ts · `Весь файл`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/src/features/assistant/fast-mode/parse-query.ts) · 3205 рядків
- `COUP-1eeccd408621` · [acquisition_registry.py · `Весь файл`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/acquisition_registry.py) · 2049 рядків
- `COUP-12e75f41e092` · [dual_bus_main.py · `Весь файл`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/dual_bus_main.py) · 1626 рядків
- `COUP-8f3344044a64` · [main.py · `Весь файл`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/device-agent/main.py) · 1515 рядків

### Довідник клімату

Повторне початкове заповнення може створити дублікати.

Виконати два заповнення на тимчасовій тестовій базі й звірити унікальні записи та наявні налаштування.

- `COMP-bf32913ea6fa` · [repository.py · `PostgresClimateCatalogRepository.seed_default_catalog`](https://github.com/eNgine9r/nexolab-platform/blob/69fb40e948374bbb0dede6006256fed283a08750/services/telemetry-service/app/climate_catalog/repository.py#L124-L468) · CC 31 · вкладеність 6
