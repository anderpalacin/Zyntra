"""Lógica sin base de datos: quitar conciertos repetidos entre fuentes y puntuar recomendaciones."""
from datetime import datetime, timedelta, timezone

import main
from main import Event

SOON = datetime.now(timezone.utc) + timedelta(days=10)


def event(id, artist, city="Bilbao", genre=None, source="ticketmaster", name=None, date=SOON):
    return Event(id=id, name=name or artist, artist=artist, venue="Sala", city=city, date=date,
                 genre=genre, source=source)


# ---------------------------------------------------------------- merge_events

def test_same_concert_from_two_sources_is_kept_once():
    tm = event(1, "Jay Wheeler", genre="Latin")
    kk = event(2, "Entradas Jay Wheeler (10 de diciembre - Bilbao)", source="kulturklik")
    merged = main.merge_events([tm], [kk])
    assert [e.id for e in merged] == [1]  # gana la primera fuente (trae género e imagen)


def test_different_day_or_city_is_not_a_duplicate():
    tm = event(1, "Jay Wheeler")
    other_day = event(2, "Jay Wheeler", source="kulturklik", date=SOON + timedelta(days=1))
    other_city = event(3, "Jay Wheeler", city="Madrid", source="kulturklik")
    assert {e.id for e in main.merge_events([tm], [other_day, other_city])} == {1, 2, 3}


def test_same_source_is_never_merged_and_result_is_sorted():
    later = event(1, "Izal", date=SOON + timedelta(days=5))
    earlier = event(2, "Izal")
    assert [e.id for e in main.merge_events([later, earlier])] == [2, 1]


# ---------------------------------------------------------------- recomendaciones

def test_taste_counts_artists_genres_and_cities():
    taste = main._taste([
        event(1, "Ginebras", genre="Alternative / Indie Rock"),
        event(2, "Izal", city="Donostia", genre="Rock / Indie Rock"),
    ])
    assert taste["artists"]["ginebras"] == (1, "Ginebras")
    assert taste["genres"]["rock"] == (1, "Rock")
    assert taste["subgenres"]["indie rock"] == (2, "Indie Rock")
    assert taste["cities"]["san sebastian"][0] == 1  # "Donostia" se guarda como San Sebastián


def test_same_artist_scores_above_same_genre_above_same_city():
    taste = main._taste([event(1, "Ginebras", genre="Rock / Indie Rock")])
    artist, why_artist = main._score(event(10, "Ginebras", city="Zaragoza"), taste, 1)
    genre, why_genre = main._score(event(11, "Carolina Durante", city="Madrid", genre="Rock / Indie Rock"), taste, 1)
    city, why_city = main._score(event(12, "Orquesta", source="kulturklik"), taste, 1)
    assert artist > genre > city
    assert why_artist == "Because you saved Ginebras"
    assert why_genre == "Because you like Indie Rock"
    assert why_city == "In Bilbao, where you go to concerts"


def test_artist_named_in_kulturklik_title_counts():
    taste = main._taste([event(1, "Berri Txarrak")])
    scored = main._score(event(10, "MEM 2026", name="MEM 2026: Berri Txarrak + Sam Brao", city="Gasteiz",
                               source="kulturklik"), taste, 1)
    assert scored and scored[1] == "Because you saved Berri Txarrak"


def test_nothing_in_common_is_not_recommended():
    taste = main._taste([event(1, "Ginebras", genre="Rock")])
    assert main._score(event(10, "Bad Bunny", city="Madrid", genre="Latin"), taste, 1) is None
