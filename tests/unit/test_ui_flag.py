"""UI=react switch (r4/react-desk): r3/ui stays the default; the React index replaces only the listed pages."""
from fastapi.testclient import TestClient

from app import main

PAGES = ["/", "/child", "/sheet", "/educator", "/judge"]


def _client(monkeypatch, tmp_path, ui=None, pages=None, built=True):
    index = tmp_path / "app" / "index.html"
    if built:
        index.parent.mkdir(parents=True)
        index.write_text("<!doctype html><title>react</title><div id=root data-ui=react></div>", encoding="utf-8")
    monkeypatch.setattr(main, "REACT_INDEX", index)
    for name, value in (("UI", ui), ("UI_REACT_PAGES", pages)):
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)
    return TestClient(main.app)


def test_default_serves_r3_pages(monkeypatch, tmp_path):
    client = _client(monkeypatch, tmp_path)
    for page in PAGES:
        response = client.get(page)
        assert response.status_code == 200, page
        assert "data-ui=react" not in response.text, page
    assert "ek-kadam-shell-v2" in client.get("/sw.js").text


def test_react_serves_every_page(monkeypatch, tmp_path):
    client = _client(monkeypatch, tmp_path, ui="react")
    for page in PAGES:
        response = client.get(page)
        assert "data-ui=react" in response.text, page
        assert response.headers["cache-control"] == "no-cache"
    sw = client.get("/sw.js").text
    assert "ek-kadam-shell-react-v2" in sw and "ek-kadam-shell-v2" not in sw
    # The r5 pages are in the offline shell too (test3).
    for page in ["/prep", "/study", "/notebook", "/judge"]:
        assert f'"{page}"' in sw, page


def test_react_pages_can_be_narrowed(monkeypatch, tmp_path):
    client = _client(monkeypatch, tmp_path, ui="react", pages="/,/child,/judge")
    for page in ["/", "/child", "/judge"]:
        assert "data-ui=react" in client.get(page).text, page
    for page in ["/sheet", "/educator"]:
        assert "data-ui=react" not in client.get(page).text, page


def test_react_without_a_build_falls_back(monkeypatch, tmp_path):
    client = _client(monkeypatch, tmp_path, ui="react", built=False)
    assert "data-ui=react" not in client.get("/child").text


def test_api_is_never_swapped(monkeypatch, tmp_path):
    client = _client(monkeypatch, tmp_path, ui="react")
    response = client.get("/api/status")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/json")
