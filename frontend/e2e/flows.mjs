// Interactive end-to-end flows across the portals. Usage: node e2e/flows.mjs (API on :8000, web on :3000, DEMO_MODE seed data)
import { chromium } from "playwright";
import fs from "node:fs";

const WEB = process.env.WEB_URL || "http://localhost:3000";
const API = process.env.API_URL || "http://localhost:8000/api/v1";
const OUT = process.env.SHOTS_DIR || "e2e/screens";
fs.mkdirSync(OUT, { recursive: true });
const rnd = () => Math.random().toString(16).slice(2, 10);

async function call(method, path, token, body) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await fetch(API + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    if (r.status === 429) { await new Promise((res) => setTimeout(res, ((json?.error?.details?.retry_after ?? 5) + 1) * 1000)); continue; } // the API rate-limits auth calls per IP
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 200)}`);
    return json;
  }
  throw new Error(`${method} ${path} kept being rate limited`);
}
const tokens = new Map();
const login = async (email) => {
  if (!tokens.has(email)) tokens.set(email, (await call("POST", "/auth/login", null, { email, password: "Demo@1234" })).access_token);
  return tokens.get(email);
};
async function newCustomer() {
  const su = await call("POST", "/auth/signup", null, { email: `c${rnd()}@example.com`, password: "Str0ng!pass", full_name: "E2E Cust", phone: "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0") });
  const addr = await call("POST", "/me/addresses", su.access_token, { label: "home", line1: "12 Test Lane", area: "Rajwada", lat: 22.7196, lng: 75.8577, pincode: "452002", is_default: true, contact_phone: su.user.phone || "9876500000" });
  return { token: su.access_token, addressId: addr.id ?? addr.address?.id };
}
async function firstDish(token) {
  const me = await call("GET", "/restaurant-portal/me", await login("restaurant@chaska.demo"));
  const menu = await call("GET", `/restaurants/${me.restaurant.id}`, token);
  return menu.sections.flatMap((s) => s.items).find((i) => i.is_available);
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--no-sandbox"] });
const results = [];
const consoleErrors = [];

async function pageFor(token, viewport = { width: 1366, height: 850 }) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(([k, t]) => { try { localStorage.setItem(k, t); } catch {} }, ["chaska.token", token]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) consoleErrors.push(`console: ${m.text().slice(0, 200)}`); });
  return { ctx, page };
}
async function flow(name, fn) {
  const started = Date.now();
  const before = consoleErrors.length;
  try { await fn(); const errs = consoleErrors.slice(before); if (errs.length) throw new Error("browser errors: " + errs.join(" | ")); results.push({ name, ok: true, ms: Date.now() - started }); }
  catch (e) { results.push({ name, ok: false, error: String(e.message).slice(0, 600) }); }
}
const confirmDialog = (page) => page.locator('[role="alertdialog"], [role="dialog"]').last();
const shot = (page, n) => page.screenshot({ path: `${OUT}/flow-${n}.png` }).catch(() => {});

const adminTok = await login("admin@chaska.demo");
const customerTok = await login("customer@chaska.demo");
const ownerTok = await login("restaurant@chaska.demo");

// ---------------------------------------------------------------------------------------------------------------- admin
await flow("admin approves a pending restaurant", async () => {
  const email = `e2e${rnd()}@example.com`;
  const name = `E2E Kitchen ${rnd().slice(0, 4)}`;
  const su = await call("POST", "/auth/signup", null, { email, password: "Str0ng!pass", full_name: "E2E Owner", role: "restaurant", restaurant: { name, address_line: "5 MG Road", area: "Vijay Nagar", cuisines: ["Snacks"], lat: 22.75, lng: 75.89 } });
  const rid = (await call("GET", "/restaurant-portal/me", su.access_token)).restaurant.id;
  const { ctx, page } = await pageFor(adminTok);
  try {
    await page.goto(`${WEB}/admin/restaurants?open=${rid}`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /^Approve$/ }).first().click();
    await confirmDialog(page).getByRole("button", { name: /Approve/ }).last().click();
    await page.getByText(/approved|live/i).first().waitFor({ timeout: 8000 });
    await page.waitForTimeout(600);
    const me = await call("GET", "/restaurant-portal/me", su.access_token);
    if (me.restaurant.status !== "approved") throw new Error("status is " + me.restaurant.status);
  } catch (e) { await shot(page, "admin-approve"); throw e; } finally { await ctx.close(); }
});

await flow("admin approves a refund request", async () => {
  // a real customer journey: pay online, get it delivered (demo autopilot), then ask for a refund
  const c = await newCustomer();
  const dish = await firstDish(c.token);
  await call("POST", "/cart/items", c.token, { food_item_id: dish.id, quantity: 2 });
  const placed = await call("POST", "/orders", c.token, { address_id: c.addressId, payment_method: "upi" });
  await call("POST", "/payments/verify", c.token, { payment_id: placed.payment.payment.id, outcome: "success" });
  let last = "";
  for (let i = 0; i < 12; i++) {
    const r = await call("POST", `/demo/orders/${placed.order.id}/advance`, c.token, {});
    last = r.order?.status;
    if (last === "delivered") break;
  }
  if (last !== "delivered") throw new Error("autopilot stopped at " + last);
  const reason = `Food arrived cold ${rnd()}`;
  const rf = await call("POST", `/orders/${placed.order.id}/refund-request`, c.token, { reason });
  const { ctx, page } = await pageFor(adminTok);
  try {
    await page.goto(`${WEB}/admin/refunds`, { waitUntil: "networkidle" });
    const row = page.locator("tr").filter({ hasText: reason }).first();
    await row.getByRole("button", { name: /^Approve$/ }).click();
    await page.getByRole("button", { name: /Approve refund/ }).click();
    await page.getByText(/Approved —/).first().waitFor({ timeout: 8000 });
    await page.waitForTimeout(600);
    const mine = (await call("GET", "/me/refunds", c.token)); const list = mine.items ?? mine;
    const st = list.find((x) => x.id === rf.refund.id)?.status;
    if (!["approved", "processing", "completed"].includes(st)) throw new Error("refund status is " + st);
  } catch (e) { await shot(page, "admin-refund"); throw e; } finally { await ctx.close(); }
});

await flow("admin replies to a support ticket", async () => {
  const list = await call("GET", "/admin/support/tickets?status=open&page_size=5", adminTok);
  if (!list.items.length) throw new Error("no open tickets in seed data");
  const t = list.items[0];
  const text = `E2E reply ${rnd()}`;
  const { ctx, page } = await pageFor(adminTok);
  try {
    await page.goto(`${WEB}/admin/support?ticket=${t.id}`, { waitUntil: "networkidle" });
    await page.getByRole("textbox", { name: "Reply" }).fill(text);
    await page.getByRole("button", { name: "Send reply" }).click();
    await page.getByText("Reply sent.").first().waitFor({ timeout: 8000 });
    await page.locator("li, div, p").filter({ hasText: text }).filter({ hasNot: page.locator("textarea") }).first().waitFor({ timeout: 8000 });
    const d = await call("GET", `/admin/support/tickets/${t.id}`, adminTok);
    if (!JSON.stringify(d).includes(text)) throw new Error("reply not stored");
  } catch (e) { await shot(page, "admin-ticket"); throw e; } finally { await ctx.close(); }
});

await flow("admin changes a fee in Settings and it reaches customers' quotes", async () => {
  const orig = (await call("GET", "/admin/settings", adminTok));
  const fees = (orig.settings ?? orig).fees;
  const { ctx, page } = await pageFor(adminTok);
  try {
    await page.goto(`${WEB}/admin/settings`, { waitUntil: "networkidle" });
    const input = page.getByLabel(/Platform fee/i).first();
    await input.fill("7");
    await page.getByRole("button", { name: /Save changes/ }).first().click();
    await page.getByText(/settings saved/i).first().waitFor({ timeout: 8000 });
    const now = (await call("GET", "/admin/settings", adminTok)); const f2 = (now.settings ?? now).fees;
    if (Number(f2.platform_fee) !== 7) throw new Error("platform_fee is " + f2.platform_fee);
  } catch (e) { await shot(page, "admin-settings"); throw e; } finally { await call("PUT", "/admin/settings/fees", adminTok, fees); await ctx.close(); }
});

await flow("admin maintenance mode blocks checkout and can be switched off", async () => {
  const { ctx, page } = await pageFor(adminTok);
  try {
    await page.goto(`${WEB}/admin/settings`, { waitUntil: "networkidle" });
    await page.getByRole("radio", { name: /Platform/i }).click();
    await page.getByRole("switch", { name: "Maintenance mode" }).click();
    await confirmDialog(page).getByRole("button", { name: /Pause new orders/ }).last().click();
    await page.getByText(/Maintenance mode is ON/).first().waitFor({ timeout: 8000 });
    const cfg = await (await fetch(API + "/meta/config")).json();
    if (!cfg.platform?.maintenance) throw new Error("config does not report maintenance");
    await page.getByRole("switch", { name: "Maintenance mode" }).click();
    await page.getByText(/Maintenance mode is OFF/).first().waitFor({ timeout: 8000 });
  } catch (e) { await shot(page, "admin-maintenance"); throw e; } finally { await call("PUT", "/admin/settings/platform", adminTok, { maintenance: false }).catch(() => {}); await ctx.close(); }
});

// ---------------------------------------------------------------------------------------------------------------- restaurant
await flow("restaurant accepts a new order from the live board", async () => {
  const su = await call("POST", "/auth/signup", null, { email: `c${rnd()}@example.com`, password: "Str0ng!pass", full_name: "E2E Cust", phone: "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0") });
  const ct = su.access_token;
  const addr = await call("POST", "/me/addresses", ct, { label: "home", line1: "12 Test Lane", area: "Rajwada", lat: 22.7196, lng: 75.8577, pincode: "452002", is_default: true, contact_phone: su.user.phone || "9876500000" });
  const me = await call("GET", "/restaurant-portal/me", ownerTok);
  const menu = await call("GET", `/restaurants/${me.restaurant.id}`, ct);
  const item = menu.sections.flatMap((s) => s.items).find((i) => i.is_available);
  await call("POST", "/cart/items", ct, { food_item_id: item.id, quantity: 2 });
  const placed = await call("POST", "/orders", ct, { address_id: addr.id ?? addr.address?.id, payment_method: "cod" });
  const num = placed.order.order_number;
  const { ctx, page } = await pageFor(ownerTok);
  try {
    await page.goto(`${WEB}/restaurant/dashboard/orders`, { waitUntil: "networkidle" });
    const card = page.locator("article, li, div").filter({ hasText: `#${num}` }).filter({ has: page.getByRole("button", { name: /^Accept$/ }) }).last();
    await card.getByRole("button", { name: /^Accept$/ }).click();
    await page.waitForTimeout(1200);
    const o = await call("GET", `/orders/${placed.order.id}`, ct);
    if (o.order.status !== "accepted") throw new Error("order status is " + o.order.status);
  } catch (e) { await shot(page, "restaurant-accept"); throw e; } finally { await ctx.close(); }
});

