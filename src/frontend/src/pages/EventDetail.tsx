import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowUpRight, CalendarPlus, Check, ChevronRight, Heart, MapPin, Mic, Navigation } from 'lucide-react';
import { api } from '../api';
import { downloadIcs } from '../calendar';
import { useAuth } from '../auth';
import { formatDate, formatPrice } from '../format';
import { fallbackArtistName, findLineup, type LineupEntry } from '../artistMatch';
import { useGoBack } from '../navigation';
import { ArtistAvatar } from '../components/ArtistAvatar';
import type { ArtistCandidate, ConcertEvent, VenueLocation } from '../types';

// Leaflet solo se descarga al abrir un concierto.
const VenueMap = lazy(() => import('../components/VenueMap'));

export function EventDetail() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const goBack = useGoBack('/');
  const { user, token } = useAuth();
  const [event, setEvent] = useState<ConcertEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  // Artistas del cartel encontrados en MusicBrainz (null mientras se buscan).
  const [lineup, setLineup] = useState<LineupEntry[] | null>(null);
  // Ubicación de la sala para el mapa: undefined = cargando, null = no disponible (no se muestra el mapa).
  const [location, setLocation] = useState<VenueLocation | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    setLocation(undefined);
    api
      .eventLocation(id)
      .then((l) => !cancelled && setLocation(l))
      .catch(() => !cancelled && setLocation(null));
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    setEvent(null);
    setError(null);
    api
      .event(id)
      .then((e) => !cancelled && setEvent(e))
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Busca a los artistas del concierto en MusicBrainz para enlazar directamente a su página.
  useEffect(() => {
    setLineup(null);
    if (!event) return;
    let cancelled = false;
    findLineup(event).then((r) => !cancelled && setLineup(r));
    return () => {
      cancelled = true;
    };
  }, [event]);

  useEffect(() => {
    if (!token) return setSaved(false);
    let cancelled = false;
    api
      .favorites(token)
      .then((list) => !cancelled && setSaved(list.some((f) => f.event_id === id)))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, id]);

  const onSave = async () => {
    if (!user || !token) {
      navigate(`/login?next=${encodeURIComponent(`/events/${id}`)}`);
      return;
    }
    if (!event) return;
    setSaving(true);
    setError(null);
    try {
      await api.addFavorite(token, event.id);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (error && !event) return <p className="error">{error}</p>;
  if (!event) return <p className="muted">Loading…</p>;

  const price = formatPrice(event.price);
  const venueTbc = /^(por confirmar|tba|tbc)$/i.test(event.venue.trim());
  const cityQuery = `?city=${encodeURIComponent(event.city)}`;
  const artistHref = (artist: ArtistCandidate) => `/artists/${artist.mbid}${cityQuery}`;
  const mainArtist = lineup?.[0]?.artist ?? null;
  // Encontrado en MusicBrainz: su ficha completa. Si no, su página por nombre (conciertos que tenemos de él).
  const viewArtistHref = mainArtist
    ? artistHref(mainArtist)
    : `/artists/name/${encodeURIComponent(fallbackArtistName(event))}${cityQuery}`;

  return (
    <article className="detail">
      <button className="ghost back" onClick={goBack}>
        <ArrowLeft size={18} aria-hidden="true" /> Back
      </button>
      {event.image_url && <img src={event.image_url} alt="" className="detail-img" />}
      <h1>{event.name}</h1>
      {event.artist !== event.name && (
        <p className="artist">
          {lineup ? <Link to={viewArtistHref}>{event.artist}</Link> : event.artist}
        </p>
      )}
      <dl>
        <dt>When</dt>
        <dd className="num">{formatDate(event.date)}</dd>
        <dt>Where</dt>
        <dd>
          {event.venue}, {event.city}
        </dd>
        <dt>Price</dt>
        <dd className="num">{price ? (event.price === 0 ? price : `from ${price}`) : 'See ticket site'}</dd>
      </dl>
      {location !== null && (
        <section className="venue" aria-label="Venue">
          <h2>
            <MapPin size={20} aria-hidden="true" /> {venueTbc ? 'Venue to be confirmed' : event.venue}
          </h2>
          <p className="muted small">
            {location?.precision === 'city'
              ? venueTbc
                ? `Showing ${event.city}`
                : `${event.city} · this venue isn't on the map yet, showing the city`
              : (location?.address ?? event.city)}
          </p>
          {location ? (
            <Suspense fallback={<div className="venue-map venue-map-loading" aria-hidden="true" />}>
              <VenueMap location={location} />
            </Suspense>
          ) : (
            <div className="venue-map venue-map-loading" aria-label="Loading map" />
          )}
          {location && (
            <div className="venue-links">
              {location.precision === 'venue' && (
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${location.latitude},${location.longitude}`}
                  target="_blank"
                  rel="noreferrer"
                  className="button secondary"
                >
                  <Navigation size={17} aria-hidden="true" /> Get directions
                </a>
              )}
              <a
                href={`https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=${location.precision === 'venue' ? 17 : 13}/${location.latitude}/${location.longitude}`}
                target="_blank"
                rel="noreferrer"
                className="button ghost"
              >
                View on OpenStreetMap <ArrowUpRight size={17} aria-hidden="true" />
              </a>
            </div>
          )}
        </section>
      )}
      {lineup && lineup.length > 0 && (
        <section className="lineup" aria-label="Artists">
          <h2>{lineup.length > 1 ? 'Artists' : 'Artist'}</h2>
          <ul className="artist-results">
            {lineup.map(({ artist }) => (
              <li key={artist.mbid}>
                <Link to={artistHref(artist)} className="artist-result">
                  <ArtistAvatar name={artist.name} genres={artist.tags} lookup />
                  <span className="artist-result-body">
                    <strong>
                      {artist.name}
                      {artist.country && <span className="tag">{artist.country}</span>}
                    </strong>
                    <span className="muted small">
                      Upcoming dates, past concerts in {event.city} and most-played songs
                    </span>
                  </span>
                  <ChevronRight size={20} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        {saved ? (
          <Link to="/me" className="button secondary">
            <Check size={18} aria-hidden="true" /> Saved — view My concerts
          </Link>
        ) : (
          <button onClick={onSave} disabled={saving}>
            <Heart size={18} aria-hidden="true" />
            {saving ? 'Saving…' : 'Save'}
          </button>
        )}
        {event.url && (
          <a href={event.url} target="_blank" rel="noreferrer" className="button secondary">
            Buy tickets <ArrowUpRight size={18} aria-hidden="true" />
          </a>
        )}
        <button className="secondary" onClick={() => downloadIcs([event])}>
          <CalendarPlus size={18} aria-hidden="true" /> Add to calendar
        </button>
        {lineup && (
          <Link to={viewArtistHref} className="button secondary">
            <Mic size={18} aria-hidden="true" /> View artist
          </Link>
        )}
      </div>
    </article>
  );
}
