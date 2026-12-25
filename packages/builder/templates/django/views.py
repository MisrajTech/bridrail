from __future__ import annotations

import json
from typing import Any
from urllib.parse import quote, urlsplit

from bridrail import PaymentError, WebhookError, verify_webhook
from django.conf import settings
# @if pages
from django.http import FileResponse, HttpRequest, HttpResponse, JsonResponse
# @else
from django.http import HttpRequest, HttpResponse, JsonResponse
# @end
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from . import checkout, orders, staff
from .models import Order


def refused(status: int, error: str) -> JsonResponse:
    return JsonResponse({"error": error}, status=status)


def order_of(request: HttpRequest, order_id: Any) -> Order | None:
    """If your order numbers can be guessed, check here that the order belongs to the customer who asks."""
    return orders.find(str(order_id or ""))


def json_from_own_page(request: HttpRequest) -> dict[str, Any] | None:
    """Stands in for the CSRF token: a page of someone else's cannot send JSON here, and a browser says where a request comes from."""
    origin = request.headers.get("origin")
    own = "{0.scheme}://{0.netloc}".format(urlsplit(checkout.base))
    if request.content_type != "application/json" or (origin and origin != own):
        return None
    try:
        body = json.loads(request.body)
    except ValueError:
        return None
    return body if isinstance(body, dict) else None


@never_cache
@require_GET
def session(request: HttpRequest) -> HttpResponse:
    order = order_of(request, request.GET.get("order"))
    return JsonResponse(checkout.session(order)) if order else refused(404, "not_found")


@never_cache
@require_GET
def status(request: HttpRequest) -> HttpResponse:
    order = order_of(request, request.GET.get("order"))
    if order is None:
        return refused(404, "not_found")
    order = checkout.look(order)
    declined = {"declined": order.declined} if order.status == "failed" and order.declined else {}
    return JsonResponse({"status": order.status, **declined})


@csrf_exempt
@never_cache
@require_POST
def pay(request: HttpRequest) -> HttpResponse:
    body = json_from_own_page(request)
    if body is None:
        return refused(403, "forbidden")
    order = order_of(request, body.get("order"))
    if order is None:
        return refused(404, "not_found")
    code, answer = checkout.pay(order, body.get("method"), body.get("locale"), body.get("amount"))
    return JsonResponse(answer, status=code)


@csrf_exempt  # Some providers send the customer back with a POST.
@never_cache
@require_http_methods(["GET", "POST"])
def come_back(request: HttpRequest) -> HttpResponse:
    """Coming back proves nothing, so the provider is asked."""
    order = order_of(request, request.GET.get("order"))
    if order is None:
        return refused(404, "not_found")
    orders.mark_back(order.id)
    checkout.look(order)
    return HttpResponse(status=303, headers={"location": f"{checkout.base}/orders/{quote(order.id)}"})


@csrf_exempt
@require_POST
def receive(request: HttpRequest) -> HttpResponse:
    """From the gateway. The signature covers the raw body, so nothing reads it first. An error makes the provider deliver again."""
    try:
        event = verify_webhook(
            request.body, request.headers.get("x-bridrail-signature"), settings.WEBHOOK_FORWARD_SECRET
        )
    except WebhookError:
        return HttpResponse(status=401)
    checkout.receive(event)
    return HttpResponse(status=204)


@never_cache
@require_GET
def staff_orders(request: HttpRequest) -> HttpResponse:
    if not staff.is_staff(request):
        return refused(403, "forbidden")
    wanted = request.GET.get("filter", "all")
    if wanted not in staff.FILTERS:
        return refused(400, "unknown_filter")
    return JsonResponse({"orders": staff.rows(wanted, request.GET.get("period"))})


@csrf_exempt
@never_cache
@require_POST
def staff_refund(request: HttpRequest, order_id: str) -> HttpResponse:
    body = json_from_own_page(request)
    if not staff.is_staff(request) or body is None:
        return refused(403, "forbidden")
    number, amount = body.get("number"), body.get("amount")
    if not isinstance(number, int) or number < 1 or not (amount is None or isinstance(amount, int)):
        return refused(400, "number_required")
    try:
        return JsonResponse({"refund": checkout.refund(order_id, number, amount)})
    except ValueError as error:
        return refused(409, str(error))
    except PaymentError as error:
        return refused(502, error.code)


# @if pages


def page(request: HttpRequest, name: str) -> FileResponse:
    """Every order and every staff page is the same HTML file, whose script reads the address."""
    return FileResponse((settings.WEBSITE / "index.html").open("rb"), content_type="text/html; charset=utf-8")


# @end
