# Las fixtures se importan y pytest las inyecta por nombre; ruff lo ve como
# redefinicion.
# ruff: noqa: F811
"""El analista: consultas fijas, siempre dentro del alcance de quien pregunta."""

from __future__ import annotations

import json
from datetime import date

import pytest
from anthropic._models import construct_type
from anthropic.types import Message
from sqlalchemy import select

from app.api import analyst as analyst_api
from app.core.config import settings
from app.core.scope import Scope, scope_for
from app.models import Invoice, User
from app.services import analyst
from app.services.llm import LLMClient
from tests.test_access import ADMIN, client, db_session, google_login  # noqa: F401
from tests.test_workspaces import REVIEWER, login_as, people  # noqa: F401


@pytest.fixture
def dated(db_session, people):
    """Fechas y montos distintos para la vitrina, el amigo y la otra cuenta."""
    values = {
        "vitrina.pdf": (date(2026, 1, 15), 900),
        "amigo.pdf": (date(2026, 3, 10), 250),
        "otra.pdf": (date(2026, 2, 5), 5000),
    }
    with db_session() as db:
        for invoice in db.scalars(select(Invoice)):
            name = invoice.vendor_name.removeprefix("Proveedor ")
            invoice.issue_date, invoice.total = values[name]
            invoice.tax_amount = values[name][1] * 0.13
        db.commit()
    return people


def scope_of(db_session, email: str) -> Scope:
    with db_session() as db:
        return scope_for(db.scalar(select(User).where(User.email == email)))


def test_cada_herramienta_respeta_el_alcance(db_session, dated):
    with db_session() as db:
        mine = analyst.Queries(db, scope_of(db_session, REVIEWER))
        assert mine.run("resumen", {})["total_sum"] == 250
        assert [m["month"] for m in mine.run("totales_por_mes", {})["months"]] == ["2026-03"]
        vendors = mine.run("totales_por_proveedor", {})["vendors"]
        assert [v["vendor_name"] for v in vendors] == ["Proveedor amigo.pdf"]
        assert len(mine.run("buscar_facturas", {})["invoices"]) == 1
        assert sum(mine.run("estado_revision", {})["documents_by_status"].values()) == 1

        demo = analyst.Queries(db, Scope(showcase_only=True))
        assert demo.run("resumen", {})["total_sum"] == 900

        everything = analyst.Queries(db, Scope(everything=True))
        months = everything.run("totales_por_mes", {})["months"]
        assert max(months, key=lambda m: m["total_sum"])["month"] == "2026-02"


def test_filtros_de_fecha_proveedor_y_orden(db_session, dated):
    with db_session() as db:
        q = analyst.Queries(db, Scope(everything=True))
        assert q.run("resumen", {"desde": "2026-02-01", "hasta": "2026-03-31"})["count"] == 2
        # Difuso: un error de OCR igual encuentra al proveedor.
        assert q.run("resumen", {"proveedor": "vitrina"})["total_sum"] == 900
        top = q.run("buscar_facturas", {"orden": "total_desc", "limite": 1})["invoices"]
        assert top[0]["filename"] == "otra.pdf"
        assert q.run("buscar_facturas", {"monto_min": 1000})["invoices"][0]["total"] == 5000
        with pytest.raises(analyst.ToolInputError):
            q.run("resumen", {"desde": "ayer"})
        with pytest.raises(analyst.ToolInputError):
            q.run("borrar_todo", {})


def fake_message(content: list[dict], stop: str) -> Message:
    return construct_type(
        type_=Message,
        value={
            "id": "m",
            "type": "message",
            "role": "assistant",
            "model": "fake",
            "stop_reason": stop,
            "stop_sequence": None,
            "usage": {"input_tokens": 10, "output_tokens": 5},
            "content": content,
        },
    )


def test_ciclo_con_herramientas(db_session, dated, monkeypatch):
    monkeypatch.setattr(settings, "mock_llm", False)
    calls: list[dict] = []
    script = [
        fake_message(
            [
                {"type": "thinking", "thinking": "", "signature": "firma"},
                {
                    "type": "tool_use",
                    "id": "t1",
                    "name": "totales_por_mes",
                    "input": {},
                },
                {
                    "type": "tool_use",
                    "id": "t2",
                    "name": "buscar_facturas",
                    "input": {"desde": "no-es-fecha"},
                },
            ],
            "tool_use",
        ),
        fake_message(
            [{"type": "text", "text": "El mes más alto fue **marzo de 2026**."}], "end_turn"
        ),
    ]

    def create(self, **params):
        calls.append(json.loads(json.dumps(params["messages"], default=str)))
        return script[len(calls) - 1]

    monkeypatch.setattr(LLMClient, "create_message", create)
    with db_session() as db:
        result = analyst.answer(db, "¿mes más alto?", scope=scope_of(db_session, REVIEWER))

    assert result.answer.startswith("El mes más alto")
    assert [s["name"] for s in result.steps] == ["totales_por_mes", "buscar_facturas"]
    assert result.chart["kind"] == "monthly"
    assert [m["month"] for m in result.chart["data"]] == ["2026-03"]  # solo lo suyo

    second = calls[1]
    # El razonamiento vuelve con su firma y los dos resultados van juntos.
    assert second[-2]["content"][0] == {
        "type": "thinking",
        "thinking": "",
        "signature": "firma",
    }
    results = second[-1]["content"]
    assert [r["tool_use_id"] for r in results] == ["t1", "t2"]
    assert results[1]["is_error"] is True
    assert "Fecha invalida" in results[1]["content"]


def test_endpoint_transmite_y_cobra_el_cupo(client, dated, monkeypatch, db_session):
    with db_session() as db:
        db.get(User, scope_of(db_session, REVIEWER).owner_id).chat_per_day = 1
        db.commit()
    # El hilo que responde abre su propia sesion: que sea la de la base de prueba.
    monkeypatch.setattr(analyst_api, "SessionLocal", db_session)
    friend = login_as(monkeypatch, REVIEWER)
    response = friend.post("/analyst/ask", json={"question": "¿mes más alto?"})
    assert response.status_code == 200
    events = [json.loads(line) for line in response.text.splitlines() if line]
    result = events[-1]
    assert result["type"] == "result"
    assert "2026-03" in result["data"]["answer"]  # modo mock, con sus datos
    assert result["data"]["quota_remaining"] == 0
    assert friend.post("/analyst/ask", json={"question": "otra"}).status_code == 429
