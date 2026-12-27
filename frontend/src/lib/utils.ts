import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { API_ORIGIN } from "./config";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const inr0 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** ₹1,234 (whole rupees) – or ₹1,234.50 when there are paise. */
export function inr(n: number | null | undefined, opts?: { always2?: boolean }) {
  const v = Number(n ?? 0);
  if (opts?.always2) return inr2.format(v);
  return Number.isInteger(Math.round(v * 100) / 100) && Math.abs(v - Math.round(v)) < 0.005 ? inr0.format(Math.round(v)) : inr2.format(v);
}
/** Short Indian-style numbers: 12.5K, 3.2L (lakh), 1.4Cr (crore). Intl's en-IN compact form prints thousands as "T", which reads as trillion. */
export const compact = (n: number) => {
  const a = Math.abs(n);
  const f = (v: number) => String(Math.round(v * 10) / 10);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e7) return `${sign}${f(a / 1e7)}Cr`;
  if (a >= 1e5) return `${sign}${f(a / 1e5)}L`;
  if (a >= 1e3) return `${sign}${f(a / 1e3)}K`;
  return `${sign}${f(a)}`;
};
export const num = (n: number) => new Intl.NumberFormat("en-IN").format(n);

export function formatDate(iso?: string | null, withTime = false) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(+d)) return "—";
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}) });
}
export function formatTime(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(+d) ? "—" : d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}
export function timeAgo(iso?: string | null) {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return formatDate(iso);
}
export function fromNowMinutes(iso?: string | null) {
  if (!iso) return null;
  return Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
}

export const initials = (name?: string | null) =>
  (name || "?").trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";

export function debounce<T extends (...a: any[]) => void>(fn: T, ms: number) {
  let t: ReturnType<typeof setTimeout>;
  return (...a: Parameters<T>) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

/** API returns `/media/...` for locally stored uploads – make it absolute. */
export function mediaUrl(u?: string | null) {
  if (!u) return null;
  if (u.startsWith("http") || u.startsWith("data:") || u.startsWith("blob:")) return u;
  return `${API_ORIGIN}${u.startsWith("/") ? "" : "/"}${u}`;
}

export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
export const humanize = (s?: string | null) => (s ? cap(s.replace(/[_-]+/g, " ")) : "");
export const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function isValidPhone(p: string) {
  const d = p.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(d);
}
export const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

/** Password rule mirrored from the API: 8+ chars, an uppercase letter and a digit. */
export function passwordProblem(p: string): string | null {
  if (p.length < 8) return "Use at least 8 characters.";
  if (p.toLowerCase() === p || !/\d/.test(p)) return "Add an uppercase letter and a number.";
  return null;
}

export function downloadCsv(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  // neutralise spreadsheet formula injection (=, +, -, @ at the start of a text cell)
  const esc = (v: unknown) => `"${(typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v ?? "")).replace(/"/g, '""')}"`;
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Only same-site relative redirects are honoured (prevents open-redirect abuse via ?next=). */
export const safeNext = (n: string | null | undefined) => (n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : null);

const pad2 = (n: number) => String(n).padStart(2, "0");
/** API timestamp (UTC, with Z after parseJson) → value for <input type="datetime-local"> in the viewer's timezone. */
export function toLocalInput(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(+d)) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
/** <input type="datetime-local"> value (viewer's timezone) → naive UTC ISO string, which is what the API stores. Empty → null. */
export function fromLocalInput(v?: string | null) {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(+d) ? null : d.toISOString().slice(0, 19);
}
