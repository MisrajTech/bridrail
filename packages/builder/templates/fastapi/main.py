from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import quote, urlsplit

from bridrail import PaymentError
from bridrail.fastapi import webhook
from fastapi import Body, Depends, FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
# @if pages
from fastapi.staticfiles import StaticFiles
# @end

from . import checkout, jobs, orders, staff


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Ships paid orders and settles open ones, every minute. With several servers, use a scheduler instead."""

    async def every_minute() -> None:
        while True:
            await asyncio.sleep(60)
            await run_in_threadpool(jobs.run)

    task = asyncio.create_task(every_minute())
    yield
    task.cancel()


app = FastAPI(lifespan=lifespan)
NO_STORE = {"cache-control": "no-store"}


def order_of(order: str) -> orders.Order:
    """If your order numbers can be guessed, check here that the order belongs to the customer who asks."""
    found = orders.find(order)
    if found is None:
        raise HTTPException(404, "not_found")
    return found


def own_page(request: Request) -> None:
    """A page of someone else's cannot send JSON here, and a browser says where a request comes from."""
    origin = request.headers.get("origin")
    own = "{0.scheme}://{0.netloc}".format(urlsplit(checkout.base))
    if not request.headers.get("content-type", "").startswith("application/json") or (origin and origin != own):
        raise HTTPException(403, "forbidden")


@app.exception_handler(HTTPException)
async def refused(_: Request, error: HTTPException) -> JSONResponse:
    return JSONResponse({"error": error.detail}, error.status_code, headers=NO_STORE)


@app.get("/api/checkout/session")
def session(order: Annotated[orders.Order, Depends(order_of)]) -> JSONResponse:
    return JSONResponse(checkout.session(order), headers=NO_STORE)


@app.get("/api/checkout/status")
def status(order: Annotated[orders.Order, Depends(order_of)]) -> JSONResponse:
    found = checkout.look(order)
    declined = {"declined": found.declined} if found.status == "failed" and found.declined else {}
    return JSONResponse({"status": found.status, **declined}, headers=NO_STORE)


@app.post("/api/checkout/pay", dependencies=[Depends(own_page)])
def pay(body: Annotated[dict[str, Any], Body()]) -> JSONResponse:
    code, answer = checkout.pay(
        order_of(str(body.get("order", ""))), body.get("method"), body.get("locale"), body.get("amount")
    )
    return JSONResponse(answer, code, headers=NO_STORE)


@app.api_route("/api/checkout/return", methods=["GET", "POST"])
def come_back(order: Annotated[orders.Order, Depends(order_of)]) -> RedirectResponse:
    """Coming back proves nothing, so the provider is asked."""
    orders.mark_back(order.id)
    checkout.look(order)
    return RedirectResponse(f"{checkout.base}/orders/{quote(order.id)}", 303, headers=NO_STORE)


@app.post("/api/checkout/webhook", status_code=204)
async def receive(event: Annotated[dict[str, Any], Depends(webhook())]) -> None:
    """From the gateway. The signature is checked on the raw body before anything here runs, and an error makes the provider deliver again."""
    await run_in_threadpool(checkout.receive, event)


def only_staff(request: Request) -> None:
    if not staff.is_staff(request):
        raise HTTPException(403, "forbidden")


@app.get("/api/staff/orders", dependencies=[Depends(only_staff)])
def staff_orders(filter: str = "all", period: str | None = None) -> JSONResponse:
    if filter not in staff.FILTERS:
        raise HTTPException(400, "unknown_filter")
    return JSONResponse({"orders": staff.rows(filter, period)}, headers=NO_STORE)


@app.post("/api/staff/orders/{order_id}/refunds", dependencies=[Depends(only_staff), Depends(own_page)])
def staff_refund(
    order_id: str, number: Annotated[int, Body(ge=1)], amount: Annotated[int | None, Body(ge=1)] = None
) -> JSONResponse:
    try:
        return JSONResponse({"refund": checkout.refund(order_id, number, amount)}, headers=NO_STORE)
    except ValueError as error:
        raise HTTPException(409, str(error)) from None
    except PaymentError as error:
        raise HTTPException(502, error.code) from None


# @if pages


# The website: every order and every staff page is the same HTML file, whose script reads the address.
website = Path(os.environ.get("PUBLIC_DIR", "__PUBLIC_DIR__"))


@app.get("/orders/{_}")
@app.get("/staff/{_}")
def page(_: str) -> FileResponse:
    return FileResponse(website / "index.html")


app.mount("/", StaticFiles(directory=website, check_dir=False))
# @end

logging.basicConfig(level=logging.INFO)
