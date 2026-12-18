import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, type EventDto } from '../api';
import { dateTime, money } from '../format';

function toPaisa(taka: string): number {
  return Math.round(Number(taka) * 100);
}

export default function Organizer() {
  const [events, setEvents] = useState<EventDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [reportVersion, setReportVersion] = useState(0);

  const load = useCallback(() => {
    api<EventDto[]>('GET', '/organizer/events')
      .then((list) => {
        setEvents(list);
        setSelected((cur) => cur ?? list[0]?.id ?? null);
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  async function cancelEvent(e: EventDto) {
    const ok = window.confirm(
      `Cancel "${e.title}"?\n\nEvery customer with a confirmed booking gets 100% of what they paid back. This cannot be undone.`,
    );
    if (!ok) return;
    try {
      const res = await api<{ refundedBookings: number; refundedAmount: number }>('POST', `/organizer/events/${e.id}/cancel`);
      window.alert(`Event cancelled. Refunded ${res.refundedBookings} booking(s), ${money(res.refundedAmount)} in total.`);
    } catch (err) {
      window.alert(err instanceof ApiError ? err.message : 'Cancel failed');
    }
    load();
    setReportVersion((v) => v + 1);
  }

  if (error) return <p className="error">{error}</p>;
  if (!events) return <p className="muted">Loading…</p>;
  const current = events.find((e) => e.id === selected) ?? null;

  return (
    <>
      <h1>Organizer</h1>
      <div className="organizer-layout">
        <section>
          <h2>Your events</h2>
          {events.length === 0 && <p className="muted">No events yet.</p>}
          <ul className="event-list">
            {events.map((e) => (
              <li key={e.id} className={e.id === selected ? 'active' : ''}>
                <button className="link" onClick={() => setSelected(e.id)}>
                  {e.title}
                </button>
                <span className="muted"> {dateTime(e.startsAt)}</span>{' '}
                {e.cancelled ? <span className="badge red">CANCELLED</span> : e.bookable ? <span className="badge green">On sale</span> : <span className="badge">Closed</span>}
              </li>
            ))}
          </ul>
          <CreateEventForm
            onCreated={(id) => {
              setSelected(id);
              load();
            }}
          />
        </section>

        <section>
          {current ? (
            <div className="card">
              <h2>{current.title}</h2>
              <p className="muted">
                {current.venue} · {dateTime(current.startsAt)} · <Link to={`/events/${current.id}`}>Seat map</Link>
              </p>
              {current.status === 'PUBLISHED' && current.bookable && (
                <button className="danger" onClick={() => cancelEvent(current)}>
                  Cancel event (refund everyone 100%)
                </button>
              )}
              <Report eventId={current.id} key={`report-${current.id}-${reportVersion}`} />
              <AddPromoForm eventId={current.id} key={`promo-${current.id}`} />
            </div>
          ) : (
            <p className="muted">Select or create an event.</p>
          )}
        </section>
      </div>
    </>
  );
}

function CreateEventForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [f, setF] = useState({
    title: '',
    venue: '',
    startsAt: '',
    vipPrice: '2000',
    regularPrice: '800',
    rows: '10',
    seatsPerRow: '10',
    vipRows: '2',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!f.title.trim() || !f.venue.trim() || !f.startsAt) return setError('Title, venue and start time are required.');
    setBusy(true);
    try {
      const created = await api<EventDto>('POST', '/organizer/events', {
        title: f.title.trim(),
        venue: f.venue.trim(),
        startsAt: new Date(f.startsAt).toISOString(), // the browser's local time -> UTC ISO; the server checks it is in the future
        vipPrice: toPaisa(f.vipPrice),
        regularPrice: toPaisa(f.regularPrice),
        rows: Number(f.rows),
        seatsPerRow: Number(f.seatsPerRow),
        vipRows: Number(f.vipRows),
      });
      setF({ ...f, title: '', venue: '', startsAt: '' });
      onCreated(created.id);
    } catch (err) {
      if (err instanceof ApiError && Array.isArray(err.details)) {
        setError(err.details.map((d: any) => `${d.path}: ${d.message}`).join('; '));
      } else setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={submit} noValidate>
      <h3>Create event</h3>
      <label>
        Title <input value={f.title} onChange={set('title')} />
      </label>
      <label>
        Venue <input value={f.venue} onChange={set('venue')} />
      </label>
      <label>
        Starts at <input type="datetime-local" value={f.startsAt} onChange={set('startsAt')} />
      </label>
      <div className="form-row">
        <label>
          VIP price (৳) <input type="number" min="1" value={f.vipPrice} onChange={set('vipPrice')} />
        </label>
        <label>
          Regular price (৳) <input type="number" min="1" value={f.regularPrice} onChange={set('regularPrice')} />
        </label>
      </div>
      <div className="form-row">
        <label>
          Rows (max 26) <input type="number" min="1" max="26" value={f.rows} onChange={set('rows')} />
        </label>
        <label>
          Seats per row (max 30) <input type="number" min="1" max="30" value={f.seatsPerRow} onChange={set('seatsPerRow')} />
        </label>
        <label>
          VIP rows <input type="number" min="0" value={f.vipRows} onChange={set('vipRows')} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? 'Creating…' : 'Create event'}
      </button>
    </form>
  );
}

function AddPromoForm({ eventId }: { eventId: string }) {
  const [code, setCode] = useState('');
  const [type, setType] = useState<'PERCENT' | 'FIXED'>('PERCENT');
  const [value, setValue] = useState('10');
  const [maxUses, setMaxUses] = useState('100');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const p = await api<{ code: string }>('POST', `/organizer/events/${eventId}/promos`, {
        code: code.trim(),
        type,
        value: type === 'FIXED' ? toPaisa(value) : Number(value),
        maxUses: Number(maxUses),
      });
      setMsg({ ok: true, text: `Promo ${p.code} added.` });
      setCode('');
    } catch (err) {
      const text =
        err instanceof ApiError && Array.isArray(err.details)
          ? err.details.map((d: any) => `${d.path}: ${d.message}`).join('; ')
          : err instanceof Error
            ? err.message
            : 'Failed';
      setMsg({ ok: false, text });
    }
  }

  return (
    <form onSubmit={submit} className="promo-form" noValidate>
      <h3>Add promo code</h3>
      <div className="form-row">
        <label>
          Code <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="SPRING20" />
        </label>
        <label>
          Type
          <select value={type} onChange={(e) => setType(e.target.value as 'PERCENT' | 'FIXED')}>
            <option value="PERCENT">Percent</option>
            <option value="FIXED">Fixed (৳)</option>
          </select>
        </label>
        <label>
          {type === 'PERCENT' ? 'Percent (1–100)' : 'Amount (৳)'}
          <input type="number" min="1" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <label>
          Max uses <input type="number" min="1" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
        </label>
      </div>
      {msg && <p className={msg.ok ? 'success' : 'error'}>{msg.text}</p>}
      <button type="submit">Add promo</button>
    </form>
  );
}

type ReportDto = {
  tiers: { tier: string; total: number; sold: number; lockedNow: number; onRefundHold: number; availableNow: number }[];
  money: {
    bookings: number;
    confirmedBookings: number;
    refundedBookings: number;
    gross: number;
    discounts: number;
    totalPaid: number;
    refunded: number;
    kept: number;
    platformFee: number;
    organizerPayout: number;
  };
};

function Report({ eventId }: { eventId: string }) {
  const [report, setReport] = useState<ReportDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<ReportDto>('GET', `/organizer/events/${eventId}/report`)
      .then(setReport)
      .catch((e) => setError(e.message));
  }, [eventId]);
  useEffect(load, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!report) return <p className="muted">Loading report…</p>;
  const m = report.money;
  const sold = report.tiers.reduce((n, t) => n + t.sold, 0);

  return (
    <div className="report">
      <h3>
        Report <button className="link" onClick={load}>refresh</button>
      </h3>
      <p>
        Tickets sold: <strong>{sold}</strong> · {m.bookings} booking(s) ({m.confirmedBookings} confirmed, {m.refundedBookings} refunded)
      </p>
      <table className="report-table">
        <thead>
          <tr>
            <th>Tier</th>
            <th className="num">Seats</th>
            <th className="num">Sold</th>
            <th className="num">Locked now</th>
            <th className="num">Refund hold</th>
            <th className="num">Available</th>
          </tr>
        </thead>
        <tbody>
          {report.tiers.map((t) => (
            <tr key={t.tier}>
              <td>{t.tier}</td>
              <td className="num">{t.total}</td>
              <td className="num">{t.sold}</td>
              <td className="num">{t.lockedNow}</td>
              <td className="num">{t.onRefundHold}</td>
              <td className="num">{t.availableNow}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="report-table money-table">
        <tbody>
          <tr><td>Gross (list prices)</td><td className="num">{money(m.gross)}</td></tr>
          <tr><td>Discounts</td><td className="num">−{money(m.discounts)}</td></tr>
          <tr><td>Total paid</td><td className="num">{money(m.totalPaid)}</td></tr>
          <tr><td>Refunded</td><td className="num">−{money(m.refunded)}</td></tr>
          <tr><td>Kept</td><td className="num">{money(m.kept)}</td></tr>
          <tr><td>Platform fee (10%)</td><td className="num">−{money(m.platformFee)}</td></tr>
          <tr><td><strong>Your payout</strong></td><td className="num"><strong>{money(m.organizerPayout)}</strong></td></tr>
        </tbody>
      </table>
    </div>
  );
}
