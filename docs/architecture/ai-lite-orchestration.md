# NEXOLAB AI Lite — intent and tool orchestration (AI-05, #2282)

The orchestrator answers one question of a conversation. ADR 0012, the threat model (`ai-lite-threat-model.md`), the tools (`ai-lite-tools.md`) and Fast Mode (`ai-lite-fast-mode.md`) apply.

**Owner rule 2026-12-11:** Fast Mode is the planner and the guard. A language model never plans a query, never calls a tool and never sees a credential. It may only phrase the facts that Fast Mode already fetched, and its text is shown only after the runtime check passes. No model is accepted for the Raspberry Pi (`docs/benchmarks/ai-lite/README.md`), so by default no model is configured and the facts are answered deterministically.

This replaces the original AI-05 idea of a model that writes a structured query plan. The planning benchmark stayed below its target, so a model does not plan. The plan schema remains: it now validates the plans that come back from the browser as conversation context.

## Flow

```text
question ─► answerQuestion ─► restoreConversation (validatePlan, cap, expiry)
                         └─► answerFastQuery (refusals, plan, AI-01 tools)
                               │
          answer / refusal / clarification / unavailable / not_supported ─► reply (source: fast_mode)
                               │
                           needs_llm
                               │
     test sessions ────────────┴─► not_supported (no model, no substitute)
     chart ─► the statistics fact plans only, answered by Fast Mode; the page draws them (AI-08)
     analysis, conclusion ─► fact plans: statistics + data quality per quantity, via answerPlan
                               │  (an unknown sensor, a missing period or an unsupported calculation is the answer)
                               ▼
                facts (deterministic lines) ─► no explainer ─► reply (source: facts, fallback: no_explainer)
                               │                 + the rule-based conclusion (rule-conclusions.ts, #2283)
                               │
                           explainer.explain(request, signal) with a timeout
                               │
                       checkExplanation ─► fails ─► reply (source: facts, fallback: reason)
                               │
                             passes ─► reply (source: model): explanation + the same facts
```

## Rule-based conclusion without a model (#2283, AI-06)

When no model explains the facts, an analysis or a conclusion also gets a rule-based engineering conclusion (`rule-conclusions.ts`). It is built only from the measurements the analysis read; the facts list stays the measurements alone.

Each finding follows the brief's structure: observation → data → possible causes → confidence → what to check → recommended actions. The rules:

| Rule               | When                                         | Possible causes (hypotheses)                                                                                                              |
| ------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| no valid reading   | a sensor has no valid reading in the period  | the sensor is disconnected or faulty, the channel was bound later, no communication with the controller                                   |
| incomplete data    | any gap, or coverage below 95 %              | every sensor: a common cause (Device Agent link, RS-485 bus, power, restart); some sensors: those sensors, their channels or their wiring |
| invalid readings   | any invalid reading                          | an open or shorted sensor, a value out of range, communication errors                                                                     |
| spread of averages | at least two temperature sensors in one unit | sensor positions, uneven cold distribution, doors or loading                                                                              |

- **Numbers.** Every number is a measurement or the difference of two averages as the answer shows them, so «4.0 − 3.5 = 0.5» always agrees.
- **No regime judgement.** The assistant has no configured limits (setpoints, alarm limits), so it never calls a temperature too high or too low.
- **No action on the equipment.** The recommended actions are checks only.

## Code (`src/features/assistant/orchestration/`)

- `orchestrate.ts`
  - `answerQuestion(question, { run, explainer?, explainTimeoutMs? }, options)` returns an `AssistantReply`: mode, source, plan, text, facts, explanation, fallback, evidence and the next conversation context.
  - `Explainer` is the only model port: `explain(request, signal)`. It gets no tools, plans or credentials. The AI-04 runtime adapter implements it for an accepted model; none is bundled.
  - `buildExplainRequest` keeps three things apart:
    - the fixed `EXPLAIN_INSTRUCTIONS` (the system message);
    - the bounded question (500 characters, no control characters);
    - at most 40 bounded facts (300 characters each), sent as a data block.

    Tool data never becomes part of the instructions.

  - A caller-supplied `previous` plan is ignored; only the validated conversation context is used.
- `plan-schema.ts`
  - `validatePlan` accepts only the fields Fast Mode writes, with allow-listed values.
  - References are at most 80 characters, without control characters.
  - Relative periods run from 1 minute to 31 days. Absolute periods must be ordered ISO instants, at most 31 days apart.
  - Anything else becomes `null`. The result is a fresh plain object.
