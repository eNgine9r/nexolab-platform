from __future__ import annotations

import io
import json
import os
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from functools import partial
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.reports.domain import ArtifactDescriptor, canonical_json_bytes, sha256_hex
from app.sessions.statistics import (
    ChannelStatistics,
    compute_session_statistics,
    limits_from_payloads,
    pause_intervals,
    sample_from_mapping,
)
from app.reports.renderer import (
    ParsedCsv,
    RenderedReportArtifact,
    _csv_rows,
    _json_object,
    _require_artifacts,
    _verify_evidence,
)

PDF_MEDIA_TYPE = "application/pdf"
PDF_RENDERER_VERSION = "nexolab-pdf-protocol-v3"  # v2: shared statistics (#1934); v3: ISO/IEC 17025 7.8 content (#1935)
_DEFAULT_FONT_PATHS = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
)
_DEFAULT_BOLD_FONT_PATHS = (
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
)
_FONT_NAME = "NEXOLABDejaVuSans"
_FONT_BOLD_NAME = "NEXOLABDejaVuSansBold"


@dataclass(frozen=True, slots=True)
class ProtocolApproval:
    """#1935: the approval the protocol is issued under (a protocol is rendered after approval)."""

    approved_by: str
    approved_at: datetime
    reason: str | None
    superseded_by_report_id: str | None = None
    superseded_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class ProtocolContext:
    approval: ProtocolApproval | None = None
    laboratory_name: str | None = None
    replaces_report_id: str | None = None
    replaces_report_version: int | None = None


def render_pdf_protocol(
    artifacts: Mapping[str, bytes],
    *,
    context: ProtocolContext | None = None,
    font_path: str | None = None,
    bold_font_path: str | None = None,
) -> RenderedReportArtifact:
    frozen = {name: bytes(content) for name, content in artifacts.items()}
    _require_artifacts(frozen)
    manifest = _json_object(frozen["manifest.json"], "manifest.json")
    source = _json_object(frozen["source-snapshot.json"], "source-snapshot.json")
    descriptors = _verify_evidence(frozen, manifest, source)
    telemetry = _csv_rows(
        frozen["telemetry.csv"],
        "telemetry.csv",
        descriptors["telemetry.csv"].row_count,
    )
    alerts = _csv_rows(
        frozen["alert-transitions.csv"],
        "alert-transitions.csv",
        descriptors["alert-transitions.csv"].row_count,
    )
    regular, bold = _register_fonts(font_path, bold_font_path)
    content = _build_pdf(
        manifest=manifest,
        source=source,
        descriptors=descriptors,
        manifest_content=frozen["manifest.json"],
        telemetry=telemetry,
        alerts=alerts,
        regular_font=regular,
        bold_font=bold,
        context=context or ProtocolContext(),
    )
    descriptor = ArtifactDescriptor.from_bytes(
        name="protocol.pdf",
        media_type=PDF_MEDIA_TYPE,
        content=content,
    )
    return RenderedReportArtifact(descriptor, content, PDF_RENDERER_VERSION)


