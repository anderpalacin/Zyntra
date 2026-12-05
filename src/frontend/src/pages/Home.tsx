import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, MapPin, Mic2, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import { EventCard } from '../components/EventCard';
import { useAssistant } from '../components/ChatWidget';
import { DEFAULT_CITY } from './Artists';
import type { CityCount, ConcertEvent } from '../types';

const FALLBACK_CITIES = ['Bilbao', 'San Sebastián', 'Vitoria-Gasteiz', 'Pamplona', 'Madrid', 'Barcelona'];
const ARTIST_EXAMPLES = ['Berri Txarrak', 'Ginebras', 'Vetusta Morla'];
const AI_EXAMPLE = 'Algo de rock en Bilbao este mes';
const PAGE = 48;
const CACHE_TTL = 5 * 60_000;

// Lo que había cargado (con los "Load more") al salir de Home, para volver exactamente a donde estabas.
// La clave incluye ciudad + artista + fechas: cada combinación de filtros tiene su propia lista.
let lastList: { key: string; events: ConcertEvent[]; hasMore: boolean; at: number } | null = null;
const cachedList = (key: string) => (lastList && lastList.key === key && Date.now() - lastList.at < CACHE_TTL ? lastList : null);

// ---- Fechas rápidas (en hora local, formato YYYY-MM-DD como pide la API) ----
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

function quickRanges() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const sunday = addDays(today, (7 - today.getDay()) % 7);
  const friday = addDays(sunday, -2);
  const weekendStart = friday < today ? today : friday; // si ya es sábado o domingo, empieza hoy
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  const nextStart = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const nextEnd = new Date(today.getFullYear(), today.getMonth() + 2, 0);
  return [
    { id: 'weekend', label: 'This weekend', from: ymd(weekendStart), to: ymd(sunday) },
    { id: 'week', label: 'Next 7 days', from: ymd(today), to: ymd(addDays(today, 6)) },
    { id: 'month', label: 'This month', from: ymd(today), to: ymd(monthEnd) },
    { id: 'next', label: 'Next month', from: ymd(nextStart), to: ymd(nextEnd) },
  ];
}

