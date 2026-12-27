import { API_INTERNAL_URL, API_URL, TOKEN_KEY } from "./config";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: any;
  constructor(status: number, code: string, message: string, details?: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
  /** field → message map for 422 validation errors */
  get fields(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of this.details?.fields ?? []) out[String(f.field).split(".").pop() || f.field] = f.message;
    return out;
  }
}

export const tokenStore = {
  get(): string | null {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(t: string | null) {
    try {
      if (t) window.localStorage.setItem(TOKEN_KEY, t);
      else window.localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* private mode – session lives in memory only */
    }
  },
};

type Query = Record<string, string | number | boolean | null | undefined | (string | number)[]>;
export function qs(params?: Query): string {
  if (!params) return "";
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "" || v === false) continue;
    if (Array.isArray(v)) v.forEach((x) => u.append(k, String(x)));
    else u.set(k, String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : "";
}

let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: (() => void) | null) => {
  onUnauthorized = fn;
};

const NAIVE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/;
/** The API stores UTC without a zone suffix; mark those timestamps as UTC so every browser timezone renders them correctly. */
export function parseJson<T = any>(text: string): T {
  return JSON.parse(text, (_k, v) => (typeof v === "string" && NAIVE_ISO.test(v) ? `${v}Z` : v)) as T;
}

async function request<T>(method: string, path: string, opts: { body?: unknown; query?: Query; form?: FormData; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<T> {
  const url = `${API_URL}${path}${qs(opts.query)}`;
  const headers: Record<string, string> = { Accept: "application/json", ...(opts.headers || {}) };
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(url, { method, headers, body, signal: opts.signal, cache: "no-store" });
  } catch (e: any) {
    if (e?.name === "AbortError") throw e;
    throw new ApiError(0, "network_error", "Can't reach Chaska right now. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  let data: any = null;
  const text = await res.text();
  if (text) {
    try {
      data = parseJson(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const err = data?.error;
    if (res.status === 401 && token && err?.code !== "invalid_credentials") onUnauthorized?.();
    throw new ApiError(res.status, err?.code || "error", err?.message || (res.status >= 500 ? "Something went wrong on our side. Please try again." : "Request failed."), err?.details);
  }
  return data as T;
}

export const api = {
  get: <T = any>(path: string, query?: Query, signal?: AbortSignal) => request<T>("GET", path, { query, signal }),
  post: <T = any>(path: string, body?: unknown, query?: Query, headers?: Record<string, string>) => request<T>("POST", path, { body: body ?? {}, query, headers }),
  put: <T = any>(path: string, body?: unknown, query?: Query) => request<T>("PUT", path, { body: body ?? {}, query }),
  patch: <T = any>(path: string, body?: unknown, query?: Query) => request<T>("PATCH", path, { body: body ?? {}, query }),
  del: <T = any>(path: string, query?: Query) => request<T>("DELETE", path, { query }),
  upload: <T = any>(path: string, form: FormData) => request<T>("POST", path, { form }),
};

/** Server-side fetch for SEO metadata / initial data (no auth, short cache). Never throws. */
export async function serverGet<T = any>(path: string, query?: Query, revalidate = 60): Promise<T | null> {
  try {
    const res = await fetch(`${API_INTERNAL_URL}${path}${qs(query)}`, { next: { revalidate }, headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    return parseJson<T>(await res.text());
  } catch {
    return null;
  }
}

export function errMsg(e: unknown, fallback = "Something went wrong. Please try again."): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.name !== "AbortError") return e.message || fallback;
  return fallback;
}

/**
 * Open an auth-protected file (e.g. a restaurant's compliance document) in a new tab.
 * The bearer token can't be sent by a plain link, so the file is fetched as a blob and shown from an object URL.
 * The tab is opened synchronously (inside the click handler) so popup blockers allow it.
 */
export async function openPrivateFile(path: string): Promise<void> {
  const win = window.open("", "_blank");
  if (win) {
    win.opener = null;
    win.document.title = "Opening document…";
  }
  try {
    const token = tokenStore.get();
    const res = await fetch(`${API_URL}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store" });
    if (!res.ok) {
      let msg = "Couldn't open this document.";
      try { msg = (await res.json())?.error?.message || msg; } catch { /* not json */ }
      throw new ApiError(res.status, "file_error", msg);
    }
    const url = URL.createObjectURL(await res.blob());
    if (win) win.location.href = url;
    else window.location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (e) {
    win?.close();
    throw e;
  }
}