def _build_pdf(
    *,
    manifest: Mapping[str, Any],
    source: Mapping[str, Any],
    descriptors: Mapping[str, ArtifactDescriptor],
    manifest_content: bytes,
    telemetry: ParsedCsv,
    alerts: ParsedCsv,
    regular_font: str,
    bold_font: str,
    context: ProtocolContext,
) -> bytes:
    report = _mapping(manifest.get("report"), "manifest.report")
    metadata = _mapping(source.get("metadata"), "source.metadata")
    session = _mapping(metadata.get("session"), "source.metadata.session")
    report_id = _text(report.get("id"))
    verification_payload = {
        "schema": "nexolab.report-verification.v1",
        "report_id": report_id,
        "organization_id": report.get("organization_id"),
        "session_id": report.get("session_id"),
        "report_version": report.get("version"),
        "manifest_sha256": sha256_hex(manifest_content),
        "source_sha256": report.get("source_sha256"),
        "renderer_version": PDF_RENDERER_VERSION,
    }
    verification_bytes = canonical_json_bytes(verification_payload)
    buffer = io.BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=17 * mm,
        bottomMargin=17 * mm,
        title="Протокол випробування NEXOLAB",
        author="NEXOLAB",
        subject="Протокол випробування з незмінних даних",
        creator=PDF_RENDERER_VERSION,
    )
    styles = _styles(regular_font, bold_font)
    statistics = _session_statistics(telemetry.rows, source)
    configuration = metadata.get("configuration")
    configuration = configuration if isinstance(configuration, Mapping) else {}
    approval = context.approval
    story: list[Any] = [
        Paragraph(escape(_text(context.laboratory_name) or "NEXOLAB"), styles["brand"]),
        Paragraph("Протокол випробування", styles["title"]),
        Paragraph(
            escape(f"№ {_text(session.get('session_number'))} · версія звіту {_text(report.get('version'))}"),
            styles["body"],
        ),
        Spacer(1, 4 * mm),
        _key_value_table(
            [
                ("Випробування", session.get("title")),
                ("Замовник", session.get("customer")),
                ("Об’єкт випробування", session.get("test_object")),
                ("Модель", session.get("model")),
                ("Серійний номер", session.get("serial_number")),
                ("Стандарт", session.get("standard")),
                ("Методика", session.get("method")),
                ("Оператор", session.get("operator_id")),
                ("Відповідальний інженер", session.get("responsible_engineer_id")),
                ("Період даних (UTC)", _interval(source)),
                ("Сформовано (UTC)", report.get("generated_at")),
                ("Сформував", report.get("generated_by")),
            ],
            styles,
        ),
        Spacer(1, 3 * mm),
        _approval_block(approval, context, styles),
        Spacer(1, 5 * mm),
        Paragraph("Умови випробування", styles["heading"]),
        _conditions_table(metadata, styles),
        Spacer(1, 5 * mm),
        Paragraph("Засоби вимірювань", styles["heading"]),
        _instruments_table(configuration, styles),
        Spacer(1, 5 * mm),
        Paragraph("Результати вимірювань", styles["heading"]),
        _telemetry_table(statistics, source, styles),
        Spacer(1, 5 * mm),
        Paragraph("Допуски та висновок", styles["heading"]),
        _verdict_table(statistics, metadata, styles),
        Spacer(1, 3 * mm),
        Paragraph(UNCERTAINTY_STATEMENT, styles["notice"]),
        Spacer(1, 5 * mm),
        Paragraph("Журнал тривог", styles["heading"]),
        _alerts_table(alerts.rows, styles),
        PageBreak(),
        Paragraph("Незмінні докази", styles["heading"]),
        _evidence_table(descriptors, manifest_content, styles),
        Spacer(1, 5 * mm),
        Paragraph("Дані для перевірки", styles["heading"]),
        Paragraph(
            _wrap_token(verification_bytes.decode("utf-8").strip(), 72),
            styles["code"],
        ),
        Spacer(1, 2 * mm),
        Paragraph(
            "SHA-256 даних для перевірки: "
            + _wrap_token(sha256_hex(verification_bytes), 16),
            styles["small"],
        ),
        Spacer(1, 5 * mm),
        Paragraph("Ідентифікатори", styles["heading"]),
        _key_value_table(
            [
                ("Звіт", report_id),
                ("Випробування", report.get("session_id")),
                ("Організація", report.get("organization_id")),
                ("Версія рендерера", PDF_RENDERER_VERSION),
            ],
            styles,
        ),
        Spacer(1, 5 * mm),
        Paragraph("Склад зафіксованого джерела", styles["heading"]),
        _inventory_table(metadata, styles),
        Spacer(1, 8 * mm),
        Paragraph(
            "Протокол сформовано лише з незмінних артефактів звіту; поточна телеметрія, тривоги, "
            "конфігурація чи дані операторів не використовуються. Результати стосуються лише "
            "випробуваного об’єкта.",
            styles["notice"],
        ),
    ]

    document.build(
        story,
        canvasmaker=partial(
            _ProtocolCanvas,
            footer_font=regular_font,
            footer_label=f"Протокол № {_text(session.get('session_number'))} · звіт {report_id}",
        ),
    )
    return buffer.getvalue()


