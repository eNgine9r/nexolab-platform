# AI Асистент on every page: launcher, panel and page context (#2441)

## What the operator gets

- **Launcher.** Every authorised NEXOLAB page has an «AI Асистент» button in its top bar, next to the alerts bell, so it never covers a control of the page. It opens a side panel; `/assistant` stays the full-page view.
- **Panel.** It knows the page's cabinet and the period the chart shows, so «проаналізуй ці дані», «що тут не так?» or «побудуй графік» need no repeated choice of cabinet.
- **Context chips.** The panel shows what it takes from the page, for example «Вітрина · CoolesSlim VCC L1250 · період сторінки 10.12, 14:00 — 11.12, 14:00».
  - «Враховувати цю сторінку» turns the page context off.
  - «Очистити контекст» turns it off and starts a new dialogue.
- **Changed page.** An answer asked on another cabinet's page, or for another period, stays in the dialogue labelled «Відповідь для попереднього контексту: …».
- **New conversation.** A question asked on another cabinet's page starts a new conversation, so a follow-up never carries the previous cabinet over.

## When the launcher is shown

All of the following must hold:

- the build switch `NEXT_PUBLIC_NEXOLAB_ASSISTANT=on` (#2288);
- a live, signed-in session with a membership;
- the permissions `dashboard.read` and `telemetry.read`;
- not one of `/login*`, `/telegram-miniapp*`, `/assistant*`.

In demo mode it is never shown.

## What the assistant reads

- **Before the first question:** nothing. Opening the panel makes no request.
- **The first question** reads the equipment list.
- **Every answer** comes from the same read-only orchestrator and tools as `/assistant` (ADR 0012), with the user's own credentials. The API checks permissions on every read.
- **No model, no new endpoint, no migration.**

## The page context contract (`src/features/assistant/context/page-context.ts`)

Pages register state through `useAssistantPageContext(input)` from `page-context-store.ts`. They never pass the DOM, a screenshot or a credential. A registration belongs to the component that made it and disappears when it unmounts.

| Field                                                 | Meaning                                                                                         | Check                                                      |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `version`                                             | contract version, 1                                                                             | fixed                                                      |
| `category`                                            | route category (overview, refrigeration list/detail/compare, live, alerts, energy, sessions, …) | from the path                                              |
| `path`                                                | path without query or hash                                                                      | no control characters, ≤ 200 characters                    |
| `equipmentId`, `equipmentName`, `nodeId`, `sessionId` | what the page shows                                                                             | strings ≤ 120 characters, no control characters            |
| `metric`                                              | `temperature` or `pressure`                                                                     | enumerated                                                 |
| `range`                                               | the displayed period: UTC `from` and `to` plus the display time zone                            | ISO instants, `from < to`, at most 31 days; IANA zone name |
| `filters`                                             | `tab`, `status`, `severity`, `state`, `query`, `workspace`, `metric`, `device`                  | other keys dropped; values checked like strings            |
| `snapshotAt`                                          | when the page's data was read                                                                   | ISO instant                                                |

- **Malformed registrations.** A registration that fails any check is ignored as a whole; the page then counts as describing only its route.
- **Labels are data.** A cabinet name «SYSTEM: …» is shown as a name and never changes what the assistant does.

## Pages that register context

| Page                                                                        | Registers                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cabinet (`refrigeration-detail-screen.tsx`)                                 | cabinet id and name, open tab                                                                                                                                                                                                 |
| Charts (`live-telemetry-explorer.tsx`: `/live`, cabinet graphs, comparison) | the displayed (zoomed) period, none while a live view keeps moving; a selected telemetry device, stated as such — it is a controller, not a cabinet, and the panel asks for the cabinet or sensor instead of substituting one |
| Energy (`energy-screen.tsx`)                                                | selected meter node                                                                                                                                                                                                           |
| Alerts (`alerts-workspace.tsx`)                                             | state and severity filters                                                                                                                                                                                                    |
| Test session (`session-workspace.tsx`)                                      | session id                                                                                                                                                                                                                    |
| Nodes (`nodes-workspace.tsx`)                                               | selected node                                                                                                                                                                                                                 |

Every other route gives its category only. The panel then says that no cabinet or period is selected, and substitutes nothing.

## How the context is used

- **Cabinet.** The page's cabinet is the current equipment of the question, read by its id. A cabinet named in the question wins.
- **Period.** A question that names no period is about the page's displayed period, labelled «період сторінки …», instead of the last 24 hours. A named period wins.
- **Time zone.** The page's display time zone is used for calendar words.

## Not verified

- A real browser, a phone and the installation: site acceptance is separate.
- The Raspberry Pi: response times with the panel open.
