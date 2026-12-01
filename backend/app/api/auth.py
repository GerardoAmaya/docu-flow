"""Login con contrasena compartida."""

from __future__ import annotations

import time
from collections import defaultdict, deque

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel

from app.core.auth import auth_enabled, check_password, issue_token

router = APIRouter(prefix="/auth", tags=["auth"])

# Freno contra fuerza bruta, en memoria y por IP. Con un solo proceso de API
# alcanza; con varias replicas cada una llevaria su propia cuenta.
MAX_FAILURES = 10
WINDOW_SECONDS = 15 * 60
_failures: dict[str, deque[float]] = defaultdict(deque)


class LoginRequest(BaseModel):
    password: str


class LoginResponse(BaseModel):
    token: str
    expires_at: int


def _client_key(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.post("/login", response_model=LoginResponse)
def login(body: LoginRequest, request: Request) -> LoginResponse:
    if not auth_enabled():
        token, expires_at = issue_token()
        return LoginResponse(token=token, expires_at=expires_at)

    key = _client_key(request)
    now = time.time()
    attempts = _failures[key]
    while attempts and attempts[0] < now - WINDOW_SECONDS:
        attempts.popleft()
    if len(attempts) >= MAX_FAILURES:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "Too many failed attempts. Try again later."
        )

    if not check_password(body.password):
        attempts.append(now)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid password.")

    attempts.clear()
    token, expires_at = issue_token()
    return LoginResponse(token=token, expires_at=expires_at)