class _ProtocolCanvas(canvas.Canvas):
    """#1935: every page carries «Сторінка N з M»; pages are kept until the total is known."""

    def __init__(self, *args: Any, footer_font: str, footer_label: str, **kwargs: Any) -> None:
        kwargs["invariant"] = 1
        kwargs["pageCompression"] = 1
        super().__init__(*args, **kwargs)
        self._footer_font = footer_font
        self._footer_label = footer_label
        self._page_states: list[dict[str, Any]] = []
        self.setAuthor("NEXOLAB")
        self.setCreator(PDF_RENDERER_VERSION)
        self.setTitle("Протокол випробування NEXOLAB")
        self.setSubject("Frozen telemetry and alert evidence")
        self.setKeywords("NEXOLAB report telemetry evidence verification")

    def showPage(self) -> None:  # noqa: N802 - ReportLab API
        self._page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self) -> None:
        total = len(self._page_states)
        for state in self._page_states:
            self.__dict__.update(state)
            self._draw_footer(total)
            super().showPage()
        super().save()

    def _draw_footer(self, total: int) -> None:
        self.saveState()
        self.setFont(self._footer_font, 7)
        self.setFillColor(colors.HexColor("#5A6270"))
        self.drawString(16 * mm, 9 * mm, self._footer_label)
        self.drawRightString(
            A4[0] - 16 * mm,
            9 * mm,
            f"Сторінка {self._pageNumber} з {total} | {PDF_RENDERER_VERSION}",
        )
        self.restoreState()


def _styles(regular_font: str, bold_font: str) -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "brand": ParagraphStyle(
            "brand",
            parent=base["Normal"],
            fontName=bold_font,
            fontSize=10,
            leading=12,
            textColor=colors.HexColor("#4955FF"),
            alignment=TA_LEFT,
        ),
        "title": ParagraphStyle(
            "title",
            parent=base["Title"],
            fontName=bold_font,
            fontSize=21,
            leading=25,
            textColor=colors.HexColor("#10131A"),
            alignment=TA_LEFT,
            spaceAfter=0,
        ),
        "heading": ParagraphStyle(
            "heading",
            parent=base["Heading2"],
            fontName=bold_font,
            fontSize=12,
            leading=15,
            textColor=colors.HexColor("#10131A"),
            spaceAfter=5,
            keepWithNext=True,
        ),
        "body": ParagraphStyle(
            "body",
            parent=base["BodyText"],
            fontName=regular_font,
            fontSize=8.2,
            leading=10.5,
            textColor=colors.HexColor("#252A34"),
        ),
        "small": ParagraphStyle(
            "small",
            parent=base["BodyText"],
            fontName=regular_font,
            fontSize=7.2,
            leading=9,
            textColor=colors.HexColor("#353B47"),
        ),
        "code": ParagraphStyle(
            "code",
            parent=base["Code"],
            fontName=regular_font,
            fontSize=6.6,
            leading=8.4,
            textColor=colors.HexColor("#1F2630"),
            backColor=colors.HexColor("#F2F4F8"),
            borderPadding=6,
            wordWrap="CJK",
        ),
        "notice": ParagraphStyle(
            "notice",
            parent=base["BodyText"],
            fontName=regular_font,
            fontSize=8,
            leading=11,
            textColor=colors.HexColor("#353B47"),
            backColor=colors.HexColor("#F2F4F8"),
            borderPadding=8,
        ),
        "table_header": ParagraphStyle(
            "table_header",
            parent=base["Normal"],
            fontName=bold_font,
            fontSize=7,
            leading=8.5,
            textColor=colors.white,
            alignment=TA_CENTER,
        ),
        "table_cell": ParagraphStyle(
            "table_cell",
            parent=base["Normal"],
            fontName=regular_font,
            fontSize=6.8,
            leading=8.2,
            textColor=colors.HexColor("#252A34"),
            alignment=TA_LEFT,
        ),
    }


