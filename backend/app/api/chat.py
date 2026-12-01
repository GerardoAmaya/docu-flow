"""RAG question answering endpoint."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.auth import chat_quota
from app.core import rate_limit
from app.core.auth import SESSION_VISITOR, require
from app.core.config import settings
from app.core.db import get_db
from app.core.permissions import Permission, Role
from app.models import User
from app.schemas import ChatRequest, ChatResponse, CitationOut
from app.services.rag import answer_question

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
            _deny(mine, "Llegaste al límite de preguntas del demo por hoy.")
            shared = rate_limit.hit(
                db,
                scope="chat_demo_global",
                key="global",
                limit=settings.demo_chat_global_per_day,
                window_seconds=rate_limit.DAY,
                zone=zone,
            )
            _deny(shared, "El demo alcanzó su límite de preguntas de hoy. Vuelve mañana.")
        else:
            mine = rate_limit.hit(
                db,
                scope="chat_user",
                key=str(user.id),
                limit=settings.user_chat_per_day,
                window_seconds=rate_limit.DAY,
                zone=zone,
            )
            _deny(mine, "Llegaste al límite diario de preguntas de tu cuenta.")
    finally:
        # Commit aunque se corte: un 429 deshace la transaccion y el contador
        # no subiria nunca para quien ya se paso.
        db.commit()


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
    )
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
        quota_remaining=chat_quota(request, db, user)["remaining"],
    )
