"""RAG question answering endpoint."""

from __future__ import annotations

import contextvars
import json
import logging
import queue
import threading

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.auth import chat_quota
from app.core import progress, quotas, rate_limit
from app.core.auth import SESSION_VISITOR, require
from app.core.config import settings
from app.core.db import SessionLocal, get_db
from app.core.i18n import tr
from app.core.permissions import Permission, Role
from app.core.scope import scope_for
from app.models import User
from app.schemas import ChatRequest, ChatResponse, CitationOut
from app.services.rag import RAGAnswer, answer_question

log = logging.getLogger("docuflow.chat")

router = APIRouter(tags=["chat"])


def _deny(result: rate_limit.RateLimitResult, message: str) -> None:
    if not result.allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            message,
            headers={"Retry-After": str(result.retry_after_seconds)},
        )


def enforce_chat_quota(request: Request, db: Session, user: User) -> None:
    """Cuenta la pregunta contra los topes diarios y corta si se paso.

    El chat es lo unico que gasta tokens desde la interfaz, y el demo es
    publico: sin tope, un visitante insistente vacia el saldo. Para el demo
    hay dos topes, por visitante y global; el global es el que acota el
    gasto, porque un visitante puede volver a entrar y estrenar sesion.
    """
    zone = rate_limit.local_zone()
    try:
        if user.role == Role.demo.value:
            visitor = request.session.get(SESSION_VISITOR, "anon")
            mine = rate_limit.hit(
                db,
                scope="chat_demo_visitor",
                key=rate_limit.opaque_key(visitor),
                limit=settings.demo_chat_per_visitor_per_day,
                window_seconds=rate_limit.DAY,
                zone=zone,
            )
            _deny(
                mine,
                tr(
                    "Llegaste al límite de preguntas del demo por hoy.",
                    "You've reached the demo's question limit for today.",
                ),
            )
            shared = rate_limit.hit(
                db,
                scope="chat_demo_global",
                key="global",
                limit=settings.demo_chat_global_per_day,
                window_seconds=rate_limit.DAY,
                zone=zone,
            )
            _deny(
                shared,
                tr(
                    "El demo alcanzó su límite de preguntas de hoy. Vuelve mañana.",
                    "The demo reached its question limit for today. Come back tomorrow.",
                ),
            )
        else:
            mine = rate_limit.hit(
                db,
                scope="chat_user",
                key=str(user.id),
                limit=quotas.chat_limit(user),
                window_seconds=rate_limit.DAY,
                zone=zone,
            )
            _deny(
                mine,
                tr(
                    "Llegaste al límite diario de preguntas de tu cuenta.",
                    "You've reached your account's daily question limit.",
                ),
            )
    finally:
        # Commit aunque se corte: un 429 deshace la transaccion y el contador
        # no subiria nunca para quien ya se paso.
        db.commit()


def _to_response(result: RAGAnswer, quota_remaining: int | None) -> ChatResponse:
    return ChatResponse(
        question=result.question,
        answer=result.answer,
        sufficient_context=result.sufficient_context,
        retrieved_chunks=result.retrieved,
        discarded_citations=result.discarded_citations,
        is_aggregate_question=result.is_aggregate_question,
        covers_full_corpus=result.covers_full_corpus,
        citations=[
            CitationOut(
                quote=c.quote,
                document_id=c.document_id,
                filename=c.filename,
                page_number=c.page_number,
                bbox=c.bbox,
            )
            for c in result.citations
        ],
        quota_remaining=quota_remaining,
    )


@router.post("/chat", response_model=ChatResponse)
def chat(
    body: ChatRequest,
    request: Request,
    user: User = Depends(require(Permission.chat)),
    db: Session = Depends(get_db),
) -> ChatResponse:
    """Responde una pregunta sobre los documentos indexados.

    `discarded_citations` se expone a proposito: es la cantidad de referencias
    que el modelo produjo y no se pudieron verificar contra el texto original.
    Un numero alto significa que el modelo esta inventando y que hay que
    revisar el prompt o el recuperador.
    """
    enforce_chat_quota(request, db, user)
    result = answer_question(
        db,
        body.question,
        top_k=body.top_k,
        document_id=body.document_id,
        user_id=user.id,
        scope=scope_for(user),
    )
    return _to_response(result, chat_quota(request, db, user)["remaining"])


@router.post("/chat/stream")
def chat_stream(
    body: ChatRequest,
    request: Request,
    user: User = Depends(require(Permission.chat)),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """La misma respuesta que /chat, avisando cada etapa mientras ocurre.

    Una linea JSON por evento: `{"type": "stage", "stage": ...}` mientras
    trabaja y `{"type": "result", "data": ...}` al final. La espera mas larga
    (el turno con la API de embeddings) se anuncia con sus segundos, asi la
    interfaz muestra un progreso real en vez de un spinner mudo.

    El tope se cobra antes de empezar a transmitir: un 429 tiene que llegar
    como 429, no a mitad de un stream que ya respondio 200.
    """
    enforce_chat_quota(request, db, user)
    remaining = chat_quota(request, db, user)["remaining"]
    user_id = user.id
    scope = scope_for(user)
    events: queue.Queue[dict | None] = queue.Queue()

    def work() -> None:
        # Sesion propia: la de la dependencia se cierra cuando la ruta
        # devuelve el StreamingResponse, antes de que este hilo termine.
        progress.listen(
            lambda stage, data: events.put({"type": "stage", "stage": stage, **data})
        )
        with SessionLocal() as own_db:
            try:
                result = answer_question(
                    own_db,
                    body.question,
                    top_k=body.top_k,
                    document_id=body.document_id,
                    user_id=user_id,
                    scope=scope,
                )
                data = _to_response(result, remaining).model_dump(mode="json")
                events.put({"type": "result", "data": data})
            except Exception:
                log.exception("fallo el chat por streaming")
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

    # copy_context para que el hilo nazca con su propio contexto, donde el
    # oyente que instala no toca el de la peticion.
    threading.Thread(target=contextvars.copy_context().run, args=(work,), daemon=True).start()

    def stream():
        yield json.dumps({"type": "stage", "stage": "started"}) + "\n"
        while (event := events.get()) is not None:
            yield json.dumps(event, ensure_ascii=False) + "\n"

    return StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        # Sin buffer en los proxies: cada etapa tiene que llegar al navegador
        # cuando ocurre, no todas juntas al final.
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
