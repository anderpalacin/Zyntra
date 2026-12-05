"""Ubicación de las salas para el mapa del detalle del evento (OpenStreetMap, sin clave de API).

- Ticketmaster ya trae las coordenadas exactas de la sala (venue.location): se guardan con el evento.
- Kulturklik solo trae las del municipio, así que la sala se busca en Nominatim, el geocodificador de
  OpenStreetMap (https://nominatim.org). Su política de uso pide como máximo 1 petición por segundo, un
  User-Agent que identifique la app y guardar los resultados: cada sala se busca una sola vez y queda en la BD.
- Si la sala no aparece, el mapa muestra la ciudad y lo indica.
"""
import logging
import math
import os
import re

import httpx

from artists import MUSICBRAINZ_USER_AGENT, _Throttle, norm, same_city

log = logging.getLogger("uvicorn.error")

NOMINATIM_URL = os.getenv("NOMINATIM_URL", "https://nominatim.openstreetmap.org/search")
USER_AGENT = os.getenv("NOMINATIM_USER_AGENT", "").strip() or MUSICBRAINZ_USER_AGENT
MAX_DISTANCE_KM = 30
NEAR_KM = 1  # un resultado más lejos de la ciudad es otro sitio con el mismo nombre
UNKNOWN_VENUES = {"por confirmar", "", "tba", "tbc"}

_throttle = _Throttle(1.1)


def venue_key(venue: str, city: str) -> str:
    return f"{norm(venue)}|{norm(city)}"[:300]


def known_venue(venue: str | None) -> bool:
    return norm(venue) not in UNKNOWN_VENUES


def distance_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


GENERIC = {"sala", "auditorio", "teatro", "palacio", "centro", "aretoa", "antzokia", "jauregia"}
# Nombres de ciudad en euskera/castellano que pueden aparecer entre paréntesis en el nombre de la sala.
CITY_NAMES = {"donostia", "bilbo", "bilbao", "gasteiz", "vitoria", "vitoria gasteiz", "irunea", "iruna", "pamplona"}
# Nombre en euskera que devuelve Nominatim -> el que usamos para la ciudad del concierto.
TOWN_ALIASES = {"bilbo": "Bilbao", "donostia": "San Sebastián", "gasteiz": "Vitoria-Gasteiz",
                "iruna": "Pamplona", "irunea": "Pamplona"}
# Un resultado de estos tipos es un municipio o barrio entero, no una sala.
AREA_TYPES = {"city", "town", "village", "hamlet", "suburb", "quarter", "neighbourhood", "administrative", "municipality"}
GENERIC_SUFFIX = GENERIC | {"cafe", "club", "jazz", "kultur", "etxea", "gunea", "kulturgunea", "aterpea", "bar"}
BOX_DEG = 0.2  # medio lado del recuadro de búsqueda alrededor de la ciudad (~20 km)


def venue_names(venue: str, city: str = "") -> list[str]:
    """Variantes del nombre de la sala, de más a menos literal:
    'Santana 27 - Fever' -> 'Santana 27'; 'Bilboko Kafe Antzokia' -> 'Kafe Antzokia' (genitivo en euskera);
    'Teatro Principal de Donostia (Antzoki Zaharra)' -> 'Antzoki Zaharra' (el nombre entre paréntesis suele ser
    el otro idioma, el que usa OpenStreetMap); 'Auditorio Baluarte' -> 'Baluarte'."""
    full = venue.strip()
    plain = re.sub(r"\s*\([^)]*\)", "", full).strip()
    short = re.split(r"\s+[-–|]\s+", plain)[0].strip()
    names = [full, plain, short]
    names += [m.strip() for m in re.findall(r"\(([^)]*)\)", full)]
    words = short.split()
    if len(words) > 1 and (norm(words[0]).endswith("ko") or norm(words[0]) in GENERIC):
        words = words[1:]
        names.append(" ".join(words))
    # Sin el tipo al final: 'Zentral Cafe Teatro' -> 'Zentral', 'Plateruena Kultur Aterpea' -> 'Plateruena'.
    while len(words) > 1 and norm(words[-1]) in GENERIC_SUFFIX:
        words = words[:-1]
    if len(norm(" ".join(words))) >= 5:  # 'Kafe' (de 'Kafe Antzokia') ya es demasiado genérico
        names.append(" ".join(words))
    seen, out = set(), []
    for n in names:
        # Fuera las variantes que son la propia ciudad: «Plaza de la Constitución (Donostia)» -> «Donostia».
        if len(norm(n)) >= 3 and norm(n) not in seen and norm(n) != norm(city) and norm(n) not in CITY_NAMES:
            seen.add(norm(n))
            out.append(n)
    return out[:5]


