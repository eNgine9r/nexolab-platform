# NEXOLAB Smart Layout — sensor markers on equipment schemes

Programme E7 (#2272). This document grows with each Work Package: SL-01 #2273 (compact label and marker), SL-02 #2274
(global marker size), SL-03 #2275 (individual size), SL-04 #2276 (details and acceptance).

## Where markers are drawn

| Path       | Canvas                                                        | Used when                                                                                  |
| ---------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Production | `src/components/refrigeration/camera-scoped-image-canvas.tsx` | the equipment has a climate chamber or node and the sensor configuration repository exists |
| Legacy     | `src/components/refrigeration/refrigeration-image-canvas.tsx` | otherwise (`refrigeration-layout-workspace`)                                               |

Both render the marker content through one component, `sensor-marker-content.tsx`, so the two paths cannot drift.
Marker positions are normalised image coordinates (0..1) in the versioned layout draft/revision contract; live values
come from one poll per equipment (`structural-snapshot`), not one request per marker.

## SL-01: compact label and two-line marker (#2273)

**Presentation only.** The compact label changes nothing that is stored or computed: channel id, equipment id, bindings,
history, alert rules, chart settings, calibration, reports and exports keep their identifiers. The stored marker label
(the operator's name, or the physical sensor's inventory number) stays the full name.

**Rule** (`src/features/refrigeration/compact-sensor-label.ts`):

1. The operator's name carries an explicit Dixell designation and input — `DIX-115-T01`, `DIX115T1`, `К.115 · вхід 1`,
   `K.115 input 1`, `К.115-1` — → `115-1` (controller designation, input number, leading zeros dropped).
2. Otherwise the name is shown as it is. No Dixell format is guessed for other equipment.
3. **Never from a Modbus address** or from the address part of a channel id: after an address move (#2261) the address no
   longer names the controller (`rs485-sdm120:7-S01` belongs to К.120 at address 31).

**Marker.** Two lines: the compact label (small) and the current value (dominant). The value uses the unit of the
channel (temperature as `°`, otherwise its unit), one decimal, the ordinary minus sign, `—` when there is no value (never
`0 °C`). A state other than «Актуально» also shows an icon, and the accessible description names it, so the state never
depends on colour: «Попередження», «Тривога», «Недостовірне значення» (a value whose quality is not a recognised good one, e.g. `unknown` for an out-of-range analog input — never «Актуально»), «Дані застаріли», «Немає зв’язку», «Помилка датчика», «Не підключено»,
«Немає даних». The semantic colours of the states are unchanged.

**Accessibility.** The marker's accessible name stays «Вибрати датчик {full name} на схемі»; its description is
«{full name}: {value}, {state}», also shown as the native tooltip. Full details (controller, channel, address, time,
location, chart link) are SL-04.
