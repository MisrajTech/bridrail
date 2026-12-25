from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
from typing import Any

from ._client import _from_wire


class WebhookError(Exception):
    """The webhook is not genuine. Answer 401 and ignore its content."""


def verify_webhook(body: bytes | str, signature: str | None, secret: str, *, tolerance: float = 300.0, now: float | None = None) -> dict[str, Any]:
    """The event the gateway forwarded, or ``WebhookError``.

    Pass the body exactly as it arrived and the ``x-bridrail-signature`` header. Handle each
    ``event["id"]`` once: providers deliver again.
    """
    if len(secret) < 16:
        raise ValueError("The webhook secret must have at least 16 characters")
    raw = body.encode() if isinstance(body, str) else bytes(body)
    match = re.fullmatch(r"t=(\d{1,12}),v1=([0-9a-f]{64})", signature or "")
    if not match:
        raise WebhookError("The signature is missing or malformed")
    expected = hmac.new(secret.encode(), match[1].encode() + b"." + raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, match[2]):
        raise WebhookError("The signature does not match")
    if abs((time.time() if now is None else now) - int(match[1])) > tolerance:
        raise WebhookError("The webhook is too old")
    event: dict[str, Any] = _from_wire(json.loads(raw))
    return event