export function Home() {
  const { open: openAssistant } = useAssistant();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // Por defecto, Bilbao. "?city=" (vacío) = todas las ciudades.
  const city = params.has('city') ? params.get('city')! : DEFAULT_CITY;
  // Filtros de la lista, guardados en la URL (?artist=…&from=…&to=…): se pueden compartir y el botón "atrás" los respeta.
  const artist = params.get('artist') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const filters = { city: city || undefined, q: artist || undefined, date_from: from || undefined, date_to: to || undefined };
  const key = JSON.stringify([city, artist, from, to]);
  const hasFilters = Boolean(artist || from || to);
  const [cityInput, setCityInput] = useState(city);
  const [artistInput, setArtistInput] = useState('');
  const [artistFilter, setArtistFilter] = useState(artist);
  const [cities, setCities] = useState<CityCount[]>([]);
  const [events, setEvents] = useState<ConcertEvent[] | null>(() => cachedList(key)?.events ?? null);
  const [hasMore, setHasMore] = useState(() => cachedList(key)?.hasMore ?? false);

  useEffect(() => {
    if (events) lastList = { key, events, hasMore, at: Date.now() };
  }, [events, hasMore]); // eslint-disable-line react-hooks/exhaustive-deps
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .cities()
      .then(setCities)
      .catch(() => setCities([]));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setCityInput(city);
    const cached = cachedList(key);
    if (cached) {
      setEvents(cached.events);
      setHasMore(cached.hasMore);
      return;
    }
    setEvents(null);
    setError(null);
    api
      .events({ ...filters, limit: PAGE })
      .then((data) => {
        if (cancelled) return;
        setEvents(data);
        setHasMore(data.length === PAGE);
      })
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [key]);

  const loadMore = async () => {
    if (!events) return;
    setLoadingMore(true);
    try {
      const more = await api.events({ ...filters, limit: PAGE, offset: events.length });
      const known = new Set(events.map((e) => e.id));
      setEvents([...events, ...more.filter((e) => !known.has(e.id))]);
      setHasMore(more.length === PAGE);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };

  // Cambia solo los parámetros indicados y conserva el resto (ciudad, artista, fechas).
  const update = (patch: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v || k === 'city') next.set(k, v); // city='' significa "todas las ciudades"
          else next.delete(k);
        }
        return next;
      },
      { replace: !('city' in patch) },
    );

  const pickCity = (value: string) => update({ city: value.trim() });

  // El artista se aplica al dejar de escribir (400 ms), para no lanzar una petición por tecla.
  useEffect(() => {
    if (artistFilter.trim() === artist) return;
    const t = setTimeout(() => update({ artist: artistFilter.trim() }), 400);
    return () => clearTimeout(t);
  }, [artistFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  // Si la URL cambia desde fuera (botón atrás, enlace), el campo la sigue.
  useEffect(() => {
    setArtistFilter((cur) => (cur.trim() === artist ? cur : artist));
  }, [artist]);

  // "Desde" nunca puede ser posterior a "Hasta" (la API devolvería un 400).
  const setFrom = (v: string) => update(v && to && v > to ? { from: v, to: v } : { from: v });
  const setTo = (v: string) => update(v && from && v < from ? { from: v, to: v } : { to: v });
  const clearFilters = () => {
    setArtistFilter('');
    update({ artist: '', from: '', to: '' });
  };
  const quick = quickRanges();

  const onCitySubmit = (e: FormEvent) => {
    e.preventDefault();
    pickCity(cityInput);
  };

  const searchArtist = (value: string) => {
    const v = value.trim();
    if (v) navigate(`/artists?q=${encodeURIComponent(v)}&city=${encodeURIComponent(city || DEFAULT_CITY)}`);
  };

  const onArtistSubmit = (e: FormEvent) => {
    e.preventDefault();
    searchArtist(artistInput);
  };

  const fromCache = events?.some((e) => e.source === 'cache');
  const topCities = cities.length ? cities.slice(0, 8) : FALLBACK_CITIES.map((c) => ({ city: c, count: 0 }));

  return (
    <>
      {params.get('account') === 'deleted' && (
        <p className="notice" role="status">
          Your account and saved concerts have been deleted. Thanks for using Zyntra.
        </p>
      )}
      <section className="hero">
        <h1>Find your next concert</h1>

        <div className="finders">
          <div className="finder">
            <h2 className="finder-title">
              <MapPin size={22} aria-hidden="true" /> Concerts by city
            </h2>
            <p className="muted small">Every gig in town — big arenas and small venues.</p>
            <form onSubmit={onCitySubmit} className="search">
              <input
                value={cityInput}
                onChange={(e) => setCityInput(e.target.value)}
                placeholder="City… (Bilbao, Donostia, Gasteiz…)"
                aria-label="City"
                list="city-options"
              />
              <button type="submit">Go</button>
            </form>
            <datalist id="city-options">
              {cities.map((c) => (
                <option key={c.city} value={c.city}>
                  {c.count} concerts
                </option>
              ))}
            </datalist>
            <div className="chips">
              {topCities.map((c) => (
                <button
                  key={c.city}
                  className={c.city.toLowerCase() === city.toLowerCase() ? 'chip active' : 'chip'}
                  onClick={() => pickCity(c.city)}
                >
                  {c.city}
                  {c.count > 0 && <span className="chip-count">{c.count}</span>}
                </button>
              ))}
              <button className={city ? 'chip' : 'chip active'} onClick={() => pickCity('')}>
                All
              </button>
            </div>
          </div>

          <div className="finder">
            <h2 className="finder-title">
              <Mic2 size={22} aria-hidden="true" /> Artists
            </h2>
            <p className="muted small">Upcoming dates and every concert they've played in {city || DEFAULT_CITY}.</p>
            <form onSubmit={onArtistSubmit} className="search">
              <input
                value={artistInput}
                onChange={(e) => setArtistInput(e.target.value)}
                placeholder="Band or artist…"
                aria-label="Artist"
              />
              <button type="submit">Search</button>
            </form>
            <div className="chips">
              {ARTIST_EXAMPLES.map((a) => (
                <button key={a} className="chip" onClick={() => searchArtist(a)}>
                  {a}
                </button>
              ))}
            </div>
          </div>
        </div>

        <button type="button" onClick={() => openAssistant(AI_EXAMPLE)} className="ai-teaser">
          <span className="ai-teaser-icon">
            <Sparkles size={18} aria-hidden="true" />
          </span>
          <span className="ai-teaser-text">
            <strong>Or just ask Zyn, the assistant</strong>
            <span className="muted"> — “{AI_EXAMPLE}”</span>
          </span>
          <ArrowRight size={18} className="ai-teaser-arrow" aria-hidden="true" />
        </button>
      </section>

      <div className="section-head">
        <h2>{city ? `Concerts in ${city}` : 'Upcoming concerts'}</h2>
        {events && events.length > 0 && (
          <span className="muted small num">
            {hasFilters
              ? `${events.length}${hasMore ? '+' : ''} found`
              : `${cities.find((c) => c.city.toLowerCase() === city.toLowerCase())?.count ?? events.length} upcoming`}
          </span>
        )}
      </div>

      <div className="filters" role="search" aria-label="Filter concerts">
        <div className="filters-row">
          <div className="filter-field grow">
            <label htmlFor="f-artist">Artist</label>
            <input
              id="f-artist"
              value={artistFilter}
              onChange={(e) => setArtistFilter(e.target.value)}
              placeholder="Filter by band or artist…"
              autoComplete="off"
            />
          </div>
          <div className="filter-field">
            <label htmlFor="f-from">From</label>
            <input id="f-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="filter-field">
            <label htmlFor="f-to">To</label>
            <input id="f-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        <div className="chips">
          <button
            className={!from && !to ? 'chip active' : 'chip'}
            aria-pressed={!from && !to}
            onClick={() => update({ from: '', to: '' })}
          >
            Any date
          </button>
          {quick.map((r) => {
            const active = from === r.from && to === r.to;
            return (
              <button
                key={r.id}
                className={active ? 'chip active' : 'chip'}
                aria-pressed={active}
                onClick={() => update({ from: r.from, to: r.to })}
              >
                {r.label}
              </button>
            );
          })}
          {hasFilters && (
            <button className="ghost clear-filters" onClick={clearFilters}>
              <X size={15} aria-hidden="true" /> Clear filters
            </button>
          )}
        </div>
      </div>
      {fromCache && <p className="notice">Showing cached results — live data is temporarily unavailable.</p>}
      {error && <p className="error">{error}</p>}
      {!events && !error && <p className="muted">Loading…</p>}
      {events?.length === 0 && (
        <p className="muted">
          No concerts found{city && ` in ${city}`}
          {hasFilters && ' for these filters'}.
        </p>
      )}
      <div className="grid">
        {events?.map((e) => (
          <EventCard key={e.id} event={e} />
        ))}
      </div>
      {hasMore && (
        <div className="load-more">
          <button className="secondary" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : 'Load more concerts'}
          </button>
        </div>
      )}
      <p className="sources muted small">
        Concerts from Ticketmaster and{' '}
        <a href="https://www.kulturklik.euskadi.eus/" target="_blank" rel="noreferrer">
          Kulturklik
        </a>{' '}
        (Basque Government open data).
      </p>
    </>
  );
}
