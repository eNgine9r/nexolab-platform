# NEXOLAB AI Lite — «AI Асистент» page (AI-07, #2284)

The page `/assistant` is the operator's dialogue with the read-only assistant. It runs over the AI-05 orchestrator (`ai-lite-orchestration.md`), Fast Mode (`ai-lite-fast-mode.md`) and the AI-01 tools (`ai-lite-tools.md`). ADR 0012 and the threat model apply.

## Availability (#2288)

The assistant is **off unless the frontend build sets `NEXT_PUBLIC_NEXOLAB_ASSISTANT=on`**. While it is off:

- the menu has no «AI Асистент»;
- cabinets have no «Запитати AI»;
- `/assistant` only says the assistant is off and reads nothing.

The release build has an explicit switch: `frontend-release-artifact.yml` input `assistant` (`off` by default, `on` for an owner-approved release) passes `--assistant` to `build-frontend-release-artifact.sh`. The artifact format is unchanged (the installed deploy tools require its exact contract fields and file set); the workflow run's name records the choice (`assistant=on|off`). Turning it on in production is a separate frontend release that needs the owner's approval (AI-11 #2288).

## Access

- **Menu:** «AI Асистент» is in the «Моніторинг» group. It is shown only to a membership with both `telemetry.read` and `dashboard.read`, because the tools read equipment and telemetry.
- **The page checks access again:**
  - demo mode shows no assistant, so demo data is never presented as an answer about real equipment;
  - a missing permission shows a gate and nothing is asked;
  - every tool request is a GET to an allow-listed API path with the signed-in user's own credentials, and the API checks permissions on every read.
- **Per-cabinet entry:** «Запитати AI» on a cabinet's chart tab opens `/assistant?equipment=<id>`. The cabinet is selected only if the user's own equipment list contains it.

## What the page has

- **Status:** «Локальна модель не підключена». Answers come from Fast Mode and the tool facts, without a language model or the internet. The assistant only reads data.
- **Context:**
  - **Equipment selector:** taken from the `list_equipment` tool with the user's access.
  - **Period chips:** they add their words to the question, so the operator sees exactly what is asked.
  - **Suggested questions:** only those the user's permissions allow; alarm questions need `alerts.read`.
  - **New dialogue.**
- **Dialogue:**
  - Each answer shows its state in words and an icon: «Відповідь», «Потрібне уточнення», «Немає даних», «Не підтримується» or «Відхилено».
  - Each answer names its source: Fast Mode template, tool facts, or a generated explanation with checked numbers.
  - The text is shown as the orchestrator wrote it, with the list of read tools used.
  - A failed request shows a plain message with no technical cause, and «Зупинити» aborts a running request.
- **Lifetime:** the dialogue lives in the browser tab only and is never stored. A change of user or organization starts a new dialogue.

## Evidence of an answer (AI-08 #2285, part 1)

- **Tables:** built directly from the tool results with the answers' number rule (one decimal, no «-0.0»). Coverage, records and gaps are shown, and a stale reading is never shown as a current value. Refusals, clarifications and unavailable answers have no evidence.
- **Copy:** the answer and the tables, as tab-separated text for a spreadsheet. A failed copy says so.
- **CSV and XLSX:** CSV is UTF-8 with one BOM. A cell a spreadsheet would run as a formula is neutralised, and negative numbers stay numeric. XLSX uses the existing writer (`src/features/export/xlsx-writer.ts`). File names carry no user data (`assistant-YYYY-MM-DD-HHMM`).
- **«Графіки вітрини»:** opens the monitoring charts of the cabinet the answer read (`/refrigeration/<id>?tab=graphs`).
- **Conclusions:** marked «Чернетка інженерного висновку … не затверджений протокол».
- **Charts (part 2):** «покажи графік …» is answered with the period's statistics and drawn by the existing chart system (legend, cursor, zoom, PNG). The chart uses the same aggregate points the statistics come from, breaks the line where a bucket had no valid reading, and marks its series as historical, never live. A chart restricted to an operating state or a value is refused.

## Not in this package

- **RBAC and prompt-injection acceptance:** AI-09 (#2286).
- **A model runtime:** AI-04 (#2281). No model is accepted for the Pi.
- **Release, the disable switch and the update package:** AI-11 (#2288).

## Tests

- `src/features/assistant/client/assistant-dialogue.test.ts` covers:
  - suggestions by permission;
  - period words;
  - reply states and sources;
  - plain failure messages.
- `src/components/assistant/assistant-screen.test.tsx` covers:
  - the demo gate and the permission gate;
  - a Fast Mode answer for the selected cabinet, with its source;
  - a refused command with no tool call;
  - period chips, suggestions and a new dialogue;
  - stopping a running request.
- **Navigation:**
  - `src/components/dashboard/sidebar.test.tsx` covers the 14 destinations and permission filtering;
  - `e2e/authenticated-dashboard.production.e2e.ts` covers the viewer's destinations;
  - `src/components/refrigeration/cabinet-sensor-charts.test.tsx` covers the «Запитати AI» link.
