# @if pages
from django.conf import settings
from django.urls import path, re_path
from django.views.static import serve
# @else
from django.urls import path
# @end

from shop import views

urlpatterns = [
    path("api/checkout/session", views.session),
    path("api/checkout/status", views.status),
    path("api/checkout/pay", views.pay),
    path("api/checkout/return", views.come_back),
    path("api/checkout/webhook", views.receive),
    path("api/staff/orders", views.staff_orders),
    path("api/staff/orders/<slug:order_id>/refunds", views.staff_refund),
    # @if pages
    path("orders/<slug:name>", views.page),
    path("staff/<slug:name>", views.page),
    # In production let your web server, or WhiteNoise, serve these files.
    re_path(r"^(?P<path>.+\.(?:js|css|svg|png|ico|woff2))$", serve, {"document_root": settings.WEBSITE}),
    # @end
]
