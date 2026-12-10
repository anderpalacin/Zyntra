"""Mapeo de la Discovery API de Ticketmaster a nuestras filas de la tabla events.

Solo funciones puras: no hace falta base de datos ni red (httpx.get se sustituye por un falso).
"""
from datetime import datetime, timedelta, timezone

import httpx
import pytest

import main


def tm_event(**overrides) -> dict:
    """Evento de Ticketmaster mínimo pero realista; cada prueba cambia solo lo que le interesa."""
    event = {
        "id": "Z698xZb_Z17a",
        "name": "Ginebras - Donde nada es para tanto",
        "url": "https://www.ticketmaster.es/event/ginebras",
        "dates": {"start": {"localDate": "2027-02-19", "localTime": "21:00:00", "dateTime": "2027-02-19T20:00:00Z"}},
        "classifications": [{"genre": {"name": "Alternative"}, "subGenre": {"name": "Indie Rock"}}],
        "priceRanges": [{"min": 22.5, "max": 30.0}],
        "images": [
            {"ratio": "4_3", "width": 1024, "url": "https://img/4_3.jpg"},
            {"ratio": "16_9", "width": 640, "url": "https://img/16_9_small.jpg"},
            {"ratio": "16_9", "width": 1136, "url": "https://img/16_9_big.jpg"},
        ],
        "_embedded": {
            "venues": [{
                "name": "Bilbao Arena",
                "city": {"name": "Bilbao"},
                "address": {"line1": "Askatasuna Etorbidea 13"},
                "location": {"latitude": "43.2589", "longitude": "-2.9035"},
            }],
            "attractions": [{"name": "Ginebras"}],
        },
    }
    event.update(overrides)
    return event


# ---------------------------------------------------------------- _map_tm_event

def test_maps_a_complete_event():
    row = main._map_tm_event(tm_event())
    assert row == {
        "external_id": "Z698xZb_Z17a",
        "name": "Ginebras - Donde nada es para tanto",
        "artist": "Ginebras",
        "venue": "Bilbao Arena",
        "city": "Bilbao",
        "date": datetime(2027, 2, 19, 20, 0, tzinfo=timezone.utc),
        "price": 22.5,
        "image_url": "https://img/16_9_big.jpg",
        "url": "https://www.ticketmaster.es/event/ginebras",
        "genre": "Alternative / Indie Rock",
        "source": "ticketmaster",
        "latitude": 43.2589,
        "longitude": -2.9035,
        "address": "Askatasuna Etorbidea 13",
        "geo_precision": "venue",
    }


def test_without_utc_time_uses_local_spanish_time():
    row = main._map_tm_event(tm_event(dates={"start": {"localDate": "2027-07-10", "localTime": "22:30:00"}}))
    assert row["date"] == datetime(2027, 7, 10, 22, 30, tzinfo=main.LOCAL_TZ)
    assert row["date"].utcoffset() == timedelta(hours=2)  # verano en Madrid


def test_without_time_defaults_to_midnight():
    row = main._map_tm_event(tm_event(dates={"start": {"localDate": "2027-01-05"}}))
    assert row["date"] == datetime(2027, 1, 5, 0, 0, tzinfo=main.LOCAL_TZ)


@pytest.mark.parametrize("change", [
    {"dates": {"start": {}}},                                     # sin fecha
    {"_embedded": {"venues": [{"name": "Sala X"}]}},              # sala sin ciudad
    {"_embedded": {}},                                            # sin sala
])
def test_events_without_date_or_city_are_skipped(change):
    assert main._map_tm_event(tm_event(**change)) is None


def test_missing_optional_fields_become_none():
    row = main._map_tm_event(tm_event(
        priceRanges=None, images=[], classifications=None,
        _embedded={"venues": [{"city": {"name": "Madrid"}}]},
    ))
    assert row["price"] is None
    assert row["image_url"] is None
    assert row["genre"] is None
    assert row["venue"] == "Por confirmar"
    assert row["artist"] == row["name"]  # sin artista: se usa el nombre del evento
    assert (row["latitude"], row["longitude"], row["address"], row["geo_precision"]) == (None, None, None, None)


def test_invalid_coordinates_are_ignored():
    venue = {"name": "Kafe Antzokia", "city": {"name": "Bilbao"}, "location": {"latitude": "n/a", "longitude": ""}}
    row = main._map_tm_event(tm_event(_embedded={"venues": [venue], "attractions": [{"name": "Ginebras"}]}))
    assert row["latitude"] is None and row["geo_precision"] is None


def test_long_texts_are_truncated_to_column_size():
    row = main._map_tm_event(tm_event(name="x" * 400))
    assert len(row["name"]) == 300


# ---------------------------------------------------------------- _genre y _pick_image

@pytest.mark.parametrize("classification, expected", [
    ({"genre": {"name": "Rock"}, "subGenre": {"name": "Indie Rock"}}, "Rock / Indie Rock"),
    ({"genre": {"name": "Latin"}, "subGenre": {"name": "Latin"}}, "Latin"),           # repetido
    ({"genre": {"name": "Pop"}, "subGenre": {"name": "Undefined"}}, "Pop"),           # sin definir
    ({"genre": {"name": "Other"}, "subGenre": {"name": "Other"}}, None),
    ({}, None),
])
def test_genre(classification, expected):
    assert main._genre({"classifications": [classification]}) == expected


def test_pick_image_prefers_widest_16_9_and_falls_back_to_any():
    assert main._pick_image(tm_event()["images"]) == "https://img/16_9_big.jpg"
    assert main._pick_image([{"ratio": "3_2", "width": 300, "url": "a"}, {"ratio": "4_3", "width": 900, "url": "b"}]) == "b"
    assert main._pick_image([]) is None


# ---------------------------------------------------------------- fetch_ticketmaster

class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


def test_fetch_builds_query_and_removes_duplicates(monkeypatch):
    calls = []

    def fake_get(url, params, timeout):
        calls.append(params)
        events = [tm_event(), tm_event(), tm_event(id="other"), tm_event(id="bad", dates={"start": {}})]
        return FakeResponse({"_embedded": {"events": events}})

    monkeypatch.setattr(main, "TICKETMASTER_API_KEY", "test-key")
    monkeypatch.setattr(httpx, "get", fake_get)
    f = main.Filters(city="Bilbao", genre="Rock", q="Ginebras",
                     date_from=datetime(2027, 2, 1).date(), date_to=datetime(2027, 2, 28).date())
    rows = main.fetch_ticketmaster(f, size=500)

    assert [r["external_id"] for r in rows] == ["Z698xZb_Z17a", "other"]  # sin repetidos ni el evento sin fecha
    params = calls[0]
    assert params["classificationName"] == "Rock"
    assert params["city"] == "Bilbao" and params["keyword"] == "Ginebras"
    assert params["startDateTime"] == "2027-02-01T00:00:00Z"
    assert params["endDateTime"] == "2027-02-28T23:59:59Z"
    assert params["size"] == 200  # máximo que admite la API


def test_fetch_without_genre_asks_for_all_music(monkeypatch):
    seen = {}
    monkeypatch.setattr(httpx, "get", lambda url, params, timeout: seen.update(params) or FakeResponse({}))
    assert main.fetch_ticketmaster(main.Filters(), size=10) == []
    assert seen["classificationName"] == "music"
    assert "city" not in seen and "keyword" not in seen
