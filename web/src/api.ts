// The only place that calls fetch.

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message);
  }
}

const TOKEN_KEY = 'token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Network error. Try again.');
  }

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    // Our token is no longer valid: forget it and go to login.
    if (res.status === 401 && token) {
      clearToken();
      const here = window.location.pathname + window.location.search;
      window.location.assign(`/login?next=${encodeURIComponent(here)}`);
    }
    throw new ApiError(res.status, data?.code ?? 'HTTP_ERROR', data?.message ?? `Request failed (${res.status})`, data?.details);
  }
  return data as T;
}

// ---- shared types (mirror the API) ----

export type Role = 'CUSTOMER' | 'ORGANIZER';
export type User = { id: string; name: string; email: string; role: Role };

export type EventDto = {
  id: string;
  title: string;
  venue: string;
  startsAt: string;
  status: 'PUBLISHED' | 'CANCELLED';
  cancelled: boolean;
  cancelledAt: string | null;
  vipPrice: number;
  regularPrice: number;
  bookable: boolean;
};

export type SeatStatus = 'AVAILABLE' | 'LOCKED' | 'LOCKED_BY_ME' | 'SOLD';
export type Seat = {
  id: string;
  row: string;
  number: number;
  tier: 'VIP' | 'REGULAR';
  status: SeatStatus;
  lockedUntil?: string;
};
export type Snapshot = { serverNow: string; bookable: boolean; seats: Seat[] };

export type Ticket = {
  id: string;
  ticketCode: string;
  seatId: string;
  row: string;
  number: number;
  tier: 'VIP' | 'REGULAR';
  price: number;
  status: 'ACTIVE' | 'REFUNDED';
};

export type Booking = {
  id: string;
  event: { id: string; title: string; startsAt: string; status: string };
  status: 'CONFIRMED' | 'REFUNDED';
  subtotal: number;
  discount: number;
  totalPaid: number;
  promoCode: string | null;
  refundAmount: number;
  refundReason: 'USER_CANCELLED' | 'EVENT_CANCELLED' | null;
  refundedAt: string | null;
  createdAt: string;
  cancelDeadline: string;
  cancelRefundIfNow: number | null;
  tickets: Ticket[];
};
