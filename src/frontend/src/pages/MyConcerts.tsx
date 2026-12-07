import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { CalendarPlus, Music, Plus, Sparkles, X } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth';
import { formatDate } from '../format';
import { downloadIcs } from '../calendar';
import { EventCard } from '../components/EventCard';
import type { Favorite, Recommendation } from '../types';

export function MyConcerts() {
  const { user, token, loading } = useAuth();
  const [items, setItems] = useState<Favorite[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recs, setRecs] = useState<Recommendation[] | null>(null);

  useEffect(() => {
    if (!token) return;
    api
      .favorites(token)
      .then(setItems)
      .catch((err: Error) => setError(err.message));
  }, [token]);

  // Recomendaciones a partir de lo guardado; se recalculan al quitar o añadir favoritos.
  const savedIds = items?.map((f) => f.event_id).join(',');
  useEffect(() => {
    if (!token || !savedIds) return setRecs(null);
    let cancelled = false;
    api
      .recommendations(token)
      .then((list) => !cancelled && setRecs(list))
      .catch(() => !cancelled && setRecs([])); // si falla, la página sigue funcionando sin la sección
    return () => {
      cancelled = true;
    };
  }, [token, savedIds]);

  if (loading) return <p className="muted">Loading…</p>;
  if (!user || !token) return <Navigate to="/login?next=%2Fme" replace />;

  const toggleAgenda = async (f: Favorite) => {
    try {
      const updated = await api.setFavoriteStatus(token, f.event_id, f.status === 'planned' ? 'saved' : 'planned');
      setItems((list) => list?.map((x) => (x.event_id === updated.event_id ? updated : x)) ?? null);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const remove = async (f: Favorite) => {
    try {
      await api.removeFavorite(token, f.event_id);
      setItems((list) => list?.filter((x) => x.event_id !== f.event_id) ?? null);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const agenda = items?.filter((f) => f.status === 'planned') ?? [];
  const saved = items?.filter((f) => f.status === 'saved') ?? [];

  const row = (f: Favorite) => (
    <li key={f.event_id} className="row">
      {f.event.image_url ? <img src={f.event.image_url} alt="" /> : <div className="row-img">
          <Music size={24} strokeWidth={1.5} aria-hidden="true" />
        </div>}
      <div className="row-body">
        <Link to={`/events/${f.event_id}`}>
          <strong>{f.event.name}</strong>
        </Link>
        <span className="muted small num">
          {formatDate(f.event.date)} · {f.event.venue}, {f.event.city}
        </span>
      </div>
      <div className="row-actions">
        <button className={f.status === 'planned' ? 'secondary' : ''} onClick={() => toggleAgenda(f)}>
          {f.status === 'planned' ? (
            'Remove from agenda'
          ) : (
            <>
              <Plus size={16} aria-hidden="true" /> Add to agenda
            </>
          )}
        </button>
        <button
          className="ghost"
          onClick={() => downloadIcs([f.event])}
          aria-label={`Add ${f.event.name} to calendar`}
          title="Add to calendar (.ics)"
        >
          <CalendarPlus size={18} aria-hidden="true" />
        </button>
        <button className="ghost" onClick={() => remove(f)} aria-label={`Remove ${f.event.name}`}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    </li>
  );

  return (
    <>
      <h1>My concerts</h1>
      {error && <p className="error">{error}</p>}
      {!items && !error && <p className="muted">Loading…</p>}
      {items?.length === 0 && (
        <p className="muted">
          You haven't saved any concerts yet. <Link to="/">Find one</Link>
        </p>
      )}

      {agenda.length > 0 && (
        <section>
          <div className="section-head">
            <h2>My agenda</h2>
            <button className="secondary" onClick={() => downloadIcs(agenda.map((f) => f.event))}>
              <CalendarPlus size={17} aria-hidden="true" /> Add all to calendar
            </button>
          </div>
          <ul className="list">{agenda.map(row)}</ul>
        </section>
      )}
      {saved.length > 0 && (
        <section>
          <h2>Saved</h2>
          <ul className="list">{saved.map(row)}</ul>
        </section>
      )}
      {recs && recs.length > 0 && (
        <section>
          <h2>
            <Sparkles size={18} aria-hidden="true" /> Recommended for you
          </h2>
          <p className="muted small">Upcoming concerts similar to the ones you saved.</p>
          <div className="grid">
            {recs.map((r) => (
              <EventCard key={r.event.id} event={r.event} note={r.reason} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
