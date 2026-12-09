# Bifrost Dashboard (v2.0.0 MVP)

Interface web leve e 100% desacoplada para a **Bifrost Dispatcher v2.0.0**, consumindo exclusivamente a API REST e o WebSocket `/events`.

## Stack
- **Servidor:** Python 3.11+ · FastAPI + Jinja2 + Uvicorn (porta padrão `5173`)
- **Frontend:** HTML puro + HTMX + Tailwind CSS + Material Design Icons (MDI) + Chart.js (zero build Node)
- **Tipografia:** Reddit Sans (marca/headings) + Inter (UI) + JetBrains Mono (dados técnicos)

## Como rodar localmente

```bash
cd /home/thales/projetos/pessoal/bifrost/dashboard
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn bifrost_dashboard.main:app --host 0.0.0.0 --port 5173
```

Acesse: `http://localhost:5173`

### Variáveis de ambiente opcionais
- `DASHBOARD_HOST` (default: `0.0.0.0`)
- `DASHBOARD_PORT` (default: `5173`)
- `BIFROST_DISPATCHER_URL` (default: mesmo host da página, porta 8000)

A API Key da Dispatcher é informada na tela **Configurações** e fica só no navegador. A variável `BIFROST_API_KEY` não é mais lida: o servidor a colocava no HTML, visível a qualquer visitante.

## Visões incluídas
1. **Overview & Telemetria** (`/`) — cards de dispositivos (`GET /devices` + `GET /states` + `WS state_changed`), histórico SQLite (`GET /history`) com gráfico + tabela, simulador `POST /messages` e feed ao vivo `WS /events`.
2. **Dispositivos & Onboarding** (`/devices`) — CRUD completo (`POST`/`PUT`/`DELETE /devices`) com modal de token exibição única, **Modo Pairing** com contagem regressiva (`GET`/`POST /onboarding/pairing`), lista ao vivo de descobertos (`WS device_discovered` + `POST /onboarding/pending/{id}/approve`) e alertas `auth_failed`/`device_unregistered`.
3. **Automações / Flow Engine v2** (`/flows`) — múltiplos flows nomeados com toggle `enabled`, editor visual HTML+SVG/JS dos 9 nós (`input`, `filter`, `switch`, `throttle`, `debounce`, `transform`, `timer`, `debug`, `output`), validação HTTP 422 com feedback visual e painel **Debug ao vivo** (`WS debug`).
4. **Conexão & Configurações** (`/settings`) — URL da Dispatcher, API Key (`X-API-Key` / `?api_key=`) e diagnóstico ao vivo (`GET /` + `WS /events`).

## Testes

```bash
pip install pytest httpx
python -m pytest -q tests
```
