import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type EventDto } from '../api';
import { dateTime, money } from '../format';

export default function EventsList() {
  const [events, setEvents] = useState<EventDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<EventDto[]>('GET', '/events')
      .then(setEvents)
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!events) return <p className="muted">Loading events…</p>;

  return (
    <>
      <h1>Events</h1>
      {events.length === 0 && <p className="muted">No events yet.</p>}
      <div className="grid-cards">
        {events.map((e) => (
          <Link to={`/events/${e.id}`} key={e.id} className={`card event-card ${e.bookable ? '' : 'dim'}`}>
            <h2>{e.title}</h2>
            <p>{e.venue}</p>
            <p>{dateTime(e.startsAt)}</p>
            <p>
              VIP {money(e.vipPrice)} · Regular {money(e.regularPrice)}
            </p>
            {e.cancelled ? (
              <span className="badge red">CANCELLED</span>
            ) : e.bookable ? (
              <span className="badge green">On sale</span>
            ) : (
              <span className="badge">Closed</span>
            )}
          </Link>
        ))}
      </div>
    </>
  );
}