def _search(query: str, near: tuple[float, float] | None = None, limit: int = 5, lang: str = "es") -> list[dict]:
    params = {"q": query, "format": "jsonv2", "limit": limit, "addressdetails": 1}
    if near:  # solo resultados alrededor de la ciudad (también al otro lado de la frontera: Biarritz)
        lat, lon = near
        params.update(viewbox=f"{lon - BOX_DEG},{lat + BOX_DEG},{lon + BOX_DEG},{lat - BOX_DEG}", bounded=1)
    else:
        params["countrycodes"] = "es"
    _throttle.wait()
    resp = httpx.get(NOMINATIM_URL, params=params, headers={"User-Agent": USER_AGENT, "Accept-Language": lang}, timeout=8)
    resp.raise_for_status()
    return resp.json()


def _town(hit: dict) -> str | None:
    a = hit.get("address") or {}
    return a.get("city") or a.get("town") or a.get("village") or a.get("municipality")


def _same_town(town: str, city: str) -> bool:
    return same_city(town, city) or same_city(TOWN_ALIASES.get(norm(town), town), city)


def _address(hit: dict, city: str) -> str | None:
    a = hit.get("address") or {}
    if not a.get("road"):
        return None
    street = " ".join(x for x in (a.get("road"), a.get("house_number")) if x)
    return f"{street}, {city}"


def geocode_venue(venue: str, city: str, near: tuple[float, float] | None, lang: str = "es") -> dict | None:
    """{latitude, longitude, address} de la sala, o None si no se encuentra (o solo lejos de la ciudad).
    Con las coordenadas de la ciudad se busca el nombre dentro de un recuadro a su alrededor; sin ellas,
    «sala, ciudad». lang: idioma de los nombres de municipio, el mismo que usa la fuente del concierto, para poder
    compararlos (Kulturklik: "eu,es" -> Ordizia, Hondarribia y no Ordicia, Fuenterrabía; Ticketmaster: "es" ->
    Madrid y no «Madril»). Lanza httpx.HTTPError si Nominatim no responde (un fallo temporal no se guarda como «no está»)."""
    for name in venue_names(venue, city):
        hits = _search(name, near, lang=lang) if near else _search(f"{name}, {city}", lang=lang)
        for hit in hits:  # el primero que sea un sitio (no un barrio) del mismo municipio
            if hit.get("category") in ("boundary", "place") or hit.get("type") in AREA_TYPES:
                continue
            point = (float(hit["lat"]), float(hit["lon"]))
            if near and distance_km(point, near) > MAX_DISTANCE_KM:
                continue
            # Nombres repetidos («Azkena», «Herri Antzokia») existen en muchos pueblos: el resultado tiene que estar
            # en el mismo municipio que el concierto (o pegado a su centro, por si OSM lo llama distinto).
            town = _town(hit)
            if town and not _same_town(town, city) and not (near and distance_km(point, near) < NEAR_KM):
                continue
            return {"latitude": point[0], "longitude": point[1], "address": _address(hit, city)}
    return None


def geocode_city(city: str) -> tuple[float, float] | None:
    hits = _search(city, limit=1)
    return (float(hits[0]["lat"]), float(hits[0]["lon"])) if hits else None
