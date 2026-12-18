import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, type Booking } from '../api';
import { dateTime, money } from '../format';

const REASON: Record<string, string> = {
  USER_CANCELLED: 'you cancelled (90% refund)',
  EVENT_CANCELLED: 'the organizer cancelled the event (100% refund)',
};

export default function MyBookings() {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});

  const load = useCallback(() => {
    api<Booking[]>('GET', '/my/bookings')
      .then((b) => {
        setBookings(b);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  async function cancel(b: Booking) {
    if (b.cancelRefundIfNow === null) return;
    const ok = window.confirm(
      `Cancel this booking for ${b.event.title}?\n\nYou paid ${money(b.totalPaid)}. ` +
        `You will get ${money(b.cancelRefundIfNow)} back (90%).`,
    );
    if (!ok) return;
    setBusyId(b.id);
    setRowError((r) => ({ ...r, [b.id]: '' }));
    try {
      await api('POST', `/bookings/${b.id}/cancel`);
      load();
    } catch (e) {
      setRowError((r) => ({ ...r, [b.id]: e instanceof ApiError ? e.message : 'Cancel failed' }));
      load();
    } finally {
      setBusyId(null);
    }
  }

  if (error) return <p className="error">{error}</p>;
  if (!bookings) return <p className="muted">Loading your bookings…</p>;

  return (
    <>
      <h1>My bookings</h1>
      {bookings.length === 0 && (
        <p className="muted">
          No bookings yet. <Link to="/">Find an event</Link>.
        </p>
      )}
      {bookings.map((b) => (
        <div className="card booking" key={b.id} data-booking={b.id}>
          <div className="booking-head">
            <h2>
              <Link to={`/events/${b.event.id}`}>{b.event.title}</Link>
            </h2>
            <span className={`badge ${b.status === 'CONFIRMED' ? 'green' : 'red'}`}>{b.status}</span>
          </div>
          <p className="muted">
            {dateTime(b.event.startsAt)} · booked {dateTime(b.createdAt)}
          </p>
          <table className="tickets-table">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Seat</th>
                <th>Tier</th>
                <th>Price</th>
              </tr>
            </thead>
            <tbody>
              {b.tickets.map((t) => (
                <tr key={t.id} className={t.status === 'REFUNDED' ? 'dim' : ''}>
                  <td>
                    <code className="ticket-code">{t.ticketCode}</code>
                  </td>
                  <td>
                    {t.row}
                    {t.number}
                  </td>
                  <td>{t.tier}</td>
                  <td>{money(t.price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Subtotal {money(b.subtotal)}
            {b.discount > 0 && (
              <>
                {' '}
                · Discount −{money(b.discount)} ({b.promoCode})
              </>
            )}{' '}
            · <strong>Paid {money(b.totalPaid)}</strong>
          </p>

          {b.status === 'REFUNDED' ? (
            <p className="refund">
              Refunded <strong>{money(b.refundAmount)}</strong> — {REASON[b.refundReason ?? ''] ?? b.refundReason}
              {b.refundedAt && ` on ${dateTime(b.refundedAt)}`}.
            </p>
          ) : b.cancelRefundIfNow !== null ? (
            <div className="row-buttons">
              <button className="danger" disabled={busyId === b.id} onClick={() => cancel(b)}>
                {busyId === b.id ? 'Cancelling…' : `Cancel booking (refund ${money(b.cancelRefundIfNow)})`}
              </button>
              <span className="muted">Cancellable until {dateTime(b.cancelDeadline)}</span>
            </div>
          ) : (
            <p className="muted">Cancellation closed (less than 12 h before the event)</p>
          )}
          {rowError[b.id] && <p className="error">{rowError[b.id]}</p>}
        </div>
      ))}
    </>
  );
}
