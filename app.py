"""
Bifrost Dashboard — editor visual de automações (estilo Node-RED).

Serve a SPA do editor e atua como proxy para a API do Dispatcher, mantendo o
front-end na mesma origem (sem CORS) e permitindo que o Dispatcher escute apenas
em localhost.

Configuração por variáveis de ambiente:
  DISPATCHER_URL  (padrão: http://127.0.0.1:8000)  -> API do Dispatcher
  HOST            (padrão: 0.0.0.0)
  PORT            (padrão: 5000)
  DEBUG           (padrão: 0)  -> nunca habilite em produção (RCE via Werkzeug)
"""

import os

import requests
from flask import Flask, jsonify, request, send_from_directory

DISPATCHER_URL = os.environ.get("DISPATCHER_URL", "http://127.0.0.1:8000").rstrip("/")
STATIC_DIR = os.path.join(os.path.dirname(__file__), "static")
TIMEOUT = 5

app = Flask(__name__, static_folder=STATIC_DIR, static_url_path="")


# --- SPA ---
@app.route("/")
def index():
    return send_from_directory(STATIC_DIR, "index.html")


@app.route("/api/meta")
def meta():
    """Informa ao front-end onde está o Dispatcher (para abrir o WebSocket de eventos)."""
    return jsonify(dispatcher=DISPATCHER_URL)


# --- Proxy para a API do Dispatcher ---
def _proxy(method: str, path: str):
    """Encaminha a requisição para o Dispatcher e devolve a resposta (ou um erro tratável)."""
    url = f"{DISPATCHER_URL}{path}"
    try:
        resp = requests.request(
            method,
            url,
            json=request.get_json(silent=True) if method in ("POST", "PUT") else None,
            params=request.args,
            timeout=TIMEOUT,
        )
    except requests.exceptions.RequestException as exc:
        # Dispatcher offline: o editor continua usável (modo desenho), só não sincroniza.
        return jsonify(error="dispatcher_unreachable", detail=str(exc)), 502

    content_type = resp.headers.get("Content-Type", "application/json")
    return (resp.content, resp.status_code, {"Content-Type": content_type})


@app.route("/api/devices")
def devices():
    return _proxy("GET", "/devices")


@app.route("/api/states")
def states():
    return _proxy("GET", "/states")


@app.route("/api/automations", methods=["GET", "POST"])
def automations():
    return _proxy(request.method, "/automations")


if __name__ == "__main__":
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "5000"))
    debug = os.environ.get("DEBUG", "0") == "1"
    app.run(host=host, port=port, debug=debug, use_reloader=debug)