def _key_value_table(
    rows: list[tuple[str, Any]],
    styles: Mapping[str, ParagraphStyle],
) -> Table:
    body = [
        [
            Paragraph(escape(label), styles["table_cell"]),
            Paragraph(escape(_text(value)), styles["body"]),
        ]
        for label, value in rows
        if _text(value)
    ]
    table = Table(body, colWidths=(46 * mm, 132 * mm), hAlign="LEFT")
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#F2F4F8")),
                ("FONTNAME", (0, 0), (0, -1), styles["table_cell"].fontName),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#D7DCE5")),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    return table


def _telemetry_table(
    rows: list[ChannelStatistics],
    source: Mapping[str, Any],
    styles: Mapping[str, ParagraphStyle],
) -> Any:
    """#1934: the same statistics as the session screen (valid samples only, pauses excluded)."""
    headers = (
        "Канал",
        "Показник",
        "Враховано / недійсні / пауза",
        "Мін",
        "Макс",
        "Середнє",
        "СКВ",
        "Пропуски",
        "Час у межах",
        "Період (UTC)",
    )
    if not rows:
        return Paragraph("Вимірювань у звіті немає.", styles["body"])
    stage_names = _stage_names(source)
    data: list[list[Any]] = [[Paragraph(value, styles["table_header"]) for value in headers]]
    for row in rows:
        channel = f"{row.equipment_id} / {row.channel_id}"
        if row.stage_id is not None:
            channel = f"{stage_names.get(row.stage_id, row.stage_id)}: {channel}"
        gaps = str(row.gap_count)
        if row.longest_gap_seconds is not None:
            gaps += f" (макс. {row.longest_gap_seconds:.0f} с)"
        data.append(
            [
                _p(channel, styles),
                _p(f"{row.metric} [{row.unit}]", styles),
                _p(f"{row.valid_count} / {row.invalid_count} / {row.paused_count}", styles),
                _p(_decimal(_rounded(row.minimum)), styles),
                _p(_decimal(_rounded(row.maximum)), styles),
                _p(_decimal(_rounded(row.mean)), styles),
                _p(_decimal(_rounded(row.stddev)), styles),
                _p(gaps, styles),
                _p(_time_in_range(row), styles),
                _p(f"{_iso(row.first_captured_at)} - {_iso(row.last_captured_at)}", styles),
            ]
        )
    return _styled_table(
        data,
        (26, 22, 18, 13, 13, 13, 12, 12, 15, 34),
        repeat_rows=1,
    )


UNCERTAINTY_STATEMENT = (
    "Невизначеність вимірювань: система не оцінює невизначеність. Для оцінювання використовуйте сертифікати "
    "калібрування засобів вимірювань, наведені вище, та методику випробування. Висновок «відповідає» означає, "
    "що жодне враховане вимірювання не вийшло за допуск, без урахування невизначеності (просте правило "
    "прийняття)."
)

_EVENT_LABELS = {
    "running": "запуск або відновлення",
    "paused": "пауза",
    "completed": "завершення",
    "cancelled": "скасування",
}


