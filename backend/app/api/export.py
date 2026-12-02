"""Descarga de las facturas en Excel (ver app/services/export.py)."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.core.auth import CurrentUser
from app.core.db import get_db
from app.core.i18n import tr
from app.core.permissions import Role
from app.core.scope import scope_for
from app.services.export import build_workbook, load_rows

router = APIRouter(tags=["export"])

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("/invoices/export.xlsx")
def export_xlsx(user: CurrentUser, db: Session = Depends(get_db)) -> Response:
    """Lo mismo que esta persona ve en la app, ni una factura mas."""
    is_admin = user.role == Role.admin.value
    rows = load_rows(db, scope_for(user), with_owner=is_admin)
    if user.role == Role.demo.value:
        label = tr("Facturas de muestra", "Sample invoices")
    elif is_admin:
        label = tr("Todas las facturas", "All invoices")
    else:
        name = user.display_name or user.email.split("@")[0]
        label = tr(f"Facturas de {name}", f"{name}'s invoices")
    content = build_workbook(rows, owner_label=label, with_owner=is_admin)
    today = datetime.now(UTC).date().isoformat()
    filename = tr(f"docuflow-facturas-{today}.xlsx", f"docuflow-invoices-{today}.xlsx")
    return Response(
        content,
        media_type=XLSX,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )
