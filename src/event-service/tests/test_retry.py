"""Reintentos ante fallos pasajeros de MusicBrainz y setlist.fm (httpx.get simulado, sin esperas reales)."""
import httpx
import pytest

import artists
from artists import UpstreamError


@pytest.fixture
def fake_http(monkeypatch):
    """Devuelve en orden las respuestas (código o excepción) de la lista; anota cuántas llamadas hubo y las esperas."""
    state = {"responses": [], "calls": 0, "sleeps": []}

    def fake_get(url, params=None, headers=None, timeout=None):
        state["calls"] += 1
        item = state["responses"].pop(0)
        if isinstance(item, Exception):
            raise item
        status, body, resp_headers = item if isinstance(item, tuple) else (item, {}, {})
        return httpx.Response(status, json=body, headers=resp_headers, request=httpx.Request("GET", url))

    monkeypatch.setattr(artists.httpx, "get", fake_get)
    monkeypatch.setattr(artists.time, "sleep", state["sleeps"].append)
    monkeypatch.setattr(artists, "_mb_throttle", artists._Throttle(0))
    monkeypatch.setattr(artists, "_sfm_throttle", artists._Throttle(0))
    return state


@pytest.mark.parametrize("status", [429, 500, 502, 503, 504])
def test_musicbrainz_retries_transient_errors(fake_http, status):
    fake_http["responses"] = [status, (200, {"artists": []}, {})]
    assert artists._mb_get("artist", {"query": "izal"}) == {"artists": []}
    assert fake_http["calls"] == 2


def test_setlistfm_retries_server_errors_and_network_failures(fake_http):
    fake_http["responses"] = [502, httpx.ConnectTimeout("lento"), (200, {"setlist": [], "total": 0}, {})]
    assert artists._sfm_page({"artistMbid": "x"}, "Bilbao", 1) == {"setlist": [], "total": 0}
    assert fake_http["calls"] == 3
    assert fake_http["sleeps"] == [0.5, 1.0]  # espera creciente


def test_gives_up_after_three_attempts(fake_http):
    fake_http["responses"] = [503, 503, 503]
    with pytest.raises(UpstreamError, match="HTTP 503"):
        artists._mb_get("artist", {"query": "izal"})
    assert fake_http["calls"] == 3

    fake_http["responses"] = [httpx.ReadTimeout("x")] * 3
    with pytest.raises(UpstreamError, match="ReadTimeout"):
        artists._sfm_page({"artistMbid": "x"}, "Bilbao", 1)


@pytest.mark.parametrize("status", [400, 401, 403])
def test_client_errors_are_not_retried(fake_http, status):
    fake_http["responses"] = [status]
    with pytest.raises(UpstreamError, match=f"HTTP {status}"):
        artists._sfm_page({"artistMbid": "x"}, "Bilbao", 1)
    assert fake_http["calls"] == 1


def test_404_means_no_results_without_retrying(fake_http):
    fake_http["responses"] = [404]
    assert artists._sfm_page({"artistMbid": "x"}, "Bilbao", 1) == {"setlist": [], "total": 0}
    fake_http["responses"] = [404]
    assert artists._mb_get("artist/x", {}) == {}
    assert fake_http["calls"] == 2


def test_honours_retry_after_but_caps_the_wait(fake_http):
    fake_http["responses"] = [(429, {}, {"Retry-After": "2"}), (503, {}, {"Retry-After": "60"}), (200, {}, {})]
    artists._mb_get("artist", {})
    assert fake_http["sleeps"] == [2.0, 3]
