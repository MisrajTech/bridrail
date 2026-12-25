"""Django's settings. In a project of your own, take over what is marked below and leave the rest."""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
PRODUCTION = os.environ.get("PAYMENT_ENVIRONMENT") == "production"
DEBUG = not PRODUCTION
SECRET_KEY = (
    os.environ["DJANGO_SECRET_KEY"] if PRODUCTION else os.environ.get("DJANGO_SECRET_KEY", "only-for-development")
)
ALLOWED_HOSTS = os.environ.get("ALLOWED_HOSTS", "localhost,127.0.0.1,shop.example,testserver").split(",")

ROOT_URLCONF = "project.urls"
WSGI_APPLICATION = "project.wsgi.application"
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
]
DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": BASE_DIR / "shop.db"}}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True
TIME_ZONE = "__TIME_ZONE__"

# The checkout: the app, the secret that the gateway signs its webhooks with, and where the website's files are.
INSTALLED_APPS = ["shop"]
WEBHOOK_FORWARD_SECRET = os.environ.get("WEBHOOK_FORWARD_SECRET", "")
# @if pages
WEBSITE = Path(os.environ.get("PUBLIC_DIR", BASE_DIR / "__PUBLIC_DIR__"))
# @end