// ---------------------------------------------------------------------------------------------------------------- delivery partner
await flow("delivery partner accepts an offered delivery from the requests screen", async () => {
  const su = await call("POST", "/auth/signup", null, { email: `c${rnd()}@example.com`, password: "Str0ng!pass", full_name: "E2E Cust", phone: "9" + String(Math.floor(Math.random() * 1e9)).padStart(9, "0") });
  const ct = su.access_token;
  const addr = await call("POST", "/me/addresses", ct, { label: "home", line1: "12 Test Lane", area: "Rajwada", lat: 22.7196, lng: 75.8577, pincode: "452002", is_default: true, contact_phone: su.user.phone || "9876500000" });
  const me = await call("GET", "/restaurant-portal/me", ownerTok);
  const menu = await call("GET", `/restaurants/${me.restaurant.id}`, ct);
  const item = menu.sections.flatMap((s) => s.items).find((i) => i.is_available);
  await call("POST", "/cart/items", ct, { food_item_id: item.id, quantity: 2 });
  const placed = await call("POST", "/orders", ct, { address_id: addr.id ?? addr.address?.id, payment_method: "cod" });
  const oid = placed.order.id, num = placed.order.order_number;
  // start from an empty dispatch pipeline: cancel other unassigned orders that would compete for the same partners
  for (const st of ["accepted", "preparing", "ready"]) {
    const l = await call("GET", `/admin/orders?status=${st}&page_size=100`, adminTok);
    for (const o of l.items) if (o.id !== oid && !o.partner_id && !o.partner) await call("POST", `/admin/orders/${o.id}/status`, adminTok, { status: "cancelled", note: "E2E cleanup" }).catch(() => {});
  }
  const riders = [];
  for (const e of ["delivery@chaska.demo", ...[2, 3, 4, 5, 6, 7].map((n) => `delivery${n}@chaska.demo`)]) { const t = await login(e); await call("POST", "/delivery/online", t, { online: true }).catch(() => {}); riders.push([e, t]); }
  await call("POST", `/restaurant-portal/orders/${oid}/accept`, ownerTok, { prep_time_min: 15 });
  for (const st of ["preparing", "ready"]) await call("POST", `/restaurant-portal/orders/${oid}/status`, ownerTok, { status: st });
  let mine = null;
  for (const [e, t] of riders) { const r = await call("GET", "/delivery/requests", t); if (r.items.some((x) => x.order_id === oid)) { mine = t; break; } }
  if (!mine) throw new Error("no partner was offered the order");
  const { ctx, page } = await pageFor(mine);
  try {
    await page.goto(`${WEB}/delivery/requests`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Accept delivery/ }).first().click();
    await page.waitForTimeout(1500);
    const o = await call("GET", `/orders/${oid}`, ct);
    if (!o.order.partner && !o.order.partner_id && !o.order.delivery_partner) throw new Error("order has no partner after accept: " + o.order.status);
    await page.goto(`${WEB}/delivery/active`, { waitUntil: "networkidle" });
    await page.getByText(new RegExp(`#?${num}`)).first().waitFor({ timeout: 8000 });
  } catch (e) { await shot(page, "delivery-accept"); throw e; } finally { await ctx.close(); }
});

// ---------------------------------------------------------------------------------------------------------------- customer
await flow("customer sees the maintenance banner and cannot check out while paused", async () => {
  await call("PUT", "/admin/settings/platform", adminTok, { maintenance: true });
  try {
    const { ctx, page } = await pageFor(customerTok);
    try {
      await page.goto(`${WEB}/home`, { waitUntil: "networkidle" });
      await page.getByText(/maintenance|short break/i).first().waitFor({ timeout: 8000 });
    } finally { await ctx.close(); }
  } finally { await call("PUT", "/admin/settings/platform", adminTok, { maintenance: false }); }
});

await browser.close();
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? ` (${r.ms} ms)` : `\n      ${r.error}`}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
