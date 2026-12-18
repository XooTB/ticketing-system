import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError, type Booking, type EventDto, type Seat, type SeatStatus, type Snapshot } from '../api';
import { useAuth } from '../auth';
import { Toast, useToast } from '../components/Toast';
import { dateTime, mmss, money } from '../format';
import { uuid } from '../uuid';

type ClientStatus = 'available' | 'locking' | 'mine' | 'unlocking' | 'taken';
type ClientSeat = Seat & { client: ClientStatus };

function fromServer(status: SeatStatus): ClientStatus {
  if (status === 'LOCKED_BY_ME') return 'mine';
  if (status === 'AVAILABLE') return 'available';
  return 'taken'; // LOCKED or SOLD
}

const seatLabel = (s: { row: string; number: number }) => `${s.row}${s.number}`;

export default function EventPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [toast, showToast] = useToast();

  const [event, setEvent] = useState<EventDto | null>(null);
  const [seats, setSeats] = useState<ClientSeat[]>([]);
  const [bookable, setBookable] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Seats with a request in flight keep their in-between state when a snapshot arrives.
  const pending = useRef(new Map<string, 'locking' | 'unlocking'>());
  // Ignore snapshots older than the newest one applied (responses can arrive out of order).
  const lastServerNow = useRef(0);

  // Countdown: a local deadline (performance.now() based) for the earliest lock.
  const [deadline, setDeadline] = useState<number | null>(null);
  const [tick, setTick] = useState(() => performance.now());

  const [promo, setPromo] = useState('');
  const [promoError, setPromoError] = useState<string | null>(null);
  const [showPay, setShowPay] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [success, setSuccess] = useState<Booking | null>(null);
  const checkoutRef = useRef<{ key: string; id: string } | null>(null);

  const recompute = useCallback(() => {
    setSeats((prev) => prev.map((s) => ({ ...s, client: pending.current.get(s.id) ?? fromServer(s.status) })));
  }, []);

  const applySnapshot = useCallback(
    (snap: Snapshot) => {
      const serverNow = Date.parse(snap.serverNow);
      if (serverNow < lastServerNow.current) {
        recompute();
        return;
      }
      lastServerNow.current = serverNow;
      setBookable(snap.bookable);
      setSeats(snap.seats.map((s) => ({ ...s, client: pending.current.get(s.id) ?? fromServer(s.status) })));
      // Remaining time is lockedUntil - serverNow, both from the server; counted down locally.
      const mine = snap.seats.filter((s) => s.status === 'LOCKED_BY_ME' && s.lockedUntil);
      if (mine.length > 0) {
        const earliest = Math.min(...mine.map((s) => Date.parse(s.lockedUntil!)));
        const now = performance.now();
        setTick(now);
        setDeadline(now + (earliest - serverNow));
      } else {
        setDeadline(null);
      }
    },
    [recompute],
  );

  const loadSeats = useCallback(async () => {
    try {
      applySnapshot(await api<Snapshot>('GET', `/events/${id}/seats`));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load seats');
    }
  }, [id, applySnapshot]);

  // First load (event + seats), and again when the tab becomes visible.
  useEffect(() => {
    lastServerNow.current = 0;
    setLoading(true);
    Promise.all([api<EventDto>('GET', `/events/${id}`).then(setEvent), loadSeats()])
      .catch((e) => setLoadError(e.message))
      .finally(() => setLoading(false));
    const onVisible = () => document.visibilityState === 'visible' && loadSeats();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [id, loadSeats]);

  // Tick the countdown; at 0, ask the server what happened.
  useEffect(() => {
    if (deadline === null) return;
    const timer = window.setInterval(() => setTick(performance.now()), 500);
    return () => window.clearInterval(timer);
  }, [deadline]);
  useEffect(() => {
    if (deadline !== null && tick >= deadline) {
      setDeadline(null);
      loadSeats();
    }
  }, [tick, deadline, loadSeats]);

  function setPending(seatId: string, state: 'locking' | 'unlocking' | null) {
    if (state) pending.current.set(seatId, state);
    else pending.current.delete(seatId);
    recompute();
  }

  async function lockSeat(seat: ClientSeat) {
    setPending(seat.id, 'locking');
    try {
      const res = await api<{ snapshot: Snapshot }>('POST', `/events/${id}/seats/${seat.id}/lock`);
      setPending(seat.id, null);
      applySnapshot(res.snapshot);
    } catch (e) {
      setPending(seat.id, null);
      if (!(e instanceof ApiError)) throw e;
      if (e.details?.snapshot) applySnapshot(e.details.snapshot);
      if (e.status === 409) showToast('Sorry, that seat was just taken');
      else if (e.code === 'EVENT_CLOSED') {
        showToast('This event is no longer open for booking');
        setBookable(false);
      } else if (e.code === 'NETWORK_ERROR') showToast('Try again');
      else showToast(e.message);
    }
  }

  async function unlockSeat(seat: ClientSeat) {
    setPending(seat.id, 'unlocking');
    try {
      const res = await api<{ snapshot: Snapshot }>('DELETE', `/events/${id}/seats/${seat.id}/lock`);
      setPending(seat.id, null);
      applySnapshot(res.snapshot);
    } catch (e) {
      setPending(seat.id, null); // back to what the server last said (mine)
      if (!(e instanceof ApiError)) throw e;
      if (e.details?.snapshot) applySnapshot(e.details.snapshot);
      showToast(e.code === 'NETWORK_ERROR' ? 'Try again' : e.message);
    }
  }

  function onSeatClick(seat: ClientSeat) {
    if (seat.client === 'available') {
      if (!user) return navigate(`/login?next=${encodeURIComponent(`/events/${id}`)}`);
      if (user.role !== 'CUSTOMER') return showToast('Only customer accounts can book seats');
      if (!bookable) return;
      lockSeat(seat);
    } else if (seat.client === 'mine') {
      unlockSeat(seat);
    }
    // taken, locking, unlocking: nothing
  }

  const mine = seats.filter((s) => s.client === 'mine');
  const priceOf = (s: Seat) => (s.tier === 'VIP' ? event?.vipPrice ?? 0 : event?.regularPrice ?? 0);
  const subtotal = mine.reduce((sum, s) => sum + priceOf(s), 0);
  const remaining = deadline === null ? null : deadline - tick;

  /** One checkoutId per attempt; a new one only when the seat selection changes. */
  function checkoutIdFor(seatIds: string[]) {
    const key = [...seatIds].sort().join(',');
    if (checkoutRef.current?.key !== key) checkoutRef.current = { key, id: uuid() };
    return checkoutRef.current.id;
  }

  async function pay(simulate: 'success' | 'fail') {
    const seatIds = mine.map((s) => s.id);
    setPaying(true);
    setPayError(null);
    setPromoError(null);
    try {
      const booking = await api<Booking>('POST', `/events/${id}/checkout`, {
        checkoutId: checkoutIdFor(seatIds),
        seatIds,
        promoCode: promo.trim() || undefined,
        simulate,
      });
      setSuccess(booking);
      setShowPay(false);
      setPromo('');
      checkoutRef.current = null;
      loadSeats();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.details?.snapshot) applySnapshot(e.details.snapshot);
      if (e.code === 'LOCK_EXPIRED') {
        const ids: string[] = e.details?.seatIds ?? [];
        const names = seats.filter((s) => ids.includes(s.id)).map(seatLabel).join(', ');
        setPayError(`Your hold expired on ${names || 'some seats'}. Your other seats are still selected.`);
      } else if (e.code === 'PAYMENT_FAILED') {
        setPayError('Payment failed, your seats are still held. You can try again.');
      } else if (e.code === 'PROMO_INVALID' || e.code === 'PROMO_EXHAUSTED') {
        setPromoError(e.message);
        setShowPay(false);
      } else if (e.code === 'EVENT_CLOSED') {
        setBookable(false);
        setPayError(e.message);
      } else {
        setPayError(e.code === 'NETWORK_ERROR' ? 'Network error. Try again.' : e.message);
      }
    } finally {
      setPaying(false);
    }
  }

  if (loading) return <p className="muted">Loading…</p>;
  if (!event) return <p className="error">{loadError ?? 'Event not found'}</p>;

  if (success) {
    return (
      <div className="card narrow">
        <h1>🎉 Booking confirmed</h1>
        <p>
          {event.title} · {dateTime(event.startsAt)}
        </p>
        <p>
          Paid <strong>{money(success.totalPaid)}</strong>
          {success.discount > 0 && ` (saved ${money(success.discount)} with ${success.promoCode})`}
        </p>
        <h3>Your tickets</h3>
        <ul className="tickets">
          {success.tickets.map((t) => (
            <li key={t.id}>
              <code className="ticket-code">{t.ticketCode}</code> Seat {seatLabel(t)} ({t.tier})
            </li>
          ))}
        </ul>
        <p>
          <Link to="/my/bookings">Go to My Bookings</Link> ·{' '}
          <button className="link" onClick={() => setSuccess(null)}>
            Back to the seat map
          </button>
        </p>
      </div>
    );
  }

  const rows = [...new Set(seats.map((s) => s.row))];

  return (
    <div className="event-layout">
      <section>
        <h1>{event.title}</h1>
        <p className="muted">
          {event.venue} · {dateTime(event.startsAt)}
        </p>
        {!bookable && (
          <p className="notice">
            {event.cancelled ? 'This event was cancelled.' : 'This event is not open for booking.'} The seat map is read-only.
          </p>
        )}
        {loadError && <p className="error">{loadError}</p>}

        <div className="legend">
          <span>
            <i className="seat-dot vip" /> VIP {money(event.vipPrice)}
          </span>
          <span>
            <i className="seat-dot regular" /> Regular {money(event.regularPrice)}
          </span>
          <span>
            <i className="seat-dot mine" /> Yours
          </span>
          <span>
            <i className="seat-dot taken" /> Taken
          </span>
        </div>

        <div className="stage">STAGE</div>
        <div className={`seat-map ${bookable ? '' : 'readonly'}`}>
          {rows.map((row) => (
            <div className="seat-row" key={row}>
              <span className="row-label">{row}</span>
              {seats
                .filter((s) => s.row === row)
                .map((s) => (
                  <button
                    key={s.id}
                    className={`seat ${s.tier.toLowerCase()} ${s.client}`}
                    title={`${seatLabel(s)} · ${s.tier} · ${money(priceOf(s))} · ${s.client}`}
                    aria-label={`Seat ${seatLabel(s)} ${s.client}`}
                    data-seat={seatLabel(s)}
                    data-state={s.client}
                    onClick={() => onSeatClick(s)}
                  >
                    {s.number}
                  </button>
                ))}
            </div>
          ))}
        </div>
      </section>

      <aside className="card selection">
        <h2>Your selection</h2>
        {mine.length === 0 ? (
          <p className="muted">{user ? 'Click a free seat to hold it for 10 minutes.' : 'Log in to pick seats.'}</p>
        ) : (
          <>
            {remaining !== null && (
              <p className="countdown">
                Complete payment within <strong>{mmss(remaining)}</strong>
              </p>
            )}
            <ul className="selected">
              {mine.map((s) => (
                <li key={s.id}>
                  Seat {seatLabel(s)} <span className="muted">{s.tier}</span>
                  <span>{money(priceOf(s))}</span>
                </li>
              ))}
            </ul>
            <p className="total">
              Subtotal <strong>{money(subtotal)}</strong>
            </p>
            <label>
              Promo code
              <input
                value={promo}
                onChange={(e) => {
                  setPromo(e.target.value);
                  setPromoError(null);
                }}
                placeholder="e.g. WELCOME10"
              />
            </label>
            {promoError && <p className="error">{promoError}</p>}
            {payError && !showPay && <p className="error">{payError}</p>}
            <button disabled={!bookable} onClick={() => {
                setPayError(null);
                setShowPay(true);
              }}>
              Pay
            </button>
          </>
        )}
      </aside>

      {showPay && (
        <div className="modal-backdrop">
          <div className="modal card">
            <h2>Fake payment</h2>
            <p>
              {mine.length} seat(s), subtotal {money(subtotal)}
              {promo.trim() && ` · promo ${promo.trim().toUpperCase()} applied at checkout`}
            </p>
            {payError && <p className="error">{payError}</p>}
            <div className="row-buttons">
              <button disabled={paying || mine.length === 0} onClick={() => pay('success')}>
                {paying ? 'Paying…' : 'Pay'}
              </button>
              <button className="secondary" disabled={paying || mine.length === 0} onClick={() => pay('fail')}>
                Simulate failure
              </button>
              <button className="link" disabled={paying} onClick={() => setShowPay(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      <Toast message={toast} />
    </div>
  );
}
