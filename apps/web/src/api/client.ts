import type { ErrorEnvelope, LoginResponse } from '@optiflow/contracts';

export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:4000';

/** Error carrying the server's envelope so screens can show the code, message and request id. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly envelope: Partial<ErrorEnvelope>,
  ) {
    super(envelope.message ?? `Request failed (${status})`);
    this.name = 'ApiError';
  }
  get code() {
    return this.envelope.code;
  }
}

type Listener = (session: LoginResponse | null) => void;

function readCookie(name: string): string | undefined {
  return document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

/**
 * Fetch wrapper. The access token lives only in memory; the refresh token is an HttpOnly cookie
 * the browser sends to /api/v1/auth. On a 401 the client refreshes once (with the CSRF
 * double-submit header) and retries the request.
 */
export class ApiClient {
  private session: LoginResponse | null = null;
  private refreshing: Promise<boolean> | null = null;
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly baseUrl = API_URL,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  get current() {
    return this.session;
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private setSession(s: LoginResponse | null) {
    this.session = s;
    this.listeners.forEach((fn) => fn(s));
  }

  async login(tenant: string, email: string, password: string) {
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tenant, email, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, body);
    this.setSession(body as LoginResponse);
    return body as LoginResponse;
  }

  /** Restores or extends a session from the refresh cookie. Returns false when there is none. */
  refresh(): Promise<boolean> {
    this.refreshing ??= (async () => {
      try {
        const csrf = this.session?.csrfToken ?? readCookie('of_csrf');
        if (!csrf) return false;
        const res = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'x-csrf-token': csrf },
        });
        if (!res.ok) {
          this.setSession(null);
          return false;
        }
        this.setSession((await res.json()) as LoginResponse);
        return true;
      } catch {
        return false;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  async logout() {
    const csrf = this.session?.csrfToken ?? readCookie('of_csrf');
    await this.fetchImpl(`${this.baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: csrf ? { 'x-csrf-token': csrf } : {},
    }).catch(() => undefined);
    this.setSession(null);
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { idempotencyKey?: string; raw?: boolean } = {},
    retried = false,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.session) headers.authorization = `Bearer ${this.session.accessToken}`;
    if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1${path}`, {
      method,
      headers,
      credentials: 'include',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 401 && !retried && (await this.refresh())) {
      return this.request<T>(method, path, body, opts, true);
    }
    if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => ({})));
    if (res.status === 204) return undefined as T;
    return (opts.raw ? await res.text() : await res.json()) as T;
  }

  get<T>(path: string) {
    return this.request<T>('GET', path);
  }
  post<T>(path: string, body?: unknown, opts?: { idempotencyKey?: string }) {
    return this.request<T>('POST', path, body ?? {}, opts);
  }
  patch<T>(path: string, body: unknown) {
    return this.request<T>('PATCH', path, body);
  }
}

export const api = new ApiClient();

/** Random key for idempotent mutations (one per user action, reused on retry). */
export const newIdempotencyKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
