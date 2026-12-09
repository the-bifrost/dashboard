"""Regressões de segurança da dashboard."""

import re
from html.parser import HTMLParser
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

PACKAGE = Path(__file__).resolve().parents[1] / "bifrost_dashboard"
STATIC_JS = PACKAGE / "static" / "js"
TEMPLATES = PACKAGE / "templates"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("BIFROST_API_KEY", "segredo-que-nao-pode-vazar")
    from bifrost_dashboard.main import app

    return TestClient(app)


@pytest.mark.parametrize("path", ["/", "/devices", "/flows", "/settings"])
def test_page_renders_without_api_key(client, path):
    response = client.get(path)
    assert response.status_code == 200
    assert "segredo-que-nao-pode-vazar" not in response.text
    assert "apiKey" not in response.text
    assert response.headers["x-frame-options"] == "DENY"


def test_secrets_do_not_persist_in_browser(client):
    page = client.get("/").text
    assert '"historyCacheSize":0' in page
    assert "cdn.tailwindcss.com" not in page
    app_js = (STATIC_JS / "app.js").read_text(encoding="utf-8")
    assert "replaceChildren()" in app_js


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
def test_api_docs_disabled(client, path):
    assert client.get(path).status_code == 404


def test_no_interpolation_inside_inline_handlers():
    # escHtml não protege atributo on*=: o navegador decodifica antes de executar
    pattern = re.compile(r"""\son[a-z]+="[^"]*\$\{""")
    found = [
        f"{path.name}: {match.group(0)}"
        for path in STATIC_JS.glob("*.js")
        for match in pattern.finditer(path.read_text(encoding="utf-8"))
    ]
    assert found == []


@pytest.mark.parametrize("name", ["base.html", *(f"partials/{n}.html" for n in ("overview", "devices", "flows", "settings"))])
def test_templates_have_balanced_tags(name):
    # Um </div> sobrando fecha a tela cedo e o navegador não avisa
    stack, errors = [], []

    class Checker(HTMLParser):
        def handle_starttag(self, tag, attrs):
            if tag in ("div", "section", "details", "form", "table"):
                stack.append(tag)

        def handle_endtag(self, tag):
            if tag in ("div", "section", "details", "form", "table"):
                if not stack or stack.pop() != tag:
                    errors.append(f"</{tag}> na linha {self.getpos()[0]}")

    Checker().feed((TEMPLATES / name).read_text(encoding="utf-8"))
    assert errors == []
    assert stack == []
