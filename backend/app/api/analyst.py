"""Analista del panel: preguntas sobre las cifras, con etapas en vivo.

Comparte el cupo diario con el chat de facturas: para quien paga la cuenta
son las mismas preguntas al modelo, y el demo publico no debe tener dos
bolsas de tokens en vez de una.
"""

from __future__ import annotations

import contextvars
import json
import logging
import queue
import threading

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.auth import chat_quota
from app.api.chat import enforce_chat_quota
from app.core import progress
from app.core.auth import require
from app.core.db import SessionLocal, get_db
from app.core.i18n import tr
from app.core.permissions import Permission
from app.core.scope import scope_for
from app.models import User
from app.services import analyst

log = logging.getLogger("docuflow.analyst")

router = APIRouter(prefix="/analyst", tags=["analyst"])


class Turn(BaseModel):
    question: str = Field(max_length=2000)
    answer: str = Field(max_length=4000)


class AskRequest(BaseModel):
    question: str = Field(min_length=2, max_length=1000)
    # Las vueltas anteriores, para preguntas como "¿y el segundo?".
    history: list[Turn] = Field(default_factory=list, max_length=4)


@router.post("/ask")
def ask(
    body: AskRequest,
    request: Request,
    user: User = Depends(require(Permission.chat)),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """Una linea JSON por evento: etapas, cada consulta que corre y el resultado.

    El cupo se cobra antes de transmitir: un 429 tiene que llegar como 429.
    """
    enforce_chat_quota(request, db, user)
    remaining = chat_quota(request, db, user)["remaining"]
    scope = scope_for(user)
    user_id = user.id
    history = [t.model_dump() for t in body.history]
    events: queue.Queue[dict | None] = queue.Queue()

    def work() -> None:
        progress.listen(
            lambda stage, data: events.put({"type": "stage", "stage": stage, **data})
        )
        with SessionLocal() as own_db:
            try:
                result = analyst.answer(
                    own_db, body.question, scope=scope, user_id=user_id, history=history
                )
                events.put(
                    {
                        "type": "result",
                        "data": {
                            "question": result.question,
                            "answer": result.answer,
                            "steps": result.steps,
                            "documents": result.documents,
                            "chart": result.chart,
                            "quota_remaining": remaining,
                        },
                    }
                )
            except Exception:
                log.exception("fallo el analista")
                events.put(
                    {
                        "type": "error",
                        "message": tr(
                            "No se pudo responder la pregunta.",
                            "The question couldn't be answered.",
                        ),
                    }
                )
            finally:
                events.put(None)

    threading.Thread(target=contextvars.copy_context().run, args=(work,), daemon=True).start()

    def stream():
        yield json.dumps({"type": "stage", "stage": "started"}) + "\n"
        while (event := events.get()) is not None:
            yield json.dumps(event, ensure_ascii=False, default=str) + "\n"

    return StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
