# XJP60D status timing trial (#2525)

The [earlier investigation](issue-916-xjp60d-status-read-timeout-validation.md) found that the first status request could time out while its retry succeeded. The same order was observed passively on a section controller. A request timeout and a missing logical reading have different denominators.

## What can change

`XJP60D_STATUS_GAP_MS` belongs to the Device Agent process. Unset or `0` preserves the original timing. The only other choices are `5`, `10` and `20` milliseconds. A different setting prevents reader construction. Verify configuration before any switch. The agent reads the setting at reader construction. A rollout must pass it explicitly to the container. It is not a live control.

The delay occurs once after the value response, before the separate FC03 status transaction. It applies to all scheduled XJP60D channels in this process, including section addresses. Discovery, preflight, unscoped reads and other families do not opt in. Serial timeout, retries and decoding stay unchanged. Physical request latency excludes the delay. Check full polling cadence independently.

## Controlled comparison

1. Confirm the commissioned agent source and registry. Use a reviewed build matching that baseline with the narrow pacing change. Preserve the previous image, settings, outbox, rollback procedure and active device mappings. Verify available storage, recovery and explicit owner approval before changing the site. Never start a second reader on a live bus.
2. First record the unchanged baseline. Use existing health snapshots and the same normal load throughout. For each window record the agent start identity, duration, logical successes and communication failures, physical timeouts, retries, protocol errors, freshness and queue depth. Reject counter resets inside a window. Keep raw data on site.
3. Start with the shortest approved nonzero interval. Compare equal windows of at least 30 minutes after warmup, then repeat the zero-delay baseline. Use the same image and a separate approved window for each switch. Prefer a spare bench. Consider a longer delay only if evidence warrants it.
4. Compare timeouts per logical poll, terminal failures per logical poll, maximum sample interval, freshness of every target and other families. Require fewer retries in repeated comparable windows with no increase in terminal failures, no new missed cadence and no accumulating queue. Validate over a full operating day before accepting. A short run with no failure is inconclusive.
5. End the trial on loss of freshness, worsening errors, new bus contention or growing backlog. Restore the previous approved image and exact settings. Verify the original registry, healthy agent, MQTT, draining outbox and advancing database timestamps. A software test does not establish hardware acceptance.
