# XJP60D response diagnostics (#2536)

The pilot logs contain terminal errors for more than one expected unit. The received address byte differs from the requested unit. A CRC check precedes the address check. A matching CRC does not establish the physical origin of a response. Do not infer that another controller is installed or reassign any device from this byte.

## Reading the evidence

On a build containing this change, use local `GET /health` or `GET /metrics` on the Device Agent. Select the same `acquisition.targets[]` item by bus, target ID, function, operation and unit across the comparison. The optional `xjp60d_responses` object is limited to explicit normal single-register XJP60D FC03 polls. Its `value` and `status` entries appear when first observed. A missing role has no observations. Older builds lack the entire field.

| Field per role                                                      | Meaning                                                                                                                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `attempts`, `retries`                                               | All physical requests and the subset after attempt one                                                                               |
| `successes`, `timeouts`                                             | Successful requests and timed-out requests, including retries                                                                        |
| `wrong_unit`, `wrong_unit_on_retry`                                 | Rejected unit mismatches and the subset that occurred on a retry                                                                     |
| `last_expected_unit`, `last_received_unit`, `last_mismatch_attempt` | Requested unit, response address byte and attempt at the latest mismatch for that role. All three are null until the first mismatch. |

Compute first-attempt address errors as the change in `wrong_unit` minus the change in `wrong_unit_on_retry`. Compare equal windows on an unchanged agent and registry. Reject counter resets or missing channels. Use the latest address pair only if the corresponding mismatch counter increased. A later success keeps the diagnostic history. Several failures between snapshots may have different causes.

A section may retain its logical target ID when its base address changes. The parent target stores the first observed unit for the lifetime of those counters. For a specific mismatch, read the requested and received units from the same role. Both refer to the failed attempt. Start a fresh comparison after any mapping change.

A mismatch is already part of `outcomes.protocol_error`. Never add those two counts together. A value request can succeed before the status request fails. Use `GET /api/v1/xjp60d/configuration` and compare `target_diagnostics[].outcomes` to measure completed polls. Never count a physical success as a valid logical sample without checking the complete result and quality.

## Controlled follow-up

1. Record the unchanged baseline first. A second serial reader, a scan or direct probe would change the conditions.
2. Verify release and recovery gates, the previously retired bus configuration (#1513), registry identity, queue, cadence and owner approval before any site change. Retain the installed container and settings for rollback. A release label alone cannot reproduce a locally modified agent.
3. In an approved comparison, change only one setting at a time. Separate status timeouts from rejected responses per register role. Compare terminal failures, freshness, adherence to the schedule and queue depth on all buses. Stop on regression and restore the retained agent and configuration.
4. When the received unit is unexpected, check the installation's documented address assignments and whether the adapter belongs exclusively to the intended reader. Any physical inspection or change requires the owner. Keep rejecting the full poll on mismatch. The diagnostics change neither the retry budget nor how frames are accepted.
