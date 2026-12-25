"""For FastAPI: ``event: WebhookEvent = Depends(webhook_event)`` is a genuine event, or the caller got a 401."""

from __future__ import annotations

import os
from typing import Any, Awaitable, Callable

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from ._client import PaymentError
from .webhooks import WebhookError, verify_webhook


def webhook(secret: str | None = None) -> Callable[[Request], Awaitable[dict[str, Any]]]:
    """A dependency that verifies the forwarded event. The secret defaults to ``WEBHOOK_FORWARD_SECRET``."""

    async def verified(request: Request) -> dict[str, Any]:
        try:
            return verify_webhook(await request.body(), request.headers.get("x-bridrail-signature"), secret or os.environ.get("WEBHOOK_FORWARD_SECRET", ""))
        except WebhookError as error:
            raise HTTPException(401, str(error)) from None

    return verified


def install_error_handler(app: FastAPI) -> None:
    """Answers a ``PaymentError`` with its status and code. Its text can name your configuration, so it stays in your logs."""

    async def handler(_: Request, error: PaymentError) -> JSONResponse:
        return JSONResponse({"error": {"code": error.code, "outcome": error.outcome, "retryable": error.retryable}}, status_code=402 if error.code == "declined" else 502)

    app.add_exception_handler(PaymentError, handler)  # type: ignore[arg-type]