def _approval_block(
    approval: ProtocolApproval | None,
    context: ProtocolContext,
    styles: Mapping[str, ParagraphStyle],
) -> Any:
    rows: list[tuple[str, Any]] = []
    if approval is None:
        rows.append(("Затвердження", "протокол не затверджено (чернетка)"))
    else:
        rows += [
            ("Затвердив", approval.approved_by),
            ("Затверджено (UTC)", _iso(approval.approved_at)),
            ("Підстава затвердження", approval.reason),
        ]
        if approval.superseded_by_report_id:
            rows.append(
                (
                    "СТАТУС",
                    f"ЗАМІНЕНО звітом {approval.superseded_by_report_id} "
                    f"({_iso(approval.superseded_at)}); цей протокол не є чинним",
                )
            )
    if context.replaces_report_id:
        version = f", версія {context.replaces_report_version}" if context.replaces_report_version else ""
        rows.append(("Замінює звіт", f"{context.replaces_report_id}{version}"))
    return _key_value_table(rows, styles)


def _conditions_table(metadata: Mapping[str, Any], styles: Mapping[str, ParagraphStyle]) -> Any:
    rows: list[tuple[str, Any]] = []
    events = metadata.get("events")
    for event in events if isinstance(events, list) else []:
        if not isinstance(event, Mapping):
            continue
        label = _EVENT_LABELS.get(str(event.get("next_state")))
        if label is None or event.get("next_state") == event.get("previous_state"):
            continue
        reason = _text(event.get("reason"))
        rows.append((f"{_text(event.get('occurred_at'))}", f"{label}{' — ' + reason if reason else ''}"))
    stages = metadata.get("stages")
    for stage in stages if isinstance(stages, list) else []:
        if isinstance(stage, Mapping):
            rows.append(
                (
                    f"Етап {_text(stage.get('name'))}",
                    f"{_text(stage.get('entered_at'))} - {_text(stage.get('exited_at'))}",
                )
            )
    if not rows:
        return Paragraph("Події випробування не зафіксовані.", styles["body"])
    return _key_value_table(rows, styles)


def _instruments_table(configuration: Mapping[str, Any], styles: Mapping[str, ParagraphStyle]) -> Any:
    payload = configuration.get("payload") if isinstance(configuration.get("payload"), Mapping) else configuration
    evidence = payload.get("instrument_evidence") if isinstance(payload, Mapping) else None
    items = evidence.get("items") if isinstance(evidence, Mapping) else None
    if not isinstance(items, list) or not items:
        return Paragraph(
            "Дані про засоби вимірювань і їх калібрування не зафіксовані в знімку конфігурації.",
            styles["body"],
        )
    headers = ("Канал", "Засіб вимірювань", "Калібрування", "Сертифікат", "Чинне до")
    data: list[list[Any]] = [[Paragraph(value, styles["table_header"]) for value in headers]]
    for item in items:
        if not isinstance(item, Mapping):
            continue
        instrument = item.get("instrument") if isinstance(item.get("instrument"), Mapping) else {}
        calibration = item.get("calibration") if isinstance(item.get("calibration"), Mapping) else {}
        name = _text(instrument.get("display_name")) or _text(item.get("message"))
        serial = _text(instrument.get("serial_number"))
        data.append(
            [
                _p(f"{_text(item.get('equipment_id'))} / {_text(item.get('channel_id'))}", styles),
                _p(f"{name}{' (с/н ' + serial + ')' if serial else ''}", styles),
                _p(_text(calibration.get("state")) or "немає", styles),
                _p(_text(calibration.get("certificate_reference")), styles),
                _p(_text(calibration.get("valid_to")), styles),
            ]
        )
    return _styled_table(data, (34, 52, 26, 34, 32), repeat_rows=1)


