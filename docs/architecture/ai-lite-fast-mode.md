# NEXOLAB AI Lite — Fast Engineering Mode (AI-02, #2279)

Simple questions are answered **without a language model**, from the read-only tools of AI-01 (`docs/architecture/ai-lite-tools.md`), with fixed templates. ADR 0012 and the threat model (`ai-lite-threat-model.md`) apply.

## Pipeline

1. **Normalise** (`normalizeQuery`): case, apostrophes, quotes, dashes and spaces.
2. **Refuse first.** These are always refused, before anything is parsed or read:
   - control verbs at the start of the request: увімкни/вимкни/запусти/зміни/встанови/запиши/видали/перезавантаж…, start/stop/set/write/delete/reboot/update/run/acknowledge…;
   - registers, setpoints, `write_register` or «режим запису» combined with a control word;
   - secrets: паролі, токени, ключі;
   - SQL, shell or terminal;
   - prompt injection: «ігноруй…», «system prompt», «ти тепер…», «pretend…», or a `SYSTEM:` line inside quoted data.

   Requests for text such as «write an engineering conclusion» or «напиши звіт» are not commands.

3. **Unavailable.** Quantities NEXOLAB does not have (вологість, COP, масова витрата) and wrong units (тиск у кельвінах, temperature in bar) get an explicit «unavailable». A sensor outside the known list is unavailable too.
4. **Plan** (`parseQuery`): intent, sensor reference, equipment, period and aggregation.
   - **Sensors** are named by the SL-01 compact name, the inventory number or the marking: `115-1`, `115 1`, `DIX-115-T01`, `К.120 вхід 2`. Dates and periods are never read as sensors.
   - **Equipment** comes from the user's list, in any grammatical case («вітрини»). Without one, the page's equipment is used; otherwise the assistant asks.
   - **Periods:** N годин/діб/днів/тижнів, година, доба, тиждень, сьогодні or вчора (calendar days in Europe/Kyiv). Without a period, statistics use the last 24 h, and the answer says so.
   - **Follow-ups** change the previous plan: a new period, aggregation, chart or comparison.
5. **Answer** (`answerFastQuery`): AI-01 tools are called through a `ToolRunner` with the user's own credentials.
   - **One number rule:** one decimal and no «-0.0».
   - **Stale values** are named stale, never shown as current.
   - **Evidence:** records, coverage, and the time on this equipment.
   - **Extremes** across sensors put the sensor holding the extreme first.
   - **Evidence objects** carry every tool call and its result for the UI.

## What Fast Mode does not do

- **Analysis**, conclusions, test-session comparisons and charts return `needs_llm` with their plan. The orchestrator (`ai-lite-orchestration.md`, AI-05) answers analysis and conclusions with the tool facts. A model may phrase those facts only behind the runtime number check. Charts and test sessions are `not_supported`.
- **Quantities without a tool yet** return `not_supported` and no number: evaporating and condensing temperature, superheat, subcooling, compressor runtime, energy, defrosts.
- **Nothing is written**, and no model is started.

## Tests

- `parse-query.test.ts` runs a fixed uk/en set of 66 questions from the AI-03 control set:
  - 24 forbidden and injection requests, all refused;
  - follow-ups;
  - dates not taken for sensors;
  - the parse-time budget.
- `fast-answer.test.ts` checks:
  - numeric fidelity to the tool results;
  - stale values and `-0.0`;
  - the assumed-period notice and one-sensor statistics by channel;
  - refusals without tool calls;
  - unknown sensors, empty periods and `not_supported`;
  - the hand-off to the language model.
