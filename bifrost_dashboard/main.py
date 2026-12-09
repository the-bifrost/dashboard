"""Servidor FastAPI + Jinja2 leve da Bifrost Dashboard (100% desacoplado da Dispatcher)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from . import __version__
from .config import config

BASE_DIR = Path(__file__).resolve().parent
TEMPLATES_DIR = BASE_DIR / "templates"
STATIC_DIR = BASE_DIR / "static"

VALID_VIEWS = {"overview", "devices", "flows", "settings"}

app = FastAPI(
    title="Bifrost Dashboard",
    version=__version__,
    description="Interface web desacoplada para a Bifrost Dispatcher v2.0.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))


@app.middleware("http")
async def security_headers(request: Request, call_next: Any) -> Any:
    response = await call_next(request)
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


def _base_context(request: Request, active_view: str) -> dict[str, Any]:
    return {
        "request": request,
        "active_view": active_view,
        "version": __version__,
        "default_dispatcher_url": config.default_dispatcher_url,
    }


def _render_view(request: Request, view_name: str) -> HTMLResponse:
    active_view = view_name if view_name in VALID_VIEWS else "overview"
    ctx = _base_context(request, active_view)
    if request.headers.get("HX-Request") == "true":
        return templates.TemplateResponse(request, f"partials/{active_view}.html", ctx)
    return templates.TemplateResponse(request, "base.html", ctx)


@app.get("/health")
async def dashboard_health() -> dict[str, str]:
    return {"status": "online", "service": "bifrost-dashboard", "version": __version__}


@app.get("/", response_class=HTMLResponse)
async def page_overview(request: Request) -> HTMLResponse:
    return _render_view(request, "overview")


@app.get("/devices", response_class=HTMLResponse)
async def page_devices(request: Request) -> HTMLResponse:
    return _render_view(request, "devices")


@app.get("/flows", response_class=HTMLResponse)
async def page_flows(request: Request) -> HTMLResponse:
    return _render_view(request, "flows")


@app.get("/settings", response_class=HTMLResponse)
async def page_settings(request: Request) -> HTMLResponse:
    return _render_view(request, "settings")


@app.get("/views/{view_name}", response_class=HTMLResponse)
async def partial_view(request: Request, view_name: str) -> HTMLResponse:
    active_view = view_name if view_name in VALID_VIEWS else "overview"
    return templates.TemplateResponse(
        request,
        f"partials/{active_view}.html",
        _base_context(request, active_view),
    )


def run() -> None:
    uvicorn.run(
        "bifrost_dashboard.main:app",
        host=config.host,
        port=config.port,
        reload=False,
    )


if __name__ == "__main__":
    run()