- `conversation.ts`
  - Only plans are kept, never text, so a follow-up such as «а за останню годину?» or «порівняй з попередньою добою» changes the previous plan.
  - At most 6 turns are kept. A turn expires after 30 minutes, and future turns are dropped.
  - Refusals, clarifications and unavailable answers are not remembered.
- `numeric-fidelity.ts` (`checkExplanation`) — an explanation is shown only if all of the following hold:
  - it is text of at most 1,200 characters and 12 lines;
  - it has no control or bidirectional characters, markup, links or digits outside 0–9;
  - it has no numbers written in words (uk/en);
  - it has no scaled number notations («7.3e2», «7.3 × 10^2», «8.6k», hexadecimal);
  - it gives no advice to operate the equipment anywhere in a sentence: an unambiguous control phrase («disable the compressor», «вимкніть»), or a control verb after a recommending phrase («you should lower…», «варто змінити…»). Describing what happened is allowed;
  - no sentence would be refused by the Fast Mode refusal rules (commands, setpoints, registers, injected instructions, secrets, code);
  - every number token, with its sign, is copied exactly from the facts or the question. «0.6» does not match «-0.6», and «7.30» does not match «7.3».
  - a number written with a unit has that same unit in the facts: «7.3 °F», «7.3 bar» or «7.3 degrees» never pass for «7.3 °C»;

## Analysed quantities

- **Facts cover temperature and pressure only.** A question that names energy, superheat, subcooling, evaporating or condensing temperature, the compressor or defrosts is `not_supported`; temperature or pressure is never given in its place.
- **Quantities used:**
  - the plan's own quantity, or the quantities the question names;
  - for a sensor, its own quantity;
  - otherwise temperature, and the first fact line says it was assumed.
- **Comparisons Fast Mode hands over with a reason** (several sensors or pieces of equipment, alarms or data quality between periods) are `not_supported`. The page's equipment is never analysed in their place.
- **The resolved quantities are remembered** in the plan, so a period-only follow-up («and over the last hour?») stays about the same measurements.

## Fallbacks

| Reason             | When                                                                    | Operator sees                                          |
| ------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------ |
| `no_explainer`     | no model configured (default)                                           | «Пояснення моделлю на цій установці вимкнене.» + facts |
| `timeout`          | no explanation within `explainTimeoutMs` (20 s); the request is aborted | «Пояснення не надійшло вчасно.» + facts                |
| `explainer_error`  | the adapter failed                                                      | «Пояснення зараз недоступне.» + facts                  |
| `invalid_output`   | not text, too long, markup, links, other digits                         | format-check notice + facts                            |
| `numeric_mismatch` | a number not copied exactly from the facts or question                  | number-check notice + facts                            |
| `spelled_number`   | a number in words                                                       | number-check notice + facts                            |
| `unsafe_output`    | a command, setpoint, injected instruction, secret or code               | safety-check notice + facts                            |

## Limits

- The check guarantees that every number shown was in the facts or the question, with its sign. It does not prove that a number is attributed to the right sensor. The facts are therefore always shown under the explanation, and the UI (AI-07/AI-08) labels the explanation as generated.
- Numbers inside free-text data (an equipment or sensor name) count as facts, because they are tool results.
- **Charts:** a chart question is answered with the statistics of its period, with no model and no data quality; the page draws them (AI-08). A test-session comparison is not supported yet and returns `not_supported`, never another answer.
- Nothing here starts a model, downloads weights or calls a network service. The runtime and the Resource Governor are AI-04 (#2281).

## Tests

- `orchestrate.test.ts`:
  - simple questions go through Fast Mode only;
  - follow-ups use the returned context;
  - tampered, expired and future contexts are rejected, and so is a caller-supplied plan;
  - the turn limit holds, and refusals are not remembered;
  - facts are given without a model;
  - an explanation is accepted only when it copies every number with its sign;
  - sign drops, invented numbers, spelled numbers, commands, links, markup and other digits are rejected;
  - instructions injected through tool data stay data;
  - a slow model is timed out and aborted, and a failing model falls back;
  - input is bounded;
  - clarification, unavailable and not_supported answers are given without facts;
  - forbidden requests are refused before any tool or model.
- `plan-schema.test.ts`:
  - every Fast Mode plan validates as a copy;
  - unknown, oversized and impossible plans and periods are rejected;
  - number tokens keep their sign, and the check rules are enforced.
