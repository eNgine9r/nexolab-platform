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

## SL-02: marker size on the scheme (#2274)

**What it changes.** The size of the markers only: 50–150 %, in steps of 5 %, default 100 %. The photo zoom (60–180 %) is
a separate control and stays as it is. A marker keeps its normalised position and stays centred on its point at every
size. Label, value, padding, icon and corner radius scale together (CSS `scale` on the marker, `--marker-scale`). At small
sizes an invisible margin of about 6 px keeps the marker easy to press or tap.

**Who changes what.**

| Who                                                     | Control changes                     | Where it is kept                                         |
| ------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------- |
| Editor in edit mode (`equipment.manage`, draft editing) | the scheme's size, in the draft     | Telemetry Service, saved with «Зберегти», versioned      |
| Anybody in view mode                                    | their own size for this scheme only | the browser (`localStorage`), never sent; reset → scheme |

A size change alone is unsaved work: «Зберегти» becomes available, «Скасувати» returns to the saved size, and leaving
the page asks first. Conflicts follow the existing draft-version path, so a size is never written over another
operator's newer scheme without the usual choice.

**Contract (Telemetry Service, migration `20261211_0046`).**

- `display_settings` (JSON, nullable) is added to `refrigeration_layout_drafts` and `refrigeration_layout_revisions`.
- API field `display`: `{marker_mode: "compact", marker_size_percent, marker_size_overrides: {sensor_id: percent}}`.
  - Both sizes follow the 50–150 / 5 rule, with at most 120 individual sizes, which belong to SL-03.
  - Unknown fields are refused with 422.
- `PUT …/layout/draft` and `PUT …/sensor-configuration` accept an optional `display`. **When it is absent, the stored
  value is kept**, so a client older than SL-02 never resets the size.
- Draft and revision responses always carry `display`; a scheme saved before SL-02 reads as the defaults. Publishing
  copies the value, and restoring a revision restores it.
- The rollback (`downgrade` to `20261210_0045`) drops only the two columns. Placements, images, bindings and history stay,
  and the markers return to 100 %.

**Mixed versions.** A frontend with SL-02 against an older Telemetry Service receives no `display`. The control then
changes only the viewer's own size, and nothing is sent, because an older service would ignore the field.

**Controls.** In the canvas toolbar, next to the photo controls, there is a «Розмір маркерів» group:

- «Зменшити маркери» and «Збільшити маркери» buttons;
- a slider with ticks at 50/75/100/125/150, whose value is announced in per cent;
- the value shown in %;
- a reset button: to 100 % for the scheme, or to the scheme's size for a viewer.

The group's description says whether the size belongs to the scheme or only to this browser.

## SL-03: individual marker size (#2275)

In edit mode, the selected marker gets a «Розмір маркера» panel next to the placement manager:

- **Як у схемі ({n}%)** follows the scheme's size.
- **Власний** gives this marker its own size: 50–150 % in steps of 5, with a slider and the value.
- **The reset button** returns the marker to the scheme's size.

The own size **replaces** the scheme's size for that marker, so the two are never multiplied. A viewer's own size (SL-02)
changes the markers that follow the scheme; a marker with its own size keeps it.

**Storage.** The size is kept in the same versioned contract as SL-02: `display.marker_size_overrides`, keyed by the
sensor id of the placement. The server enforces 50–150 % in steps of 5, at most 120 entries. Own sizes of markers
removed from the scheme are not saved. Older schemes and clients without the field read as «no own sizes». Like any
other scheme change, an own size is saved with «Зберегти», cancelled with «Скасувати», and published and restored with
the scheme.

## SL-04: marker details (#2276)

In view mode a marker shows a details card next to it:

- **How it opens.** Mouse hover or keyboard focus shows a preview, and the pointer can move onto the card. Selecting
  the marker (click, tap, Enter or Space) pins the card. Escape on the marker, or «Закрити», closes it; selecting the
  marker again reopens it.
- **What it shows.**
  - the compact and the full name;
  - the value with its unit, or «немає значення»;
  - the state, with the same names as the marker (SL-01);
  - the measurement time in Europe/Kyiv;
  - the channel id, the description when it differs from the name, and the place (side · shelf · position);
  - «Відкрити графік», which opens the cabinet's «Графіки» tab, with the unsaved-changes guard as for any tab switch.
- **No extra polling.** The card reads only the sensor that the scheme already renders, so its value and state follow
  the live data without re-mounting the marker.
- **Placement.** The card is placed beside the marker and flipped near the right or bottom edge of the photo.
- **Edit mode.** The card is not shown while the scheme is edited, so it never covers editing.
- **Not shown yet.** The controller, model and Modbus address of a sensor are not part of the scheme's sensor data;
  they are shown on the «Контролер» tab and remain there.

Browser acceptance (desktop/tablet/phone, fullscreen, browser zoom, 6/24/48/60 markers and the 120-marker stress run)
is the next part of SL-04.
