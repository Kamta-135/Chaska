// Route + console smoke test. Usage: node e2e/smoke.mjs   (needs the API on :8000 and the web app on :3000)
import { chromium } from "playwright";
import fs from "node:fs";

const WEB = process.env.WEB_URL || "http://localhost:3000";
const API = process.env.API_URL || "http://localhost:8000/api/v1";
const EXE = process.env.CHROMIUM_PATH || undefined;
const OUT = process.env.SHOTS_DIR || "e2e/screens";
fs.mkdirSync(OUT, { recursive: true });

const ROLES = {
  customer: { email: "customer@chaska.demo", routes: ["/home", "/restaurants", "/search?q=paneer", "/categories", "/offers", "/cart", "/favorites", "/orders", "/foodcoins", "/food-passport", "/group-order", "/payments", "/addresses", "/profile", "/settings", "/notifications", "/help", "/ai-assistant"] },
  restaurant: { email: "restaurant@chaska.demo", routes: ["/restaurant/dashboard", "/restaurant/dashboard/orders", "/restaurant/dashboard/menu", "/restaurant/dashboard/inventory", "/restaurant/dashboard/offers", "/restaurant/dashboard/analytics", "/restaurant/dashboard/reviews", "/restaurant/dashboard/customers", "/restaurant/dashboard/staff", "/restaurant/dashboard/profile", "/restaurant/dashboard/settings", "/restaurant/dashboard/support", "/restaurant/dashboard/notifications"] },
  delivery: { email: "delivery@chaska.demo", routes: ["/delivery", "/delivery/requests", "/delivery/active", "/delivery/history", "/delivery/earnings", "/delivery/profile", "/delivery/help", "/delivery/notifications"] },
  admin: { email: "admin@chaska.demo", routes: ["/admin", "/admin/orders", "/admin/restaurants", "/admin/partners", "/admin/users", "/admin/payments", "/admin/refunds", "/admin/payouts", "/admin/coupons", "/admin/offers", "/admin/reviews", "/admin/support", "/admin/disputes", "/admin/analytics", "/admin/foodcoins", "/admin/broadcast", "/admin/audit", "/admin/settings", "/admin/notifications"] },
};
const PUBLIC = ["/", "/login", "/signup", "/offline"];
const FILES = ["/robots.txt", "/sitemap.xml", "/manifest.webmanifest", "/icon.svg"];

async function token(email) {
  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "Demo@1234" }) });
  if (!r.ok) throw new Error(`login ${email}: ${r.status} ${await r.text()}`);
  return (await r.json()).access_token;
}

const browser = await chromium.launch({ executablePath: EXE, args: ["--no-sandbox"] });
const problems = [];
let visited = 0;

async function visit(page, role, route) {
  const errs = [];
  const onConsole = (m) => { if (["error", "warning"].includes(m.type()) && !/favicon|Download the React DevTools/.test(m.text())) errs.push(`${m.type()}: ${m.text().slice(0, 300)}`); };
  const onPageErr = (e) => errs.push(`pageerror: ${e.message.slice(0, 300)}`);
  const onResp = (r) => { const u = r.url(); if (u.startsWith(API) && r.status() >= 500) errs.push(`HTTP ${r.status()} ${u}`); if (u.startsWith(API) && r.status() === 404 && !/tracking|\/me\/(live|active)/.test(u)) errs.push(`HTTP 404 ${u}`); };
  page.on("console", onConsole); page.on("pageerror", onPageErr); page.on("response", onResp);
  const resp = await page.goto(WEB + route, { waitUntil: "networkidle", timeout: 45000 }).catch((e) => { errs.push("nav: " + e.message.slice(0, 200)); return null; });
  await page.waitForTimeout(400);
  if (resp && resp.status() >= 400) errs.push(`page HTTP ${resp.status()}`);
  const text = (await page.locator("body").innerText().catch(() => "")) || "";
  if (/Application error|Something went wrong|Unhandled Runtime Error|This page could not be found/i.test(text) ) errs.push("error UI shown: " + text.slice(0, 120).replace(/\s+/g, " "));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => 0);
  if (overflow > 2) errs.push(`horizontal overflow ${overflow}px`);
  await page.screenshot({ path: `${OUT}/${role}-${route.replace(/[^a-z0-9]+/gi, "_") || "root"}.png` }).catch(() => {});
  page.off("console", onConsole); page.off("pageerror", onPageErr); page.off("response", onResp);
  visited++;
  if (errs.length) problems.push({ role, route, errs });
}

for (const viewport of [{ width: 1366, height: 850, tag: "desktop" }, { width: 390, height: 800, tag: "mobile" }]) {
  const anon = await browser.newContext({ viewport });
  const ap = await anon.newPage();
  for (const r of PUBLIC) await visit(ap, `${viewport.tag}-public`, r);
  if (viewport.tag === "desktop") for (const f of FILES) { const r = await fetch(WEB + f); visited++; if (!r.ok) problems.push({ role: "files", route: f, errs: [`HTTP ${r.status}`] }); }
  await anon.close();
  for (const [role, cfg] of Object.entries(ROLES)) {
    const tok = await token(cfg.email);
    const ctx = await browser.newContext({ viewport });
    await ctx.addInitScript(([k, t]) => { try { localStorage.setItem(k, t); } catch {} }, [process.env.TOKEN_KEY || "chaska.token", tok]);
    const page = await ctx.newPage();
    for (const r of cfg.routes) await visit(page, `${viewport.tag}-${role}`, r);
    await ctx.close();
  }
}
await browser.close();
console.log(`visited ${visited} pages`);
if (problems.length) { console.log(JSON.stringify(problems, null, 1)); process.exit(1); }
console.log("no console errors, failed API calls or layout overflow");