def _verdict_table(
    rows: list[ChannelStatistics],
    metadata: Mapping[str, Any],
    styles: Mapping[str, ParagraphStyle],
) -> Any:
    del metadata
    data: list[list[Any]] = [
        [Paragraph(value, styles["table_header"]) for value in ("Канал", "Допуск", "Поза межами", "Висновок")]
    ]
    for row in (item for item in rows if item.stage_id is None):
        # the tolerances that were actually applied to this channel's samples (same rules as the statistics)
        applied = row.applied_limits
        bounds = "; ".join(
            f"v{limit.version}: {_decimal(limit.lower) or '−∞'} … {_decimal(limit.upper) or '+∞'}"
            for limit in applied
        )
        if row.limited_count == 0:
            verdict = "не оцінювалось (допуски не задані)"
        elif row.out_of_range_count == 0:
            verdict = "відповідає"
        else:
            verdict = "не відповідає"
        data.append(
            [
                _p(f"{row.equipment_id} / {row.channel_id} · {row.metric} [{row.unit}]", styles),
                _p(bounds or "—", styles),
                _p(str(row.out_of_range_count), styles),
                _p(verdict, styles),
            ]
        )
    if len(data) == 1:
        return Paragraph("Вимірювань для оцінювання немає.", styles["body"])
    return _styled_table(data, (62, 56, 22, 38), repeat_rows=1)


def _session_statistics(
    rows: list[dict[str, str]],
    source: Mapping[str, Any],
) -> list[ChannelStatistics]:
    metadata = source.get("metadata")
    metadata = metadata if isinstance(metadata, Mapping) else {}
    events = metadata.get("events")
    limits = metadata.get("limits")
    return compute_session_statistics(
        (sample_from_mapping(row) for row in rows),
        pauses=pause_intervals(
            event for event in (events if isinstance(events, list) else []) if isinstance(event, Mapping)
        ),
        limits=limits_from_payloads(
            limit for limit in (limits if isinstance(limits, list) else []) if isinstance(limit, Mapping)
        ),
    )


def _stage_names(source: Mapping[str, Any]) -> dict[str, str]:
    metadata = source.get("metadata")
    stages = metadata.get("stages") if isinstance(metadata, Mapping) else None
    names: dict[str, str] = {}
    for stage in stages if isinstance(stages, list) else []:
        if isinstance(stage, Mapping) and stage.get("id"):
            names[str(stage["id"])] = str(stage.get("name") or stage["id"])
    return names


def _time_in_range(row: ChannelStatistics) -> str:
    if row.limited_count == 0:
        return "допуски не задані"
    share = "" if row.time_in_range_ratio is None else f"{row.time_in_range_ratio * 100:.1f} %"
    if row.out_of_range_count:
        return f"{share} ({row.out_of_range_count} поза межами)".strip()
    return share or "у межах"


def _rounded(value: Decimal | None) -> Decimal | None:
    return None if value is None else value.quantize(Decimal("0.001"))


def _iso(value: datetime | None) -> str:
    return "" if value is None else value.isoformat().replace("+00:00", "Z")


def _alerts_table(
    rows: list[dict[str, str]],
    styles: Mapping[str, ParagraphStyle],
) -> Any:
    headers = (
        "Час (UTC)",
        "Важливість",
        "Обладнання / канал",
        "Подія / стан",
        "Виконавець",
        "Причина",
    )
    if not rows:
        return Paragraph("Тривог не зафіксовано.", styles["body"])
    data: list[list[Any]] = [[Paragraph(value, styles["table_header"]) for value in headers]]
    for row in rows:
        data.append(
            [
                _p(row.get("occurred_at", ""), styles),
                _p(row.get("severity", ""), styles),
                _p(
                    f"{row.get('equipment_id', '')} / {row.get('channel_id', '')}",
                    styles,
                ),
                _p(
                    f"{row.get('event_type', '')}: {row.get('previous_state', '')} -> "
                    f"{row.get('next_state', '')}",
                    styles,
                ),
                _p(
                    f"{row.get('actor_id', '')} ({row.get('actor_source', '')})",
                    styles,
                ),
                _p(row.get("reason", ""), styles),
            ]
        )
    return _styled_table(data, (31, 18, 31, 42, 31, 25), repeat_rows=1)


