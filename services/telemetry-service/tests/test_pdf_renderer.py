from __future__ import annotations

import hashlib
import io
import json

from pypdf import PdfReader

from app.reports.pdf_renderer import (
    PDF_MEDIA_TYPE,
    PDF_RENDERER_VERSION,
    render_pdf_protocol,
)
from tests.test_report_renderer import report_artifacts


def _canonical(value: object) -> bytes:
    return (
        json.dumps(
            value,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        + b"\n"
    )


def _with_session_title(artifacts: dict[str, bytes], title: str) -> dict[str, bytes]:
    updated = dict(artifacts)
    source = json.loads(updated["source-snapshot.json"])
    source["metadata"]["session"]["title"] = title
    source_content = _canonical(source)
    manifest = json.loads(updated["manifest.json"])
    source_digest = hashlib.sha256(source_content).hexdigest()
    manifest["report"]["source_sha256"] = source_digest
    for descriptor in manifest["artifacts"]:
        if descriptor["name"] == "source-snapshot.json":
            descriptor["sha256"] = source_digest
            descriptor["size_bytes"] = len(source_content)
    updated["source-snapshot.json"] = source_content
    updated["manifest.json"] = _canonical(manifest)
    return updated


def test_pdf_protocol_is_byte_stable_and_contains_verification_data() -> None:
    artifacts = report_artifacts()

    first = render_pdf_protocol(artifacts)
    second = render_pdf_protocol(dict(reversed(list(artifacts.items()))))

    assert first.content == second.content
    assert first.descriptor.media_type == PDF_MEDIA_TYPE
    assert first.descriptor.sha256 == hashlib.sha256(first.content).hexdigest()
    assert first.renderer_version == PDF_RENDERER_VERSION
    reader = PdfReader(io.BytesIO(first.content))
    text = "\n".join(page.extract_text() or "" for page in reader.pages)
    assert "NEXOLAB" in text
    assert "Протокол випробування" in text
    assert "report-1" in text
    assert "verified-jwt" in text
    assert "nexolab.report-verification.v1" in text
    assert f"Сторінка 1 з {len(reader.pages)}" in text
    assert "протокол не затверджено" in text


def test_pdf_protocol_preserves_unicode_metadata() -> None:
    artifacts = _with_session_title(
        report_artifacts(),
        "Протокол холодильної вітрини",
    )

    rendered = render_pdf_protocol(artifacts)
    reader = PdfReader(io.BytesIO(rendered.content))
    text = "\n".join(page.extract_text() or "" for page in reader.pages)

    assert "Протокол холодильної вітрини" in text


def test_pdf_protocol_states_its_approval_and_the_report_it_replaces() -> None:
    from datetime import UTC, datetime

    from app.reports.pdf_renderer import ProtocolApproval, ProtocolContext

    rendered = render_pdf_protocol(
        report_artifacts(),
        context=ProtocolContext(
            approval=ProtocolApproval(
                approved_by="manager-1",
                approved_at=datetime(2026, 11, 30, 12, 0, tzinfo=UTC),
                reason="Незалежна перевірка",
            ),
            laboratory_name="Лабораторія холодильного обладнання",
            replaces_report_id="report-0",
            replaces_report_version=1,
        ),
    )
    reader = PdfReader(io.BytesIO(rendered.content))
    text = "\n".join(page.extract_text() or "" for page in reader.pages)
    assert "Лабораторія холодильного обладнання" in text
    assert "manager-1" in text
    assert "Незалежна перевірка" in text
    assert "report-0, версія 1" in text
    assert "Невизначеність вимірювань" in text
    assert "Допуски та висновок" in text


def test_pdf_protocol_prints_markup_in_metadata_literally() -> None:
    from app.reports.pdf_renderer import ProtocolContext

    artifacts = report_artifacts()
    source = json.loads(artifacts["source-snapshot.json"])
    source["metadata"]["session"]["session_number"] = 'Test <font size="12">1'
    source_content = _canonical(source)
    manifest = json.loads(artifacts["manifest.json"])
    digest = hashlib.sha256(source_content).hexdigest()
    manifest["report"]["source_sha256"] = digest
    for descriptor in manifest["artifacts"]:
        if descriptor["name"] == "source-snapshot.json":
            descriptor["sha256"] = digest
            descriptor["size_bytes"] = len(source_content)
    updated = {**artifacts, "source-snapshot.json": source_content, "manifest.json": _canonical(manifest)}

    rendered = render_pdf_protocol(updated, context=ProtocolContext(laboratory_name="Lab <b>A</b>"))
    text = "\n".join(page.extract_text() or "" for page in PdfReader(io.BytesIO(rendered.content)).pages)
    assert "Lab <b>A</b>" in text
    assert 'Test <font size="12">1' in text


def test_a_protocol_of_a_superseded_report_says_it_is_not_current() -> None:
    from datetime import UTC, datetime

    from app.reports.pdf_renderer import ProtocolApproval, ProtocolContext

    rendered = render_pdf_protocol(
        report_artifacts(),
        context=ProtocolContext(
            approval=ProtocolApproval(
                approved_by="manager-1",
                approved_at=datetime(2026, 11, 30, 12, 0, tzinfo=UTC),
                reason="Перевірено",
                superseded_by_report_id="report-2",
                superseded_at=datetime(2026, 11, 30, 13, 0, tzinfo=UTC),
            )
        ),
    )
    text = "\n".join(page.extract_text() or "" for page in PdfReader(io.BytesIO(rendered.content)).pages)
    assert "ЗАМІНЕНО звітом report-2" in text
    assert "не є чинним" in text
