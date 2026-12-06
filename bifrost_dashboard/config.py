"""Configurações locais do servidor da Bifrost Dashboard."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class DashboardConfig:
    host: str = os.getenv("DASHBOARD_HOST", "0.0.0.0")
    port: int = int(os.getenv("DASHBOARD_PORT", "5173"))
    default_dispatcher_url: str = os.getenv("BIFROST_DISPATCHER_URL", "http://localhost:8000")
    default_api_key: str = os.getenv("BIFROST_API_KEY", "")


config = DashboardConfig()