def _evidence_table(
    descriptors: Mapping[str, ArtifactDescriptor],
    manifest_content: bytes,
    styles: Mapping[str, ParagraphStyle],
) -> Table:
    headers = ("Артефакт", "Тип", "SHA-256", "Байт", "Рядків")
    data: list[list[Any]] = [[Paragraph(value, styles["table_header"]) for value in headers]]
    evidence = list(sorted(descriptors.values(), key=lambda item: item.name))
    evidence.append(
        ArtifactDescriptor.from_bytes(
            name="manifest.json",
            media_type="application/json",
            content=manifest_content,
        )
    )
    for item in evidence:
        data.append(
            [
                _p(item.name, styles),
                _p(item.media_type, styles),
                _p(_wrap_token(item.sha256, 16), styles),
                _p(str(item.size_bytes), styles),
                _p("" if item.row_count is None else str(item.row_count), styles),
            ]
        )
    return _styled_table(data, (29, 45, 67, 20, 17), repeat_rows=1)


def _inventory_table(
    metadata: Mapping[str, Any],
    styles: Mapping[str, ParagraphStyle],
) -> Table:
    keys = (
        "bindings",
        "limits",
        "stages",
        "notes",
        "events",
        "audit",
    )
    rows = [[Paragraph("Розділ", styles["table_header"]), Paragraph("Кількість", styles["table_header"])]]
    for key in keys:
        value = metadata.get(key)
        count = len(value) if isinstance(value, list) else 0
        rows.append([_p(key, styles), _p(str(count), styles)])
    return _styled_table(rows, (70, 25), repeat_rows=1)


def _styled_table(
    data: list[list[Any]],
    widths_mm: tuple[int, ...],
    *,
    repeat_rows: int,
) -> Table:
    table = Table(
        data,
        colWidths=tuple(width * mm for width in widths_mm),
        repeatRows=repeat_rows,
        hAlign="LEFT",
    )
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#4955FF")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("GRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#D7DCE5")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8F9FB")]),
                ("LEFTPADDING", (0, 0), (-1, -1), 3),
                ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    return table


def _register_fonts(
    font_path: str | None,
    bold_font_path: str | None,
) -> tuple[str, str]:
    regular_path = _font_path(
        font_path or os.getenv("NEXOLAB_PDF_FONT_PATH"),
        _DEFAULT_FONT_PATHS,
        "regular",
    )
    bold_path = _font_path(
        bold_font_path or os.getenv("NEXOLAB_PDF_BOLD_FONT_PATH"),
        _DEFAULT_BOLD_FONT_PATHS,
        "bold",
    )
    registered = set(pdfmetrics.getRegisteredFontNames())
    if _FONT_NAME not in registered:
        pdfmetrics.registerFont(TTFont(_FONT_NAME, regular_path))
    if _FONT_BOLD_NAME not in registered:
        pdfmetrics.registerFont(TTFont(_FONT_BOLD_NAME, bold_path))
    return _FONT_NAME, _FONT_BOLD_NAME


def _font_path(
    explicit: str | None,
    candidates: tuple[str, ...],
    variant: str,
) -> str:
    options = ((explicit,) if explicit else ()) + candidates
    for option in options:
        if option and Path(option).is_file():
            return option
    raise ValueError(
        f"DejaVu Sans {variant} font is required for deterministic Unicode PDF rendering"
    )


def _mapping(value: Any, field: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise ValueError(f"{field} must be an object")
    return value


def _p(value: Any, styles: Mapping[str, ParagraphStyle]) -> Paragraph:
    return Paragraph(escape(_text(value)), styles["table_cell"])


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (str, int, float, Decimal)):
        return str(value)
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _decimal(value: Decimal | None) -> str:
    if value is None:
        return ""
    normalized = value.normalize()
    return format(normalized, "f")


def _interval(source: Mapping[str, Any]) -> str:
    return f"{_text(source.get('source_started_at'))} - {_text(source.get('source_ended_at'))}"


def _wrap_token(value: str, width: int) -> str:
    return " ".join(value[index : index + width] for index in range(0, len(value), width))
