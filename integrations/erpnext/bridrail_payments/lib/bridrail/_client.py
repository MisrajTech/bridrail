from __future__ import annotations

import asyncio
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Mapping

from ._operations import OPAQUE, VERSION, AsyncOperations, Operations


class PaymentError(Exception):
    """What went wrong, and what to do now.

    ``outcome`` matters most: ``"unknown"`` means the money may have moved. Do not pay again; look first.
    """

    def __init__(self, status: int | None, error: Mapping[str, Any]) -> None:
        super().__init__(error.get("message", "Unknown error"))
        self.status = status
        self.code: str = error.get("code", "unknown_error")
        self.outcome: str = error.get("outcome", "not_processed" if status is not None and status < 500 else "unknown")
        self.retryable: bool = error.get("retryable", False)
        self.next_step: str | None = error.get("nextStep")
        self.approval_request: str | None = error.get("approvalRequest")
        self.details: dict[str, Any] = dict(error)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    # Following one would send the key to another address.
    def redirect_request(self, *_: Any, **__: Any) -> None:
        return None


class Client(Operations):
    """Talks to a gateway. Safe to share between threads.

    The address and key come from ``BRIDRAIL_URL`` and ``BRIDRAIL_KEY`` unless you pass them.
    Nothing is retried. Sending the same request again is safe: the gateway returns the first result.
    """

    def __init__(self, url: str | None = None, key: str | None = None, *, timeout: float = 60.0) -> None:
        self._url = (url or os.environ.get("BRIDRAIL_URL", "http://127.0.0.1:8080")).rstrip("/")
        self._key = key or os.environ.get("BRIDRAIL_KEY", "")
        if not self._key:
            raise ValueError("Pass a key, or set BRIDRAIL_KEY")
        self._timeout = timeout
        self._opener = urllib.request.build_opener(_NoRedirect)

    def __repr__(self) -> str:
        return f"Client(url={self._url!r})"

    def _call(self, method: str, path: str, input: Mapping[str, Any]) -> Any:
        fields = _to_wire(input)
        path = re.sub(r"\{(\w+)\}", lambda name: urllib.parse.quote(str(_take(fields, name[1])), safe=""), path)
        headers = {"authorization": f"Bearer {self._key}", "accept": "application/json", "user-agent": f"bridrail-python/{VERSION}"}
        body = None
        if method == "GET":
            if fields:
                path += "?" + urllib.parse.urlencode({name: str(value).lower() if isinstance(value, bool) else value for name, value in fields.items()})
        else:
            body = json.dumps(fields, ensure_ascii=False).encode()
            headers["content-type"] = "application/json"
        request = urllib.request.Request(self._url + path, data=body, headers=headers, method=method)
        try:
            with self._opener.open(request, timeout=self._timeout) as answer:
                return _from_wire(_read(answer.status, answer.read()))
        except urllib.error.HTTPError as error:
            answer = _read(error.code, error.read())
            raise PaymentError(error.code, answer.get("error") or {"message": f"The gateway answered {error.code}"}) from None
        except OSError as error:
            raise PaymentError(None, {
                "code": "gateway_unreachable", "message": f"No answer from the gateway: {error}",
                "outcome": "not_processed" if method == "GET" else "unknown",
                "nextStep": "Send the same request again. If the first one arrived, the gateway returns its result.",
            }) from error


class AsyncClient(AsyncOperations):
    """The same for ``asyncio``. Calls run in a worker thread, so nothing else has to be installed."""

    def __init__(self, url: str | None = None, key: str | None = None, *, timeout: float = 60.0) -> None:
        self._client = Client(url, key, timeout=timeout)

    async def _call(self, method: str, path: str, input: Mapping[str, Any]) -> Any:
        return await asyncio.to_thread(self._client._call, method, path, input)


def _take(fields: dict[str, Any], name: str) -> Any:
    try:
        return fields.pop(name)
    except KeyError:
        raise TypeError(f"{_snake(name)} is required") from None


def _read(status: int, body: bytes) -> dict[str, Any]:
    try:
        answer = json.loads(body)
    except ValueError:
        answer = None
    if not isinstance(answer, dict):
        raise PaymentError(status, {"code": "invalid_answer", "message": f"The gateway answered {status} without JSON", "outcome": "unknown"})
    return answer


def _camel(name: str) -> str:
    return re.sub(r"_(\w)", lambda match: match[1].upper(), name)


def _snake(name: str) -> str:
    return re.sub(r"[A-Z]", lambda match: "_" + match[0].lower(), name)


def _to_wire(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {_camel(name): item if _camel(name) in OPAQUE else _to_wire(item) for name, item in value.items() if item is not None}
    return [_to_wire(item) for item in value] if isinstance(value, (list, tuple)) else value


def _from_wire(value: Any) -> Any:
    if isinstance(value, dict):
        return {_snake(name): item if name in OPAQUE else _from_wire(item) for name, item in value.items()}
    return [_from_wire(item) for item in value] if isinstance(value, list) else value
