// Rimjhim Cafe backend - a Cloudflare Worker.
//
// Serves the app from ./public and stores every list the app keeps in D1, so
// nothing depends on the phone's ~5 MB browser storage any more. Both partners'
// phones read and write the same data.
//
//   POST   /api/login          { login, password }  -> sets the session cookie
//                               (owner: login blank or "owner", password = APP_PIN;
//                                store logins: created by the owner, one store each)
//   POST   /api/logout
//   POST   /api/logout-all                       -> owner: sign every phone out now
//   GET    /api/session                          -> { ok, ai, role, outlet, login, name }
//   POST   /api/password       { old, new }      -> a store login changes its own password
//   GET    /api/users                            -> owner: list store logins
//   POST   /api/users  { login, outlet, name, password? } -> owner: create / update
//   DELETE /api/users/:login                     -> owner: remove
//   GET    /api/data?outlet=&since=              -> { items: { key: { value, rev } }, serverTime }
//   PUT    /api/data/:key?outlet=  { value, baseRev } -> { rev }  (409 + current value on conflict)
//   POST   /api/photos?outlet=  { dataUrl }      -> { url }
//   GET    /api/photos/:id
//   POST   /api/ai  { prompt }                   -> { text }
//   GET    /api/export?outlet=                   -> full JSON download
//   GET    /api/audit?outlet=&limit=             -> owner / partner: who changed what
//   GET    /api/backups?outlet=                  -> owner / partner: daily backups (POST: owner backs up now)
//   GET    /api/backups/:day?outlet=             -> download one day's backup
// Logins have a role (partner / manager / chef / billing / full); see POLICY for what each may see and change.

import Anthropic from "@anthropic-ai/sdk";

const COOKIE = "rj_session";
const CHUNK_CHARS = 400000;            // D1 caps a row at 2 MB; 400k chars stays under it even for 4-byte UTF-8
const MAX_VALUE_CHARS = 40 * 1000000;  // one list; far beyond anything a cafe produces
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS kv (outlet TEXT NOT NULL, key TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0, wid TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (outlet, key))",
  "CREATE TABLE IF NOT EXISTS kv_chunks (outlet TEXT NOT NULL, key TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (outlet, key, idx))",
  "CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, outlet TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL, created_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS login_fails (ip TEXT NOT NULL, ts INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS users (login TEXT PRIMARY KEY, outlet TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', salt TEXT NOT NULL, hash TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, outlet TEXT NOT NULL, key TEXT NOT NULL, who TEXT NOT NULL, access TEXT NOT NULL, added INTEGER NOT NULL DEFAULT 0, changed INTEGER NOT NULL DEFAULT 0, removed INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS audit_ts ON audit (outlet, ts)",
  "CREATE TABLE IF NOT EXISTS backups (outlet TEXT NOT NULL, day TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (outlet, day, idx))",
  "CREATE INDEX IF NOT EXISTS kv_updated ON kv (outlet, updated_at)",
  "CREATE INDEX IF NOT EXISTS login_fails_ip ON login_fails (ip, ts)",
  "CREATE TABLE IF NOT EXISTS cust_codes (outlet TEXT NOT NULL, customer_id TEXT NOT NULL, phone TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (outlet, customer_id))",
  "CREATE INDEX IF NOT EXISTS cust_codes_phone ON cust_codes (phone)",
  "CREATE TABLE IF NOT EXISTS owner_devices (id TEXT PRIMARY KEY, hash TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL DEFAULT 0, ip TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '', account TEXT NOT NULL DEFAULT 'owner')",
  "CREATE TABLE IF NOT EXISTS client_errors (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, who TEXT NOT NULL, msg TEXT NOT NULL, src TEXT NOT NULL DEFAULT '', ver TEXT NOT NULL DEFAULT '', view TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '')"
];

let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) {
    schemaReady = env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)))
      // Older databases: add the role column once (SQLite has no "ADD COLUMN IF NOT EXISTS").
      .then(() => env.DB.prepare("ALTER TABLE users ADD COLUMN access TEXT NOT NULL DEFAULT 'full'").run().catch(() => null))
      // Approved phones per account: "owner", or a partner / full login's ID.
      .then(() => env.DB.prepare("ALTER TABLE owner_devices ADD COLUMN account TEXT NOT NULL DEFAULT 'owner'").run().catch(() => null))
      .catch((e) => {
        schemaReady = null;
        throw e;
      });
  }
  return schemaReady;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

function outletOf(url) {
  const o = (url.searchParams.get("outlet") || "rimjhim").trim();
  return /^[a-z0-9_-]{1,40}$/i.test(o) ? o : null;
}

// ---- auth ----
async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
// A phone signs in once a day: its session lasts until the next 4 AM (India time),
// and the server refuses it after that. Tokens are signed with a key that includes APP_PIN, so changing
// the PIN signs everyone out. They also carry a "generation": the owner's "Sign out
// all phones" bumps it, which ends every session at once.
const DAY_START_HOUR = 4, TZ_OFFSET_MIN = 330;
function sessionExpiry(now) {
  const local = new Date(now + TZ_OFFSET_MIN * 60000);
  let exp = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), DAY_START_HOUR) - TZ_OFFSET_MIN * 60000;
  while (exp - now < 2 * 3600000) exp += 24 * 3600000;   // at least 2 hours, so a late-night sign-in isn't cut short
  return exp;
}
async function sessionGen(env) {
  const r = await env.DB.prepare("SELECT v FROM meta WHERE k = 'session_gen'").first();
  return r ? String(r.v) : "1";
}
// Owner: "o.<expiry>.<gen>.<sig>"; store login: "u.<login>.<ver>.<expiry>.<gen>.<sig>".
// A store token also names the login's version, so a new password, a move to another
// store or deleting the login signs that login out everywhere.
// Tokens are signed with a key made from a long random server secret AND the PIN. Signing with the
// PIN alone let anyone holding a cookie (a customer, a counter login) try every 6-digit PIN against
// it offline and recover the owner PIN. The secret is SESSION_SECRET if set, otherwise 32 random
// bytes made once and kept in the database (never exported). Changing the PIN still signs every
// phone out, because the PIN is part of the key.
let signKeyCache = null, signKeyFor = null;
async function signingKey(env) {
  if (signKeyCache && signKeyFor === env.APP_PIN) return signKeyCache;
  let secret = env.SESSION_SECRET ? String(env.SESSION_SECRET) : "";
  if (!secret) {
    let r = await env.DB.prepare("SELECT v FROM meta WHERE k = 'session_secret'").first();
    if (!r) {
      const fresh = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
      await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('session_secret', ?) ON CONFLICT(k) DO NOTHING").bind(fresh).run();
      r = await env.DB.prepare("SELECT v FROM meta WHERE k = 'session_secret'").first();
    }
    secret = String(r.v);
  }
  signKeyCache = await hmacHex(secret, "rimjhim-sign-v3|" + env.APP_PIN);
  signKeyFor = env.APP_PIN;
  return signKeyCache;
}
async function ownerToken(env, exp, gen) {
  return "o." + exp + "." + gen + "." + await hmacHex(await signingKey(env), "rimjhim-owner-v2|" + exp + "|" + gen);
}
async function storeToken(env, login, ver, exp, gen) {
  return "u." + login + "." + ver + "." + exp + "." + gen + "." + await hmacHex(await signingKey(env), "rimjhim-store-v2|" + login + "|" + ver + "|" + exp + "|" + gen);
}
function sessionCookie(req, token, exp) {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  const maxAge = Math.max(0, Math.floor((exp - Date.now()) / 1000));
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
const PBKDF2_ITER = 100000;
function hexOf(buf) { return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
async function hashPassword(password, saltHex) {
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return hexOf(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITER }, key, 256));
}
function newSalt() { return hexOf(crypto.getRandomValues(new Uint8Array(16))); }
function cleanLogin(v) { return String(v || "").trim().toLowerCase(); }
function validLogin(v) { return /^[a-z0-9._-]{3,32}$/.test(v) && v !== "owner" && v !== "admin"; }
function readCookie(req, name) {
  const all = req.headers.get("Cookie") || "";
  for (const part of all.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
// Who is signed in: { role: "owner" } (every store) or { role: "store", outlet, login, name }.
async function whoIs(req, env) {
  const got = readCookie(req, COOKIE);
  if (!got) return null;
  const now = Date.now();
  const o = /^o\.(\d{10,15})\.(\d+)\.[a-f0-9]{64}$/.exec(got);
  if (o) {
    const exp = +o[1];
    if (exp <= now || o[2] !== await sessionGen(env)) return null;
    if (!safeEqual(got, await ownerToken(env, exp, o[2]))) return null;
    return { role: "owner", exp };
  }
  const m = /^u\.([a-z0-9._-]{3,32})\.(\d+)\.(\d{10,15})\.(\d+)\.[a-f0-9]{64}$/.exec(got);
  if (!m) return null;
  const exp = +m[3];
  if (exp <= now || m[4] !== await sessionGen(env)) return null;
  const row = await env.DB.prepare("SELECT login, outlet, name, ver, access FROM users WHERE login = ?").bind(m[1]).first();
  if (!row || String(row.ver) !== m[2]) return null;
  if (!safeEqual(got, await storeToken(env, row.login, row.ver, exp, m[4]))) return null;
  return { role: "store", outlet: row.outlet, login: row.login, name: row.name, access: row.access || "full", exp };
}

// ---- roles and what each can see / change ----
// owner (the PIN) and "partner" and "full" logins see and change everything in their
// stores. manager, chef and billing logins get only what their job needs, decided
// HERE on the server - the app's screens only follow along. A restricted login never
// receives data it may not see, and when it saves a list the server merges: records it
// cannot see are kept exactly as they are, so a staff phone can never wipe them.
const ACCESS_LEVELS = ["partner", "investor", "area", "manager", "chef", "cook", "store", "billing", "waiter", "full"];
// Posts built on a base role (same rules) but limited to the lists their job needs.
//   area   = area / operations manager: manager rules, may be for all stores
//   waiter = takes orders at tables (live orders), sees the menu; no bills, payments or cash
//   cook   = kitchen screen: live orders, menu & stock to read
//   store  = store keeper (central store / store room): stock, purchases, purchase orders, vendors
const COMMON_STAFF_KEYS = ["settings_v1", "staff_v1", "roster_v1", "attendance_v1", "tasks_v1", "checks_v1", "notes_v1", "corrections_v1", "checkins_v1", "partners_v1"];
const POSTS = {
  area:   { base: "manager", keys: null },
  waiter: { base: "billing", keys: COMMON_STAFF_KEYS.concat(["liveorders_v1", "menu_v1", "ingredients_v1", "offers_v1", "customers_v1"]), over: { customers_v1: "r" } },
  cook:   { base: "chef", keys: COMMON_STAFF_KEYS.concat(["liveorders_v1", "menu_v1", "ingredients_v1", "dishlog_v1", "tiffinmenu_v1", "catermenu_v1", "caterorders_v1", "hotelorders_v1"]), over: { menu_v1: "r", ingredients_v1: "r", dishlog_v1: "r", tiffinmenu_v1: "r" } },
  store:  { base: "chef", keys: COMMON_STAFF_KEYS.concat(["ingredients_v1", "purchases_v1", "bills_v1", "vendors_v1", "pos_v1", "stockaudits_v1", "wastage_v1", "prepbatches_v1", "cafeuse_v1", "retail_v1", "menu_v1", "storeitems_v1", "storebuys_v1", "transfers_v1"]), over: { vendors_v1: "rw", menu_v1: "r", prepbatches_v1: "r", storeitems_v1: "r", storebuys_v1: "append" } }
};
function baseRole(acc) { return POSTS[acc] ? POSTS[acc].base : acc; }
const FULL_ACCESS = { owner: true, partner: true, investor: true, full: true };
// Partners and investors SEE everything in their stores but change nothing: only the owner (the master partner)
// alters data. They may send correction requests (corrections_v1), manage their own approved phones and password.
const VIEW_ONLY = { partner: true, investor: true };
function isViewOnly(who) { return !!who && who.role === "store" && !!VIEW_ONLY[accessOf(who)]; }
function viewOnlyMayPost(path) {
  return path === "/api/data/corrections_v1" || path === "/api/devices" || path === "/api/devices/recovery" || path === "/api/password" || path === "/api/logout" || path === "/api/ai";
}
// Pay details are hidden from staff logins.
const PAY_FIELDS = ["salary", "bonus", "bonusNote", "paidLeave", "salaryHistory", "salaryMonths", "houseRent", "foodAllowance", "travelAllowance", "foodBasis", "travelBasis", "allowHistory", "allowMonths", "upi", "rentMode", "rentMonths"];
const STAFF_PUBLIC = ["id", "name", "role", "roles", "defaultShift", "status", "joinDate", "leftDate", "faceAt", "dutyFrom", "dutyTo", "weeklyOff", "login", "scope"];
// What counter staff may see of a purchase: enough for stock levels, never the price or who paid.
const PURCHASE_PUBLIC = ["id", "billId", "date", "vendor", "item", "category", "qty", "unit", "poId", "isDelivery", "purchasedBy", "by"];
const SETTINGS_PRIVATE = ["bankBalance", "bankDate", "bankReviewed"];
// Readable by the manager but only the owner / partners can change them.
const SETTINGS_OWNER = ["poManagerLimit"];
const SETTINGS_PUBLIC = ["shifts", "mealTypes", "mealWeek", "mealBasics", "mealDays", "defaultFloat", "openingCash", "openingCashDate", "fixedExtra", "noteAliases", "paidLeaveDays", "upiId", "upiName", "upiQrPhoto", "maxDiscountPct", "checklists", "stockCoverDays", "stockShelfList", "tables", "tableZones", "zones", "waiterService", "serviceStyle", "multiBill", "customPosts", "parkingOn", "storeOn", "parkingRates", "storeMinMargin", "storeOpening", "parkMealMin", "platforms", "deliveryCharge", "takeawaySrc", "outletType", "tiffinOn", "cateringOn", "hotelsOn", "tiffinCutoff", "billInfo"];
const STAFF_PAY_CATS = ["Staff Salary", "Staff House Rent", "Staff Food Allowance", "Staff Travel Allowance", "Staff Bonus"];
const CASH_MGR_TYPES = ["counter", "atm", "atmheld", "taken", "pass", "bank"];
const CASH_BILL_TYPES = ["counter", "atm", "taken"];
// key -> { manager, chef, billing } rule. No rule = not visible.
const POLICY = {
  sales_v1:          { manager: "rw", billing: "append2" },
  // Billing: only the deliveries of approved purchase orders they receive (no free purchases); prices hidden.
  purchases_v1:      { manager: "rw", chef: "append", billing: "poappend" },
  bills_v1:          { manager: "rw", chef: "append" },
  notes_v1:          { manager: "own", chef: "own", billing: "own" },
  expenses_v1:       { manager: "expenses" },
  vendors_v1:        { manager: "rw", chef: "r" },
  menu_v1:           { manager: "rw", chef: "rw", billing: "r" },
  ingredients_v1:    { manager: "rw", chef: "rw", billing: "r" },
  dishlog_v1:        { manager: "rw", chef: "rw", billing: "append2" },
  // Billing sees stock (read-only): these are needed to work out the levels.
  wastage_v1:        { manager: "rw", chef: "rw", billing: "r" },
  prepbatches_v1:    { manager: "rw", chef: "rw", billing: "r" },
  stockaudits_v1:    { manager: "rw", chef: "rw", billing: "r" },
  cafeuse_v1:        { manager: "rw", chef: "rw", billing: "r" },
  retail_v1:         { manager: "rw", chef: "r", billing: "r" },
  retailsales_v1:    { manager: "rw", billing: "append2" },
  customers_v1:      { manager: "rw", billing: "append" },
  custpayments_v1:   { manager: "rw", billing: "append" },
  offers_v1:         { manager: "rw", billing: "r" },
  creditpayments_v1: { manager: "rw", billing: "append" },
  // Change & refunds: change owed, someone paying change from their own money, extra UPI returned (append only; settled by new records).
  changebook_v1:     { manager: "rw", billing: "append" },
  // Correction requests: anyone asks (append only); the owner answers (done / refused) — only the owner can change them.
  corrections_v1:    { manager: "append", chef: "append", billing: "append" },
  transfers_v1:      { manager: "r", chef: "r", billing: "r" },
  assets_v1:         { manager: "rw", chef: "r" },
  cashdays_v1:       { manager: "rw", billing: "append2" },
  shiftcash_v1:      { manager: "rw", billing: "append2" },
  cashmoves_v1:      { manager: "cashmgr", billing: "cashbill" },
  staff_v1:          { manager: "staff", chef: "staffpub", billing: "staffpub" },
  roster_v1:         { manager: "rw", chef: "r", billing: "r" },
  attendance_v1:     { manager: "rw", chef: "r", billing: "r" },
  // Staff tick off their own tasks and unassigned ones (not tasks given to someone else); nothing else changes.
  tasks_v1:          { manager: "rw", chef: "mytasks", billing: "mytasks" },
  conduct_v1:        { manager: "rw" },
  settings_v1:       { manager: "settings", chef: "settingspub", billing: "settingspub" },
  checks_v1:         { manager: "rw", chef: "append2", billing: "append2" },
  pos_v1:            { manager: "po", chef: "po", billing: "po" },
  liveorders_v1:     { manager: "rw", chef: "rw", billing: "rw" },
  parking_v1:        { manager: "rw", billing: "rw" },
  storeitems_v1:     { manager: "rw", billing: "r" },
  storesales_v1:     { manager: "rw", billing: "append2" },
  storebuys_v1:      { manager: "rw" },
  tiffinplans_v1:    { manager: "rw", chef: "r", billing: "r" },
  tiffinsubs_v1:     { manager: "rw", chef: "r", billing: "rw" },
  tiffinmenu_v1:     { manager: "rw", chef: "rw", billing: "r" },
  tiffinpicks_v1:    { manager: "rw", chef: "r", billing: "rw" },
  catermenu_v1:      { manager: "rw", chef: "r", billing: "r" },
  caterorders_v1:    { manager: "rw", chef: "r", billing: "rw" },
  hotels_v1:         { manager: "rw", chef: "r", billing: "r" },
  hotelorders_v1:    { manager: "rw", chef: "r", billing: "rw" },
  checkins_v1:       { manager: "rw", chef: "r", billing: "r" },
  partners_v1:       { manager: "r", chef: "r", billing: "r" }
  // investments, loans, payroll and anything new: owner / partner / full only.
};
// ---- feature switches: the owner decides which features each role gets ----
// Each feature lists the lists (keys) it needs. A key is withheld from a role only when EVERY
// feature that uses it is off for that role, so turning one feature off never breaks another.
// A feature switched on beyond a role's usual job borrows the rules of the role named in "from".
// Money, salary and backups are for partners only (never managers or staff).
const FEATURES = {
  billing:   { from: "billing", keys: ["sales_v1", "retailsales_v1", "offers_v1", "liveorders_v1", "dishlog_v1", "menu_v1", "ingredients_v1", "retail_v1", "customers_v1", "creditpayments_v1", "custpayments_v1", "cashdays_v1", "checks_v1", "changebook_v1"] },
  kitchen:   { from: "chef", keys: ["liveorders_v1", "dishlog_v1", "prepbatches_v1", "wastage_v1", "menu_v1", "ingredients_v1"] },
  menu:      { from: "chef", keys: ["menu_v1", "ingredients_v1"] },
  stock:     { from: "chef", keys: ["ingredients_v1", "stockaudits_v1", "cafeuse_v1", "retail_v1", "wastage_v1"] },
  purchases: { from: "chef", keys: ["purchases_v1", "bills_v1", "vendors_v1"] },
  orders:    { from: "chef", keys: ["pos_v1", "purchases_v1"] },
  vendors:   { from: "manager", keys: ["vendors_v1"] },
  assets:    { from: "manager", keys: ["assets_v1", "checks_v1"] },
  zones:     { from: "manager", keys: ["checks_v1"] },
  parking:   { from: "billing", keys: ["parking_v1"] },
  store:     { from: "billing", keys: ["storeitems_v1", "storesales_v1", "storebuys_v1"] },
  tiffin:    { from: "billing", keys: ["tiffinplans_v1", "tiffinsubs_v1", "tiffinmenu_v1", "tiffinpicks_v1"] },
  catering:  { from: "billing", keys: ["catermenu_v1", "caterorders_v1"] },
  hotels:    { from: "billing", keys: ["hotels_v1", "hotelorders_v1"] },
  expenses:  { from: "manager", keys: ["expenses_v1"] },
  customers: { from: "manager", keys: ["customers_v1", "custpayments_v1", "creditpayments_v1", "offers_v1"] },
  cash:      { from: "manager", keys: ["cashdays_v1", "cashmoves_v1", "shiftcash_v1"] },
  staff:     { from: "manager", keys: ["roster_v1", "attendance_v1", "tasks_v1", "conduct_v1", "checkins_v1"] },
  meals:     { from: "manager", keys: [] },
  dashboard: { from: "manager", keys: [] },
  calendar:  { from: "manager", keys: [] },
  notes:     { from: "chef", keys: ["notes_v1"] },
  money:     { fullOnly: true, keys: ["investments_v1", "loans_v1", "partnerdues_v1", "monthclose_v1"] },
  salary:    { fullOnly: true, keys: ["payroll_v1", "expenses_v1"] },
  backup:    { fullOnly: true, keys: [] }
};
const FEATURE_ROLES = ["partner", "manager", "chef", "billing"];
const FEATURE_DEFAULTS = {
  partner: Object.keys(FEATURES),
  manager: ["billing", "kitchen", "menu", "stock", "purchases", "orders", "vendors", "assets", "zones", "parking", "store", "tiffin", "catering", "hotels", "expenses", "customers", "cash", "staff", "meals", "dashboard", "calendar", "notes"],
  chef:    ["kitchen", "menu", "stock", "purchases", "orders", "vendors", "assets", "zones", "tiffin", "catering", "hotels", "staff", "meals", "notes"],
  billing: ["billing", "kitchen", "stock", "orders", "customers", "cash", "zones", "parking", "store", "tiffin", "catering", "hotels", "staff", "notes"]
};
const KEY_FEATURES = {};
Object.keys(FEATURES).forEach((f) => FEATURES[f].keys.forEach((k) => { (KEY_FEATURES[k] = KEY_FEATURES[k] || []).push(f); }));
let featCache = null, featCacheAt = 0;
async function featureConfig(env) {
  if (featCache && Date.now() - featCacheAt < 3000) return featCache;
  let cfg = {};
  try { const r = await env.DB.prepare("SELECT v FROM meta WHERE k = 'role_features'").first(); if (r) cfg = JSON.parse(r.v) || {}; } catch (e) { cfg = {}; }
  featCache = cfg; featCacheAt = Date.now(); return cfg;
}
function cleanFeatureConfig(raw) {
  const out = {};
  FEATURE_ROLES.forEach((role) => {
    const src = raw && raw[role]; if (!src || typeof src !== "object") return;
    Object.keys(FEATURES).forEach((f) => {
      if (typeof src[f] !== "boolean") return;
      if (FEATURES[f].fullOnly && role !== "partner") return;
      (out[role] = out[role] || {})[f] = src[f];
    });
  });
  return out;
}
// { feature: on/off } for a partner / manager / chef / billing login; null for the owner and older "full" logins.
async function featuresFor(env, who) {
  if (!who || who.role !== "store") return null;
  const acc = accessOf(who); if (FEATURE_ROLES.indexOf(acc) < 0) return null;
  const cfg = (await featureConfig(env))[acc] || {}, out = {};
  Object.keys(FEATURES).forEach((f) => {
    const allowed = !FEATURES[f].fullOnly || acc === "partner";
    out[f] = allowed && (typeof cfg[f] === "boolean" ? cfg[f] : FEATURE_DEFAULTS[acc].indexOf(f) >= 0);
  });
  return out;
}
function featuresLimit(who) { return !!(who.feat && Object.keys(who.feat).some((f) => !who.feat[f])); }
function accessOf(who) { return who.role === "owner" ? "owner" : (who.access || "full"); }
function isFull(who) { return !!FULL_ACCESS[accessOf(who)]; }
function ruleFor(who, key) {
  if (isViewOnly(who)) { if (key === "corrections_v1") return "append"; const r0 = ruleFor0(who, key); return r0 ? "r" : null; }
  return ruleFor0(who, key);
}
function ruleFor0(who, key) {
  const post = POSTS[accessOf(who)];
  if (post) {
    if (post.keys && post.keys.indexOf(key) < 0) return null;
    if (post.over && post.over[key]) return post.over[key];
    return (POLICY[key] && POLICY[key][post.base]) || null;
  }
  const acc = accessOf(who);
  const base = isFull(who) ? "rw" : ((POLICY[key] && POLICY[key][acc]) || null);
  const fs = who.feat && KEY_FEATURES[key];
  if (!fs) return base;
  const on = fs.filter((f) => who.feat[f]);
  if (!on.length) return null;
  if (base) return base;
  // Only a feature switched on BEYOND the role's usual set lends its rules; usual features keep the role's own.
  const usual = FEATURE_DEFAULTS[acc] || [];
  for (const f of on) {
    if (usual.indexOf(f) >= 0) continue;
    const g = POLICY[key] && (POLICY[key][FEATURES[f].from] || POLICY[key].manager);
    if (g) return g;
  }
  return null;
}
function pick(o, keys) { const r = {}; keys.forEach((k) => { if (o && o[k] !== undefined) r[k] = o[k]; }); return r; }
function omit(o, keys) { const r = Object.assign({}, o || {}); keys.forEach((k) => { delete r[k]; }); return r; }
function istDay(offsetDays) { const d = new Date(Date.now() + TZ_OFFSET_MIN * 60000 + (offsetDays || 0) * 86400000); return d.toISOString().slice(0, 10); }
function arr(v) { return Array.isArray(v) ? v : []; }
function idMap(list) { const m = new Map(); arr(list).forEach((r) => { if (r && r.id !== undefined) m.set(String(r.id), r); }); return m; }
function recentOrOwn(r, who) { return (r && r.by === who.login) || !r || !r.date || r.date >= istDay(-1); }
function redactPay(x) { return { id: x.id, date: x.date, category: x.category, description: "Staff payment", amount: x.amount, mode: x.mode, paidBy: x.paidBy, redacted: true }; }

// What a login may read of one stored value (undefined = not at all).
function readView(rule, value, who) {
  if (!rule) return undefined;
  switch (rule) {
    case "rw": case "r": case "append": case "po": case "tick": return value;
    case "append2": return arr(value).filter((r) => recentOrOwn(r, who));
    case "own": return arr(value).filter((r) => r && r.by === who.login);
    case "expenses": return arr(value).map((x) => (x && STAFF_PAY_CATS.indexOf(x.category) >= 0 && x.by !== who.login) ? redactPay(x) : x);
    case "staff": return arr(value).map((x) => omit(x, PAY_FIELDS));
    case "staffpub": return arr(value).map((x) => pick(x, STAFF_PUBLIC));
    case "poappend": return arr(value).map((x) => pick(x, PURCHASE_PUBLIC));
    case "mytasks": return value;
    case "settings": return omit(value, SETTINGS_PRIVATE);
    case "settingspub": return pick(value, SETTINGS_PUBLIC);
    case "cashmgr": return arr(value).filter((m) => m && CASH_MGR_TYPES.indexOf(m.type) >= 0);
    case "cashbill": return arr(value).filter((m) => m && CASH_BILL_TYPES.indexOf(m.type) >= 0);
  }
  return undefined;
}
// The value to store when a restricted login saves `sent` over `cur`.
// Returns { value } or { error }.
// ---- purchase orders: request -> (manager) approve or send to owner -> ordered -> received ----
// The server stamps who approved, holds managers to their limit, and lets staff only request,
// edit their own pending requests and receive goods that were ordered.
const PO_APPROVED = ["approved", "ordered", "partial", "received"];
const PO_STAMP = ["approvedBy", "approvedRole", "approvedAt"];
const PO_RECEIVE_FIELDS = ["status", "received", "receivedAt", "receivedByName", "purchaseIds"];
function poTotal(po) { return arr(po && po.lines).reduce((a, l) => a + (+(l && l.qty) || 0) * (+(l && l.rate) || 0), 0); }
function poStamp(o, r, who) {
  if (!r || typeof r !== "object") return r;
  const out = omit(r, PO_STAMP);
  // Not approved (e.g. edited and sent back for approval): no approval stamp.
  if (PO_APPROVED.indexOf(r.status) < 0) return out;
  // Still approved: keep who approved it; newly approved: stamp who did it now.
  if (o && o.approvedBy && PO_APPROVED.indexOf(o.status) >= 0) return Object.assign(out, pick(o, PO_STAMP));
  return Object.assign(out, { approvedBy: who.role === "owner" ? "owner" : who.login, approvedRole: accessOf(who), approvedAt: Date.now() });
}
function poHistory(o, r) { const h = arr(o && o.history); return h.concat(arr(r && r.history).slice(h.length)); }
async function poWrite(env, outlet, cur, sent, who) {
  if (!Array.isArray(sent)) return { error: "bad value" };
  const old = idMap(cur), acc = baseRole(accessOf(who)), me = who.role === "owner" ? "owner" : who.login;
  if (isFull(who) || acc === "manager") {
    let limit = 2000;
    if (acc === "manager") {
      const st = (await readOne(env, outlet, "settings_v1")).value || {};
      if (st.poManagerLimit !== undefined && st.poManagerLimit !== null && st.poManagerLimit !== "" && +st.poManagerLimit >= 0) limit = +st.poManagerLimit;
    }
    const out = [];
    for (const r of sent) {
      const o = r && old.get(String(r.id));
      const was = !!o && PO_APPROVED.indexOf(o.status) >= 0, now = !!r && PO_APPROVED.indexOf(r.status) >= 0;
      if (acc === "manager" && now && !was && poTotal(r) > limit + 0.5) return { error: "Above your approval limit (Rs " + limit + "). Send it to the owner." };
      // A manager can't raise the amount of an order that is already approved without a fresh approval.
      if (acc === "manager" && now && was && poTotal(r) > poTotal(o) + 0.5 && poTotal(r) > limit + 0.5) return { error: "This change needs approval again (above your limit)." };
      const x = poStamp(o, r, who);
      if (x && typeof x === "object") x.by = (o && o.by) || x.by || me;
      out.push(x);
    }
    return { value: out };
  }
  const sentMap = idMap(sent), out = [], seen = new Set();
  arr(cur).forEach((o) => {
    const id = String(o && o.id); seen.add(id);
    const r = sentMap.get(id);
    if (!r) { out.push(o); return; }
    if (o.by === who.login && o.status === "requested" && (r.status === "requested" || r.status === "cancelled")) {
      out.push(Object.assign(omit(r, PO_STAMP), { by: o.by, history: poHistory(o, r) })); return;
    }
    if ((o.status === "ordered" || o.status === "partial") && ["ordered", "partial", "received"].indexOf(r.status) >= 0) {
      out.push(Object.assign({}, o, pick(r, PO_RECEIVE_FIELDS), { history: poHistory(o, r) })); return;
    }
    out.push(o);
  });
  arr(sent).forEach((r) => {
    const id = r && String(r.id);
    if (r && typeof r === "object" && !seen.has(id)) out.push(Object.assign(omit(r, PO_STAMP), { status: "requested", by: who.login }));
  });
  return { value: out };
}
// Counter staff receiving goods: a purchase may be added only as the delivery of a purchase order that was approved
// and ordered (its poId); existing purchases are never changed. Prices come from the bill they type in.
async function poAppendWrite(env, outlet, cur, sent, who) {
  const pos = arr((await readOne(env, outlet, "pos_v1")).value), old = idMap(cur);
  const okPo = (id) => pos.some((o) => o && String(o.id) === String(id) && ["ordered", "partial", "received"].indexOf(o.status) >= 0);
  const added = arr(sent).filter((r) => r && typeof r === "object" && !old.has(String(r.id)) && r.poId && okPo(r.poId) && +r.qty > 0)
    .map((r) => Object.assign(pick(r, PURCHASE_PUBLIC.concat(["rate", "gst", "mode", "paidBy"])), { by: who.login }));
  return arr(cur).concat(added);
}
// Staff may tick off (or un-tick) only tasks given to the staff member linked to their login.
async function myTasksWrite(env, outlet, cur, sent, who) {
  // The staff member this login is: linked by "App login" in their profile, else the one with the same name.
  const staff = arr((await readOne(env, outlet, "staff_v1")).value), nm = String(who.name || "").trim().toLowerCase();
  const me = staff.find((s) => s && s.login && String(s.login).toLowerCase() === String(who.login).toLowerCase()) ||
             (nm ? staff.find((s) => s && s.status !== "Left" && String(s.name || "").trim().toLowerCase() === nm) : null);
  const sentMap = idMap(sent);
  const value = arr(cur).map((t) => {
    const r = sentMap.get(String(t && t.id));
    if (!r || !!r.done === !!t.done) return t;
    if (t.staffId && !(me && t.staffId === me.id)) return t;   // someone else's task
    if (r.done) return Object.assign({}, t, { done: true, doneAt: typeof r.doneAt === "string" ? r.doneAt.slice(0, 10) : istDay(0), doneBy: who.login });
    if (t.doneBy === who.login) { const u = omit(t, ["doneAt", "doneBy"]); u.done = false; return u; }   // only undo your own tick
    return t;
  });
  return { value };
}
function mergeWrite(rule, cur, sent, who) {
  const stamp = (r) => (r && typeof r === "object" && !r.by) ? Object.assign({}, r, { by: who.login }) : r;
  switch (rule) {
    case "rw": {
      // Keep who added each record, and stamp new ones.
      if (!Array.isArray(sent)) return { value: sent };
      const old = idMap(cur);
      return { value: sent.map((r) => { const o = r && old.get(String(r.id)); return o ? (o.by && !r.by ? Object.assign({}, r, { by: o.by }) : r) : stamp(r); }) };
    }
    case "append": case "append2": {
      // Add new records; change or remove only your own (and only recent ones for append2).
      const old = idMap(cur), seen = new Set(), out = [];
      const sentMap = idMap(sent);
      arr(cur).forEach((r) => {
        // append2 (counter logins): only own records from today / yesterday may be changed or removed.
        // (recentOrOwn is true for every own record, so it never limited the date here.)
        const id = r && String(r.id), mine = r && r.by === who.login, visible = rule === "append" || !r.date || r.date >= istDay(-1);
        if (mine && visible) { if (sentMap.has(id)) { out.push(Object.assign({}, sentMap.get(id), { by: who.login })); seen.add(id); } }
        else { out.push(r); seen.add(id); }
      });
      arr(sent).forEach((r) => { const id = r && String(r.id); if (r && !seen.has(id) && !old.has(id)) out.push(Object.assign({}, r, { by: who.login })); });
      return { value: out };
    }
    case "tick": {
      // Staff: tick a task done (or undo their own tick). Titles, dates, who it is for, and the list itself stay as stored.
      const sentMap = idMap(sent);
      return { value: arr(cur).map((o) => {
        const r = o && sentMap.get(String(o.id));
        if (!r || !!r.done === !!o.done) return o;
        if (r.done) return Object.assign({}, o, { done: true, doneAt: typeof r.doneAt === "string" ? r.doneAt.slice(0, 10) : istDay(0), doneBy: who.login });
        if (o.doneBy === who.login) { const u = omit(o, ["doneAt", "doneBy"]); u.done = false; return u; }
        return o;
      }) };
    }
    case "own": {
      const others = arr(cur).filter((r) => !(r && r.by === who.login));
      return { value: others.concat(arr(sent).map((r) => Object.assign({}, r, { by: who.login }))) };
    }
    case "expenses": {
      // Staff pay: others' records stay exactly as they are. A manager may add a payment they made (e.g. salary paid
      // from counter cash); it is marked for the owner to confirm. They can change or remove their own until confirmed.
      const old = idMap(cur), sentMap = idMap(sent);
      const ownOpen = (x) => x && x.by === who.login && !x.okBy;
      const cleanPay = (r, o) => Object.assign(omit(r, ["okBy", "okAt", "redacted"]), { by: who.login, mgrPaid: true, at: (o && o.at) || Date.now() });
      const keep = arr(cur).filter((x) => x && STAFF_PAY_CATS.indexOf(x.category) >= 0 && !(ownOpen(x) && !(sentMap.has(String(x.id)) && STAFF_PAY_CATS.indexOf((sentMap.get(String(x.id)) || {}).category) >= 0)))
        .map((x) => { if (!ownOpen(x)) return x; const r = sentMap.get(String(x.id)); return (r && !r.redacted && STAFF_PAY_CATS.indexOf(r.category) >= 0) ? cleanPay(r, x) : x; });
      const added = arr(sent).filter((x) => x && !x.redacted && STAFF_PAY_CATS.indexOf(x.category) >= 0 && !old.has(String(x.id)) && +x.amount > 0)
        .map((r) => cleanPay(r, null));
      const lockedPay = (id) => { const o = old.get(String(id)); return o && STAFF_PAY_CATS.indexOf(o.category) >= 0 && !ownOpen(o); };
      const mine = arr(sent).filter((x) => x && !x.redacted && STAFF_PAY_CATS.indexOf(x.category) < 0 && !lockedPay(x.id))
        .map((r) => { const o = old.get(String(r.id)); return o ? (o.by && !r.by ? Object.assign({}, r, { by: o.by }) : r) : stamp(r); });
      return { value: keep.concat(added, mine) };
    }
    case "staff": {
      // Names, roles, shifts and dates can change; pay details come from the stored record.
      const old = idMap(cur);
      return { value: arr(sent).map((r) => { const o = old.get(String(r && r.id)); return Object.assign(omit(r, PAY_FIELDS), o ? pick(o, PAY_FIELDS) : {}); }) };
    }
    case "settings": { const keep = SETTINGS_PRIVATE.concat(SETTINGS_OWNER); return { value: Object.assign(omit(sent, keep), pick(cur, keep)) }; }
    case "cashmgr": {
      const keep = arr(cur).filter((m) => !(m && CASH_MGR_TYPES.indexOf(m.type) >= 0));
      return { value: keep.concat(arr(sent).filter((m) => m && CASH_MGR_TYPES.indexOf(m.type) >= 0).map(stamp)) };
    }
  }
  return { error: "This login can't change this." };
}
// Counts of records added / changed / removed, for the activity log.
function diffCounts(cur, next) {
  if (!Array.isArray(cur) && !Array.isArray(next)) return { added: 0, changed: JSON.stringify(cur) === JSON.stringify(next) ? 0 : 1, removed: 0 };
  const a = idMap(cur), b = idMap(next); let added = 0, changed = 0, removed = 0;
  b.forEach((r, id) => { const o = a.get(id); if (!o) added++; else if (JSON.stringify(o) !== JSON.stringify(r)) changed++; });
  a.forEach((r, id) => { if (!b.has(id)) removed++; });
  return { added, changed, removed };
}
// For the app: which lists this login can see and how it may change them.
function permsFor(who) {
  if (isViewOnly(who) && !featuresLimit(who)) return { "*": "r", corrections_v1: "append" };
  if (isFull(who) && !featuresLimit(who)) return { "*": "rw" };
  const out = {};
  Object.keys(POLICY).forEach((k) => { const r = ruleFor(who, k); if (r) out[k] = r; });
  return out;
}

// The store's display name, from the shared outlet list (store logins can't read that list).
async function outletNameOf(env, id) {
  if (id === "*") return "All stores";
  if (typeof id === "string" && id.indexOf(",") >= 0) {
    const names = [];
    for (const one of id.split(",")) names.push(await outletNameOf(env, one));
    return names.join(", ");
  }
  try {
    const cur = await readOne(env, "_global", "outlets_v1");
    const o = Array.isArray(cur.value) ? cur.value.find((x) => x && x.id === id) : null;
    if (o) return o.name;
  } catch (e) { /* fall through */ }
  return id === "rimjhim" ? "Rimjhim Cafe" : id;
}
// Store logins only reach their own store's data.
// A partner login can be for every store ("*"); the store list itself stays read-only for it.
// A partner, investor or area manager login can also be for a chosen few stores: outlet "id1,id2,...".
const MULTI_ACCESS = { partner: true, investor: true, area: true };
function outletSet(who) { return who && typeof who.outlet === "string" && who.outlet.indexOf(",") >= 0 ? who.outlet.split(",") : null; }
function canUseOutlet(who, outlet) {
  if (who.role === "owner" || outlet === who.outlet) return true;
  const several = who.outlet === "*" || !!outletSet(who);
  if (several && outlet === "_global") return !!MULTI_ACCESS[who.access];
  if (who.outlet === "*") return true;
  const set = outletSet(who);
  return !!set && set.indexOf(outlet) >= 0;
}

// ---- owner phones: the PIN alone is not enough ----
// Owner sign-in needs the PIN AND a phone the owner has approved. Each phone gets a long random device key in its own
// HttpOnly cookie (rj_dev, 5 years; only its SHA-256 is stored). A new phone with the right PIN is put on a waiting
// list: the owner approves or refuses it from an approved phone (Settings → Owner security). Phones already signed in
// as owner are approved on their next start, and the very first owner phone of a new install is approved by itself.
// Lost phone: a one-time recovery code (made by the owner, only its hash is kept) approves the phone it is typed on.
const DEV_COOKIE = "rj_dev";
async function sha256Hex(s) { return hexOf(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s)))); }
// Partner / full logins need an approved phone too. Each account has its own key cookie on a phone (rj_dev for the
// owner, rj_dev_<login> for a partner), so the owner and a partner can share a phone without losing each other's key.
function devCookieName(account) { return account === "owner" ? DEV_COOKIE : DEV_COOKIE + "_" + account; }
function needsPhone(access) { return access === "partner" || access === "investor" || access === "full"; }
function devCookie(req, val, account) {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${devCookieName(account || "owner")}=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${5 * 365 * 86400}${secure}`;
}
function devNameOf(ua) {
  ua = String(ua || "");
  const a = /Android [\d.]+; ([^;)]+?)(?: Build|\))/.exec(ua), model = a ? a[1].trim() : /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Windows/.test(ua) ? "Windows PC" : /Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "Phone";
  const br = /SamsungBrowser/.test(ua) ? "Samsung Internet" : /EdgA?\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  return (model === "K" ? "Android phone" : model) + (br ? " · " + br : "");
}
async function deviceOf(req, env, account) {
  account = account || "owner";
  const m = /^d\.([a-f0-9]{16})\.([a-f0-9]{48})$/.exec(readCookie(req, devCookieName(account)) || "");
  if (!m) return null;
  const row = await env.DB.prepare("SELECT id, hash, name, status, created_at, last_seen, account FROM owner_devices WHERE id = ? AND account = ?").bind(m[1], account).first();
  return row && safeEqual(row.hash, await sha256Hex(m[2])) ? row : null;
}
async function addDevice(req, env, status, account) {
  account = account || "owner";
  const id = hexOf(crypto.getRandomValues(new Uint8Array(8))), secret = hexOf(crypto.getRandomValues(new Uint8Array(24))), now = Date.now();
  const cf = req.cf || {}, place = [cf.city, cf.region].filter(Boolean).join(", ");
  await env.DB.prepare("INSERT INTO owner_devices (id, hash, name, status, created_at, last_seen, ip, place, ua, account) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, await sha256Hex(secret), devNameOf(req.headers.get("User-Agent")), status, now, now, req.headers.get("CF-Connecting-IP") || "", place, String(req.headers.get("User-Agent") || "").slice(0, 200), account).run();
  return { id, cookie: devCookie(req, "d." + id + "." + secret, account) };
}
async function trustedCount(env, account) { const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM owner_devices WHERE status = 'trusted' AND account = ?").bind(account || "owner").first(); return r ? r.n : 0; }
// After the PIN is right: { ok, cookie } or { wait, cookie, name } or { refused }.
async function ownerDeviceGate(req, env, recovery, account) {
  account = account || "owner";
  const now = Date.now(), dev = await deviceOf(req, env, account);
  // OWNER_PHONE_CHECK = "off" (a Cloudflare variable) turns phone approval off: an emergency switch if the owner is
  // locked out, and how the automatic tests run (except the one that tests this).
  if (env.OWNER_PHONE_CHECK === "off") {
    if (dev) { await env.DB.prepare("UPDATE owner_devices SET status = 'trusted', last_seen = ? WHERE id = ?").bind(now, dev.id).run(); return { ok: true }; }
    const d = await addDevice(req, env, "trusted", account); return { ok: true, cookie: d.cookie };
  }
  if (dev && dev.status === "trusted") { await env.DB.prepare("UPDATE owner_devices SET last_seen = ? WHERE id = ?").bind(now, dev.id).run(); return { ok: true }; }
  if (recovery && account === "owner") {
    const r = await env.DB.prepare("SELECT v FROM meta WHERE k = 'owner_recovery'").first();
    const code = String(recovery).toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (r && code.length >= 12 && safeEqual(String(r.v), await sha256Hex("rec|" + code))) {
      await env.DB.prepare("DELETE FROM meta WHERE k = 'owner_recovery'").run();   // one use only
      if (dev) { await env.DB.prepare("UPDATE owner_devices SET status = 'trusted', last_seen = ? WHERE id = ?").bind(now, dev.id).run(); return { ok: true, recovered: true }; }
      const d = await addDevice(req, env, "trusted", account); return { ok: true, cookie: d.cookie, recovered: true };
    }
    return { badRecovery: true };
  }
  if (!(await trustedCount(env, account))) {   // the account's first phone (a new install / a new partner login) is approved by itself
    if (dev) { await env.DB.prepare("UPDATE owner_devices SET status = 'trusted', last_seen = ? WHERE id = ?").bind(now, dev.id).run(); return { ok: true }; }
    const d = await addDevice(req, env, "trusted", account); return { ok: true, cookie: d.cookie };
  }
  if (dev && dev.status === "refused") return { refused: true };
  if (dev) { await env.DB.prepare("UPDATE owner_devices SET last_seen = ? WHERE id = ?").bind(now, dev.id).run(); return { wait: true, name: dev.name }; }
  await env.DB.prepare("DELETE FROM owner_devices WHERE status != 'trusted' AND last_seen < ?").bind(now - 3 * 86400000).run();
  const pend = await env.DB.prepare("SELECT COUNT(*) AS n FROM owner_devices WHERE status = 'pending' AND account = ?").bind(account).first();
  if (pend && pend.n >= 10) return { busy: true };
  const d = await addDevice(req, env, "pending", account);
  return { wait: true, cookie: d.cookie, name: devNameOf(req.headers.get("User-Agent")) };
}
// ---- Owner two-step code (authenticator app, e.g. Google Authenticator) ----
// Once turned on, the owner (master partner) must enter a fresh 6-digit code — once per sign-in on that phone — before
// the server takes a change to past records (older than yesterday) or a delete in the money lists, or any change to
// partner money / loans / salary settlements. Emergency switch: env OWNER_2FA = "off".
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32enc(bytes) { let bits = 0, val = 0, out = ""; for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; }
function b32dec(str) { const s = String(str || "").toUpperCase().replace(/[^A-Z2-7]/g, ""); let bits = 0, val = 0; const out = []; for (const c of s) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } } return new Uint8Array(out); }
async function totpAt(secret, step) {
  const key = await crypto.subtle.importKey("raw", b32dec(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new Uint8Array(8); let x = step; for (let i = 7; i >= 0; i--) { msg[i] = x & 255; x = Math.floor(x / 256); }
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg)), o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, "0");
}
async function totpOk(secret, code) {
  code = String(code || "").replace(/\D/g, ""); if (!secret || code.length !== 6) return false;
  const step = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) if (safeEqual(await totpAt(secret, step + d), code)) return true;
  return false;
}
async function metaGet(env, k) { try { const r = await env.DB.prepare("SELECT v FROM meta WHERE k = ?").bind(k).first(); return r ? r.v : null; } catch (e) { return null; } }
async function metaSet(env, k, v) { await env.DB.prepare("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, v).run(); }
async function metaDel(env, k) { await env.DB.prepare("DELETE FROM meta WHERE k = ?").bind(k).run(); }
function twoStepOff(env) { return String(env.OWNER_2FA || "").toLowerCase() === "off"; }
async function ownerTotp(env) { return twoStepOff(env) ? null : await metaGet(env, "owner_totp"); }
// The code counts for this phone (its approved-phone cookie, else a marker set when the code is given) and this sign-in.
function stepId(req) { return readCookie(req, DEV_COOKIE) || readCookie(req, devCookieName("su")) || ""; }
async function stepKey(req, id) { return "su:" + (await sha256Hex("su|" + (readCookie(req, COOKIE) || "") + "|" + id)).slice(0, 40); }
async function steppedUp(req, env) { const id = stepId(req); if (!id) return false; const v = await metaGet(env, await stepKey(req, id)); return !!v && +v > Date.now(); }
async function markStepped(req, env, who) {
  let id = stepId(req), set = null;
  if (!id) { id = hexOf(crypto.getRandomValues(new Uint8Array(16))); set = devCookie(req, id, "su"); }
  await metaSet(env, await stepKey(req, id), String((who && who.exp) || (Date.now() + 12 * 3600000)));
  return set ? { "Set-Cookie": set } : {};
}
// Which owner changes need the code.
const MONEY_KEYS = ["investments_v1", "loans_v1", "partnerdues_v1", "payroll_v1", "monthclose_v1"];
const BOOK_KEYS = ["sales_v1", "purchases_v1", "expenses_v1", "bills_v1", "cashdays_v1", "cashmoves_v1", "shiftcash_v1", "creditpayments_v1", "custpayments_v1", "changebook_v1"].concat(MONEY_KEYS);
function needsCode(key, cur, sent) {
  if (BOOK_KEYS.indexOf(key) < 0 || !Array.isArray(sent)) return false;
  const old = idMap(cur), now = idMap(sent), cutoff = istDay(-1), money = MONEY_KEYS.indexOf(key) >= 0;
  for (const [id, o] of old) {
    const n = now.get(id);
    if (!n) return true;                                                  // a record deleted
    if (JSON.stringify(o) === JSON.stringify(n)) continue;
    if (money || (o.date && o.date < cutoff) || (n.date && n.date < cutoff)) return true;   // an old record changed
  }
  for (const [id, n] of now) if (!old.has(id) && (money || (n.date && n.date < cutoff))) return true;   // added to the past / money
  return false;
}
async function handleTwoStep(req, env, path, who) {
  if (who.role !== "owner") return json({ error: "Only the owner has a two-step code." }, 403);
  if (path === "/api/2fa" && req.method === "GET") return json({ on: !!(await metaGet(env, "owner_totp")), off: twoStepOff(env), stepped: await steppedUp(req, env) });
  let b = {}; try { b = await req.json(); } catch (e) { b = {}; }
  if (path === "/api/2fa/setup") {
    const secret = b32enc(crypto.getRandomValues(new Uint8Array(20)));
    await metaSet(env, "owner_totp_pending", secret);
    return json({ secret, uri: "otpauth://totp/" + encodeURIComponent("Rimjhim Cafe:Owner") + "?secret=" + secret + "&issuer=" + encodeURIComponent("Rimjhim Cafe") + "&digits=6&period=30" });
  }
  if (path === "/api/2fa/confirm") {
    const pend = await metaGet(env, "owner_totp_pending");
    if (!pend || !(await totpOk(pend, b.code))) return json({ error: "That code doesn't match. Check the phone's time and try the newest code." }, 400);
    await metaSet(env, "owner_totp", pend); await metaDel(env, "owner_totp_pending");
    return json({ ok: true, on: true }, 200, await markStepped(req, env, who));
  }
  if (path === "/api/2fa/check") {
    const sec = await metaGet(env, "owner_totp");
    if (!sec) return json({ ok: true, on: false });
    if (!(await totpOk(sec, b.code))) return json({ error: "Wrong code. Use the newest 6-digit code from your authenticator app." }, 400);
    return json({ ok: true }, 200, await markStepped(req, env, who));
  }
  if (path === "/api/2fa/off") {
    const sec = await metaGet(env, "owner_totp");
    if (sec && !(await totpOk(sec, b.code))) return json({ error: "Enter the current code to turn the two-step code off." }, 400);
    await metaDel(env, "owner_totp"); return json({ ok: true, on: false });
  }
  return json({ error: "not found" }, 404);
}
async function handleDevices(req, env, url, path, who) {
  const owner = who.role === "owner", acct = owner ? "owner" : who.login;
  if (!owner && !needsPhone(accessOf(who))) return json({ error: "Only the owner and partners have approved phones." }, 403);
  const me = await deviceOf(req, env, acct);
  if (path === "/api/devices/recovery" && req.method === "POST") {
    if (!owner) return json({ error: "Only the owner makes the recovery code." }, 403);
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", b = crypto.getRandomValues(new Uint8Array(12));
    const code = [...b].map((x) => A[x % A.length]).join("");
    await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('owner_recovery', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(await sha256Hex("rec|" + code)).run();
    await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('owner_recovery_at', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(String(Date.now())).run();
    return json({ code: code.match(/.{4}/g).join("-") });
  }
  if (req.method === "POST") {
    let b = {}; try { b = await req.json(); } catch (e) { /* empty */ }
    const id = String(b.id || "");
    if (!/^[a-f0-9]{16}$/.test(id)) return json({ error: "bad device" }, 400);
    const tgt = await env.DB.prepare("SELECT account FROM owner_devices WHERE id = ?").bind(id).first();
    if (!tgt) return json({ error: "That phone is not on the list any more." }, 404);
    if (!owner && tgt.account !== acct) return json({ error: "You can only manage your own phones." }, 403);
    if (b.action === "approve") await env.DB.prepare("UPDATE owner_devices SET status = 'trusted' WHERE id = ?").bind(id).run();
    else if (b.action === "refuse") await env.DB.prepare("UPDATE owner_devices SET status = 'refused' WHERE id = ?").bind(id).run();
    else if (b.action === "remove") {
      if (me && me.id === id && (await trustedCount(env, acct)) <= 1) return json({ error: "This is the only approved phone of this account. Approve another phone first." }, 400);
      await env.DB.prepare("DELETE FROM owner_devices WHERE id = ?").bind(id).run();
    } else if (b.action === "rename") await env.DB.prepare("UPDATE owner_devices SET name = ? WHERE id = ?").bind(String(b.name || "").trim().slice(0, 40) || "Phone", id).run();
    else return json({ error: "bad action" }, 400);
  }
  const rows = owner ? await env.DB.prepare("SELECT id, name, status, created_at, last_seen, ip, place, account FROM owner_devices ORDER BY status DESC, last_seen DESC").all()
    : await env.DB.prepare("SELECT id, name, status, created_at, last_seen, ip, place, account FROM owner_devices WHERE account = ? ORDER BY status DESC, last_seen DESC").bind(acct).all();
  const names = {}; ((await env.DB.prepare("SELECT login, name FROM users").all()).results || []).forEach((u) => { names[u.login] = u.name || u.login; });
  const rec = await env.DB.prepare("SELECT v FROM meta WHERE k = 'owner_recovery_at'").first(), recOn = await env.DB.prepare("SELECT v FROM meta WHERE k = 'owner_recovery'").first();
  return json({ owner, devices: (rows.results || []).map((d) => Object.assign({}, d, { me: !!(me && me.id === d.id), accountName: d.account === "owner" ? "Owner" : (names[d.account] || d.account) })), recoveryAt: owner && recOn && rec ? +rec.v : 0 });
}

async function handleLogin(req, env) {
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const since = Date.now() - LOGIN_WINDOW_MS;
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_fails WHERE ip = ? AND ts > ?").bind(ip, since).first();
  if (row && row.n >= LOGIN_MAX_FAILS) {
    return json({ error: "Too many wrong attempts. Wait 15 minutes and try again." }, 429);
  }
  let body = {};
  try { body = await req.json(); } catch (e) { /* empty */ }
  const login = cleanLogin(body.login);
  const password = String(body.password !== undefined ? body.password : (body.pin || ""));
  let token = null, who = null, devSet = null;
  const exp = sessionExpiry(Date.now()), gen = await sessionGen(env);
  if (!login || login === "owner" || login === "admin") {
    if (safeEqual(await hmacHex("pin-check", password), await hmacHex("pin-check", env.APP_PIN))) {
      const g = await ownerDeviceGate(req, env, body.recovery);
      if (g.badRecovery) {
        await env.DB.prepare("INSERT INTO login_fails (ip, ts) VALUES (?, ?)").bind(ip, Date.now()).run();
        return json({ error: "That recovery code is not right (or was already used).", needApproval: true }, 403);
      }
      if (g.refused) return json({ error: "The owner refused this phone. Owner sign-in is not allowed here.", refused: true }, 403);
      if (g.busy) return json({ error: "Too many phones are waiting for approval. Try later." }, 429);
      if (g.wait) return json({ error: "This phone is not approved for owner sign-in yet.", needApproval: true, device: g.name }, 403, g.cookie ? { "Set-Cookie": g.cookie } : {});
      token = await ownerToken(env, exp, gen); who = { role: "owner", exp, access: "owner", perms: { "*": "rw" } };
      if (g.cookie) devSet = g.cookie;
    }
  } else {
    const row = await env.DB.prepare("SELECT login, outlet, name, salt, hash, ver, access FROM users WHERE login = ?").bind(login).first();
    // Hash even when the login doesn't exist, so timing doesn't reveal valid IDs.
    const h = await hashPassword(password, row ? row.salt : "00000000000000000000000000000000");
    if (row && safeEqual(h, row.hash) && needsPhone(row.access || "full")) {
      const g = await ownerDeviceGate(req, env, null, row.login);
      if (g.refused) return json({ error: "The owner refused this phone for this login.", refused: true }, 403);
      if (g.busy) return json({ error: "Too many phones are waiting for approval. Try later." }, 429);
      if (g.wait) return json({ error: "This phone is not approved for this login yet.", needApproval: true, partner: true, device: g.name }, 403, g.cookie ? { "Set-Cookie": g.cookie } : {});
      if (g.cookie) devSet = g.cookie;
    }
    if (row && safeEqual(h, row.hash)) {
      token = await storeToken(env, row.login, row.ver, exp, gen);
      who = { role: "store", outlet: row.outlet, login: row.login, name: row.name, access: row.access || "full", exp, outletName: await outletNameOf(env, row.outlet) };
      who.feat = await featuresFor(env, who); who.features = who.feat;
      who.perms = permsFor(who);
    }
  }
  if (!token) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO login_fails (ip, ts) VALUES (?, ?)").bind(ip, Date.now()),
      env.DB.prepare("DELETE FROM login_fails WHERE ts < ?").bind(since)
    ]);
    return json({ error: login ? "Wrong login ID or password." : "Wrong PIN." }, 401);
  }
  // Failed attempts are not cleared on success (they age out after 15 minutes): otherwise anyone with
  // one valid login could reset the limit and keep guessing the owner PIN or other customers' codes.
  const res = json(Object.assign({ ok: true }, who), 200, { "Set-Cookie": sessionCookie(req, token, exp) });
  if (devSet) res.headers.append("Set-Cookie", devSet);
  return res;
}

// ---- customer accounts: completely separate from staff logins ----
// A customer signs in with their phone number and a 6-digit code the cafe gives them.
// They get their own cookie (never accepted by the staff API) and the server builds
// their view itself: only their own udhaar, payments, bills and loyalty, plus the menu
// and offers. They never receive any business list.
const CUST_COOKIE = "rj_cust";
const CUST_DAYS = 30;
const CUST_TIERS = [{ name: "Gold", minVisits: 25, perk: "10% off / free drink every 5 visits" }, { name: "Silver", minVisits: 10, perk: "5% off on bills above Rs 300" }, { name: "Regular", minVisits: 3, perk: "free chai on your next visit after every 10 visits" }, { name: "New", minVisits: 0, perk: "" }];
const CUST_REWARD_EVERY = 10;
function phoneKey(v) { const d = String(v || "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; }
async function custToken(env, outlet, cid, ver, exp) {
  return "c." + outlet + "." + cid + "." + ver + "." + exp + "." + await hmacHex(await signingKey(env), "rimjhim-cust-v1|" + outlet + "|" + cid + "|" + ver + "|" + exp);
}
function custCookie(req, token, exp) {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${CUST_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor((exp - Date.now()) / 1000))}${secure}`;
}
async function custWho(req, env) {
  const got = readCookie(req, CUST_COOKIE);
  const m = got && /^c\.([A-Za-z0-9_-]{1,40})\.([A-Za-z0-9_-]{1,64})\.(\d+)\.(\d{10,15})\.[a-f0-9]{64}$/.exec(got);
  if (!m || +m[4] <= Date.now()) return null;
  const row = await env.DB.prepare("SELECT outlet, customer_id, ver FROM cust_codes WHERE outlet = ? AND customer_id = ?").bind(m[1], m[2]).first();
  if (!row || String(row.ver) !== m[3]) return null;
  if (!safeEqual(got, await custToken(env, m[1], m[2], m[3], +m[4]))) return null;
  return { outlet: m[1], cid: m[2] };
}
async function handleCustLogin(req, env) {
  const ip = "c:" + (req.headers.get("CF-Connecting-IP") || "unknown");
  const since = Date.now() - LOGIN_WINDOW_MS;
  const f = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_fails WHERE ip = ? AND ts > ?").bind(ip, since).first();
  if (f && f.n >= LOGIN_MAX_FAILS) return json({ error: "Too many wrong attempts. Wait 15 minutes and try again." }, 429);
  let body = {};
  try { body = await req.json(); } catch (e) { /* empty */ }
  const phone = phoneKey(body.phone), code = String(body.code || "").replace(/\D/g, "");
  let hit = null;
  if (phone && code.length === 6) {
    const rows = (await env.DB.prepare("SELECT outlet, customer_id, salt, hash, ver FROM cust_codes WHERE phone = ?").bind(phone).all()).results || [];
    for (const r of rows) { if (safeEqual(await hashPassword(code, r.salt), r.hash)) { hit = r; break; } }
    if (!rows.length) await hashPassword(code, "00000000000000000000000000000000");   // same timing either way
  }
  if (!hit) {
    await env.DB.batch([env.DB.prepare("INSERT INTO login_fails (ip, ts) VALUES (?, ?)").bind(ip, Date.now()), env.DB.prepare("DELETE FROM login_fails WHERE ts < ?").bind(since)]);
    return json({ error: "Wrong phone number or code. Ask the cafe for your code." }, 401);
  }
  // Failed attempts are not cleared on success (they age out after 15 minutes): otherwise anyone with
  // one valid login could reset the limit and keep guessing the owner PIN or other customers' codes.
  const exp = Date.now() + CUST_DAYS * 86400000;
  return json({ ok: true }, 200, { "Set-Cookie": custCookie(req, await custToken(env, hit.outlet, hit.customer_id, hit.ver, exp), exp) });
}
function saleAmt(s) { return (+s.amount || 0) * (1 + (+s.gst || 0) / 100); }
async function handleCustMe(env, c) {
  const val = async (k) => (await readOne(env, c.outlet, k)).value;
  const cust = arr(await val("customers_v1")).find((x) => x && String(x.id) === c.cid);
  if (!cust) return json({ error: "Your account was removed. Ask the cafe." }, 401);
  const name = String(cust.name || "").trim().toLowerCase();
  const mine = arr(await val("sales_v1")).filter((s) => s && String(s.customer || "").trim().toLowerCase() === name && name);
  const pays = arr(await val("creditpayments_v1")).filter((p) => p && p.customerId === cust.id);
  const days = [...new Set(mine.map((s) => s.date))].sort();
  // A split bill (cash + UPI + udhaar) counts only its udhaar part.
  const creditPart = (s) => {
    if (s.mode === "Credit") return saleAmt(s);
    if (s.mode !== "Split" || !s.split) return 0;
    const sum = Object.keys(s.split).reduce((a, k) => a + (+s.split[k] > 0 ? +s.split[k] : 0), 0);
    return sum > 0 && +s.split.Credit > 0 ? saleAmt(s) * (+s.split.Credit) / sum : 0;
  };
  const credit = mine.reduce((a, s) => a + creditPart(s), 0);
  const paid = pays.reduce((a, p) => a + (+p.amount || 0), 0);
  const visits = days.length, tier = CUST_TIERS.find((t) => visits >= t.minVisits) || CUST_TIERS[CUST_TIERS.length - 1];
  const nextTier = CUST_TIERS.slice().reverse().find((t) => t.minVisits > visits) || null;
  const menu = arr(await val("menu_v1")).filter((m) => m && m.active !== false && +m.price > 0).map((m) => ({
    name: m.name, localName: m.localName || "", category: m.category || "Other", price: +m.price, veg: m.veg || "",
    photo: typeof m.photo === "string" && m.photo.indexOf("/api/photos/") === 0 ? m.photo : "", soldOut: m.soldOut === istDay(0),
    thumb: typeof m.thumb === "string" && m.thumb.indexOf("/api/photos/") === 0 && m.thumbFor === m.photo ? m.thumb : ""
  }));
  const settings = (await val("settings_v1")) || {};
  const offers = arr(await val("offers_v1")).filter((o) => o && o.active !== false && +o.value > 0).map((o) => ({ name: o.name, kind: o.kind, value: +o.value }));
  return json({
    cafe: await outletNameOf(env, c.outlet),
    me: { name: cust.name, phone: cust.phone || "" },
    due: Math.max(0, Math.round((credit - paid) * 100) / 100), credit: Math.round(credit * 100) / 100, paid: Math.round(paid * 100) / 100,
    visits, spend: Math.round(mine.reduce((a, s) => a + saleAmt(s), 0)), last: days[days.length - 1] || null,
    tier: tier.name, perk: tier.perk, nextTier: nextTier ? { name: nextTier.name, visits: nextTier.minVisits - visits } : null,
    rewardIn: CUST_REWARD_EVERY - (visits % CUST_REWARD_EVERY),
    bills: mine.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30).map((s) => ({
      date: s.date, amount: Math.round(saleAmt(s) * 100) / 100, mode: s.mode === "Credit" ? "Udhaar" : s.mode === "Split" ? "Split" : s.mode, udhaar: s.mode === "Split" ? Math.round(creditPart(s) * 100) / 100 : undefined,
      items: s.order && Array.isArray(s.order.items) ? s.order.items.map((i) => ({ name: String(i.name || ""), qty: +i.qty || 0 })) : [],
      discount: s.order && s.order.discount ? +s.order.discount : 0
    })),
    payments: pays.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 30).map((p) => ({ date: p.date, amount: +p.amount || 0, mode: p.mode || "" })),
    menu, offers, upi: settings.upiId ? { id: settings.upiId, name: settings.upiName || "" } : null,
    tiffin: settings.tiffinOn === true ? await tiffinForCustomer(env, c.outlet, cust.id, settings) : null
  });
}
// ---- customer tiffin: the next meals with their choices; pick or skip until the cutoff (same rules as the app) ----
const TF_ORDER = ["breakfast", "lunch", "dinner"];
const TF_CUT = { breakfast: "07:00", lunch: "10:30", dinner: "17:00" };
const TF_NAME = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner" };
function istHM() { return new Date(Date.now() + TZ_OFFSET_MIN * 60000).toISOString().slice(11, 16); }
function addDay(d, n) { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
function tfCutS(st, m) { const c = ((st && st.tiffinCutoff) || {})[m]; return /^\d\d:\d\d$/.test(c || "") ? c : TF_CUT[m]; }
function tfOpenS(st, d, m) { const t = istDay(0); return d > t || (d === t && istHM() < tfCutS(st, m)); }
function tfDueS(s, d, m) {
  if (!s || !s.start || d < s.start) return false;
  if (s.status === "stopped" && (!s.stopDate || d >= s.stopDate)) return false;
  if (!arr(s.meals).includes(m)) return false;
  if (arr(s.offDays).includes(new Date(d + "T12:00:00Z").getUTCDay())) return false;
  return !arr(s.pauses).some((p) => p && d >= p.from && d <= p.to);
}
function tfSkippedS(pm, s, d, m) { const p = pm[s.id + "|" + d + "|" + m]; return !!(p && p.skip); }
function tfCountS(st, s, pm, stopD, stopM, uptoNow) {
  const tot = +s.mealsTotal || 0, today = istDay(0), mi = TF_ORDER.indexOf(stopM);
  let n = 0, cur = s.start, guard = 0;
  while (cur && cur <= stopD && n < tot && guard++ < 800) {
    for (let i = 0; i < 3 && n < tot; i++) {
      const m = TF_ORDER[i];
      if (!uptoNow && cur === stopD && i >= mi) break;
      if (uptoNow && cur === today && tfOpenS(st, today, m)) continue;
      if (tfDueS(s, cur, m) && !tfSkippedS(pm, s, cur, m)) n++;
    }
    cur = addDay(cur, 1);
  }
  return n;
}
function tfMenuForS(menu, d, m) {
  const ex = menu.find((x) => x && x.date === d && x.meal === m); if (ex) return ex;
  return menu.filter((x) => x && x.meal === m && x.date < d).sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}
async function tiffinForCustomer(env, outlet, cid, st) {
  const val = async (k) => arr((await readOne(env, outlet, k)).value);
  const subs = (await val("tiffinsubs_v1")).filter((s) => s && s.customerId === cid);
  if (!subs.length) return { subs: [] };
  const plans = await val("tiffinplans_v1"), menu = await val("tiffinmenu_v1"), picks = await val("tiffinpicks_v1"), pm = {};
  picks.forEach((p) => { if (p && p.id) pm[p.id] = p; });
  const today = istDay(0);
  return { subs: subs.map((s) => {
    const left = Math.max(0, (+s.mealsTotal || 0) - tfCountS(st, s, pm, today, "dinner", true)), plan = plans.find((p) => p && p.id === s.planId);
    const upcoming = [];
    if (s.status !== "stopped" && left > 0) for (const d of [today, addDay(today, 1)]) for (const m of TF_ORDER) {
      if (!tfDueS(s, d, m) || !tfOpenS(st, d, m) || tfCountS(st, s, pm, d, m, false) >= (+s.mealsTotal || 0)) continue;
      const mn = tfMenuForS(menu, d, m), p = pm[s.id + "|" + d + "|" + m], groups = arr(mn && mn.groups).map((g) => ({ id: String(g.id), name: String(g.name || ""), options: arr(g.options).map(String) }));
      const choices = {}; groups.forEach((g) => { const c = p && p.choices && p.choices[g.id]; choices[g.id] = g.options.includes(c) ? c : (g.options[0] || ""); });
      upcoming.push({ date: d, meal: m, label: TF_NAME[m], cutoff: tfCutS(st, m), note: mn ? String(mn.note || "") : "", groups, choices, picked: !!(p && p.choices && !p.skip), skip: !!(p && p.skip) });
    }
    return { id: s.id, plan: plan ? plan.name : "Tiffin", meals: arr(s.meals), left, total: +s.mealsTotal || 0, status: s.status === "stopped" ? "stopped" : left > 0 ? "active" : "finished", way: s.way || "pickup", upcoming };
  }) };
}
async function handleCustTiffin(req, env, c) {
  let b = {}; try { b = await req.json(); } catch (e) { return json({ error: "bad request" }, 400); }
  const st = (await readOne(env, c.outlet, "settings_v1")).value || {};
  if (st.tiffinOn !== true) return json({ error: "Tiffin service is off." }, 403);
  const d = String(b.date || ""), m = String(b.meal || ""), sid = String(b.subId || "");
  if (!/^\d{4}-\d\d-\d\d$/.test(d) || !TF_ORDER.includes(m)) return json({ error: "bad request" }, 400);
  if (d > addDay(istDay(0), 2)) return json({ error: "Too far ahead." }, 400);
  if (!tfOpenS(st, d, m)) return json({ error: "Choices for this meal are closed. Please call the cafe." }, 409);
  const sub = arr((await readOne(env, c.outlet, "tiffinsubs_v1")).value).find((s) => s && s.id === sid && s.customerId === c.cid);
  if (!sub || !tfDueS(sub, d, m)) return json({ error: "No tiffin for you at this meal." }, 404);
  const mn = tfMenuForS(arr((await readOne(env, c.outlet, "tiffinmenu_v1")).value), d, m), choices = {};
  for (const g of arr(mn && mn.groups)) { const v = b.choices && b.choices[g.id]; if (v != null && !arr(g.options).includes(v)) return json({ error: "That option is not on the menu." }, 400); if (v != null) choices[g.id] = String(v); }
  const id = sid + "|" + d + "|" + m;
  for (let tries = 0; tries < 4; tries++) {
    const cur = await readOne(env, c.outlet, "tiffinpicks_v1"), list = arr(cur.value).slice();
    let rec = list.find((x) => x && x.id === id);
    if (!rec) { rec = { id, subId: sid, date: d, meal: m }; list.push(rec); }
    Object.assign(rec, { choices, skip: b.skip === true, by: "customer", byName: sub.name || "", at: Date.now() });
    const w = await writeOne(env, c.outlet, "tiffinpicks_v1", list, cur.rev);
    if (w.tooBig) return json({ error: "Storage full." }, 507);
    if (!w.conflict) return json({ ok: true });
  }
  return json({ error: "Busy, please try again." }, 503);
}
// Staff: give a customer app access (returns the code once), or take it away.
async function handleCustCodes(req, env, url, path, who) {
  const outlet = outletOf(url);
  if (!outlet || !canUseOutlet(who, outlet)) return json({ error: "not allowed" }, 403);
  const rule = ruleFor(who, "customers_v1");
  if (req.method === "GET") {
    if (!rule) return json({ error: "not allowed" }, 403);
    const rows = (await env.DB.prepare("SELECT customer_id, created_at FROM cust_codes WHERE outlet = ?").bind(outlet).all()).results || [];
    return json({ access: rows.map((r) => ({ customerId: r.customer_id, since: r.created_at })) });
  }
  if (!(rule === "rw" || rule === "append")) return json({ error: "This login can't give customers app access." }, 403);
  let body = {};
  try { body = await req.json(); } catch (e) { /* empty */ }
  const cid = String(body.customerId || "");
  if (path === "/api/cust/revoke") {
    await env.DB.prepare("DELETE FROM cust_codes WHERE outlet = ? AND customer_id = ?").bind(outlet, cid).run();
    return json({ ok: true });
  }
  const cust = arr((await readOne(env, outlet, "customers_v1")).value).find((x) => x && String(x.id) === cid);
  if (!cust) return json({ error: "Save the customer first." }, 400);
  const phone = phoneKey(cust.phone);
  if (!phone) return json({ error: "Add the customer's 10-digit phone number first." }, 400);
  const clash = await env.DB.prepare("SELECT customer_id FROM cust_codes WHERE outlet = ? AND phone = ? AND customer_id != ?").bind(outlet, phone, cid).first();
  if (clash) return json({ error: "Another customer here already has app access with this phone number." }, 400);
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000, code = String(n).padStart(6, "0"), salt = newSalt();
  const old = await env.DB.prepare("SELECT ver FROM cust_codes WHERE outlet = ? AND customer_id = ?").bind(outlet, cid).first();
  await env.DB.prepare("INSERT OR REPLACE INTO cust_codes (outlet, customer_id, phone, salt, hash, ver, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(outlet, cid, phone, salt, await hashPassword(code, salt), Math.max(old ? +old.ver + 1 : 1, Date.now()), Date.now()).run();   // never reuse a version: old phones stay signed out
  return json({ ok: true, code, phone });
}
// Menu photos (only ones an active dish uses) can be shown to a signed-in customer.
async function custPhotoAllowed(env, c, id) {
  const menu = arr((await readOne(env, c.outlet, "menu_v1")).value);
  return menu.some((m) => m && m.active !== false && (m.photo === "/api/photos/" + id || m.thumb === "/api/photos/" + id));
}

// ---- store logins (owner only) ----
async function handleUsers(req, env, path) {
  if (req.method === "GET" && path === "/api/users") {
    const rows = await env.DB.prepare("SELECT login, outlet, name, access, created_at FROM users ORDER BY outlet, login").all();
    return json({ users: rows.results });
  }
  if (req.method === "POST" && path === "/api/users") {
    let body;
    try { body = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
    const login = cleanLogin(body.login), outlet0 = String(body.outlet || "").trim(), name = String(body.name || "").trim().slice(0, 60);
    const password = body.password === undefined || body.password === null ? "" : String(body.password);
    const access = ACCESS_LEVELS.indexOf(body.access) >= 0 ? body.access : null;
    if (!validLogin(login)) return json({ error: "Login ID: 3-32 letters, numbers, dot, dash or underscore (not 'owner' or 'admin')." }, 400);
    let outlet = outlet0;
    const parts = outlet.split(",").map((x) => x.trim()).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i);
    if (parts.length > 1) {
      if (parts.length > 30 || parts.some((x) => !/^[a-z0-9_-]{1,40}$/i.test(x) || x === "_global")) return json({ error: "Pick the stores again." }, 400);
      if (!MULTI_ACCESS[access]) return json({ error: "Only a partner, investor or area manager login can be for several stores." }, 400);
      outlet = parts.join(",");
    } else if (parts.length === 1) outlet = parts[0];
    if (!(/^[a-z0-9_-]{1,40}$/i.test(outlet) || outlet === "*" || parts.length > 1) || outlet === "_global") return json({ error: "Pick a store." }, 400);
    if (outlet === "*" && access !== "partner" && access !== "investor" && access !== "area") return json({ error: "Only a partner, investor or area manager login can be for all stores." }, 400);
    const cur = await env.DB.prepare("SELECT login, access FROM users WHERE login = ?").bind(login).first();
    if (!cur && password.length < 6) return json({ error: "Password must be at least 6 characters." }, 400);
    if (password && password.length < 6) return json({ error: "Password must be at least 6 characters." }, 400);
    if (!cur) {
      const salt = newSalt();
      // ver starts at the current time, not 1: re-creating a deleted login must not revive its old cookies.
      await env.DB.prepare("INSERT INTO users (login, outlet, name, salt, hash, ver, created_at, access) VALUES (?, ?, ?, ?, ?, " + Date.now() + ", ?, ?)")
        .bind(login, outlet, name, salt, await hashPassword(password, salt), Date.now(), access || "manager").run();
    } else if (password) {
      const salt = newSalt();
      await env.DB.prepare("UPDATE users SET outlet = ?, name = ?, salt = ?, hash = ?, ver = ver + 1 WHERE login = ?")
        .bind(outlet, name, salt, await hashPassword(password, salt), login).run();
    } else {
      // Moving a login to another store signs it out; a rename alone doesn't.
      await env.DB.prepare("UPDATE users SET name = ?, ver = CASE WHEN outlet = ? THEN ver ELSE ver + 1 END, outlet = ? WHERE login = ?")
        .bind(name, outlet, outlet, login).run();
    }
    // A new role signs that login out, so it starts again with the new access.
    if (cur && access && access !== (cur.access || "full")) {
      await env.DB.prepare("UPDATE users SET access = ?, ver = ver + 1 WHERE login = ?").bind(access, login).run();
    }
    return json({ ok: true, created: !cur });
  }
  const m = path.match(/^\/api\/users\/([^/]+)$/);
  if (m && req.method === "DELETE") {
    await env.DB.prepare("DELETE FROM users WHERE login = ?").bind(cleanLogin(decodeURIComponent(m[1]))).run();
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
}

async function handleLogoutAll(env) {
  const gen = String((parseInt(await sessionGen(env), 10) || 1) + 1);
  await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('session_gen', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(gen).run();
  return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
}

async function handleOwnPassword(req, env, who) {
  let body;
  try { body = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const row = await env.DB.prepare("SELECT salt, hash, ver FROM users WHERE login = ?").bind(who.login).first();
  if (!row || !safeEqual(await hashPassword(String(body.old || ""), row.salt), row.hash)) return json({ error: "Current password is wrong." }, 401);
  const nw = String(body.new || "");
  if (nw.length < 6) return json({ error: "New password must be at least 6 characters." }, 400);
  const salt = newSalt();
  await env.DB.prepare("UPDATE users SET salt = ?, hash = ?, ver = ver + 1 WHERE login = ?").bind(salt, await hashPassword(nw, salt), who.login).run();
  // Keep this phone signed in with the new version; others are signed out.
  const exp = who.exp || sessionExpiry(Date.now());
  const token = await storeToken(env, who.login, row.ver + 1, exp, await sessionGen(env));
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(req, token, exp) });
}

// ---- data ----
async function readAll(env, outlet, since) {
  const rows = await env.DB.prepare(
    "SELECT k.key AS key, k.rev AS rev, k.updated_at AS updated_at, c.idx AS idx, c.data AS data " +
    "FROM kv k JOIN kv_chunks c ON c.outlet = k.outlet AND c.key = k.key " +
    "WHERE k.outlet = ? AND k.updated_at > ? ORDER BY k.key, c.idx"
  ).bind(outlet, since).all();
  const parts = {};
  for (const r of rows.results) {
    const p = parts[r.key] || (parts[r.key] = { rev: r.rev, chunks: [] });
    p.chunks.push(r.data);
  }
  const items = {};
  for (const k of Object.keys(parts)) {
    try { items[k] = { rev: parts[k].rev, value: JSON.parse(parts[k].chunks.join("")) }; }
    catch (e) { /* half-written value can't happen inside a batch; skip if it somehow does */ }
  }
  return items;
}

async function readOne(env, outlet, key) {
  const items = await env.DB.prepare(
    "SELECT k.rev AS rev, c.data AS data FROM kv k JOIN kv_chunks c ON c.outlet = k.outlet AND c.key = k.key " +
    "WHERE k.outlet = ? AND k.key = ? ORDER BY c.idx"
  ).bind(outlet, key).all();
  if (!items.results.length) {
    const r = await env.DB.prepare("SELECT rev FROM kv WHERE outlet = ? AND key = ?").bind(outlet, key).first();
    return { rev: r ? r.rev : 0, value: null };
  }
  return { rev: items.results[0].rev, value: JSON.parse(items.results.map((r) => r.data).join("")) };
}

async function writeOne(env, outlet, key, value, baseRev) {
  const text = JSON.stringify(value);
  if (text.length > MAX_VALUE_CHARS) return { tooBig: true };
  const wid = crypto.randomUUID();
  const now = Date.now();
  const has = "EXISTS (SELECT 1 FROM kv WHERE outlet = ? AND key = ? AND wid = ?)";
  const stmts = [
    env.DB.prepare("INSERT OR IGNORE INTO kv (outlet, key, rev, wid, updated_at) VALUES (?, ?, 0, '', 0)").bind(outlet, key),
    // Only the writer that saw the current revision wins; the rest get a 409.
    env.DB.prepare("UPDATE kv SET rev = rev + 1, wid = ?, updated_at = ? WHERE outlet = ? AND key = ? AND rev = ?")
      .bind(wid, now, outlet, key, baseRev),
    env.DB.prepare(`DELETE FROM kv_chunks WHERE outlet = ? AND key = ? AND ${has}`).bind(outlet, key, outlet, key, wid)
  ];
  for (let i = 0, idx = 0; i < text.length || idx === 0; i += CHUNK_CHARS, idx++) {
    stmts.push(env.DB.prepare(`INSERT INTO kv_chunks (outlet, key, idx, data) SELECT ?, ?, ?, ? WHERE ${has}`)
      .bind(outlet, key, idx, text.slice(i, i + CHUNK_CHARS), outlet, key, wid));
  }
  const res = await env.DB.batch(stmts);
  if (!res[1].meta || res[1].meta.changes !== 1) return { conflict: true };
  return { rev: baseRev + 1 };
}

function validKey(k) { return /^[a-z0-9_]{1,40}$/.test(k); }

async function handleData(req, env, url, path, who) {
  const outlet = outletOf(url);
  if (!outlet) return json({ error: "bad outlet" }, 400);
  if (!canUseOutlet(who, outlet)) {
    return json({ error: "This login can only open its own store.", outlet: who.outlet }, 403);
  }

  if (req.method === "GET" && path === "/api/data") {
    const serverTime = Date.now();
    const since = parseInt(url.searchParams.get("since") || "0", 10) || 0;
    const items = await readAll(env, outlet, since);
    // A login for chosen stores sees only those stores in the store list.
    const oset = outletSet(who);
    if (oset && outlet === "_global" && items.outlets_v1 && Array.isArray(items.outlets_v1.value)) items.outlets_v1.value = items.outlets_v1.value.filter((o) => o && oset.indexOf(o.id) >= 0);
    if (!isFull(who) || featuresLimit(who)) {
      for (const k of Object.keys(items)) {
        const v = readView(ruleFor(who, k), items[k].value, who);
        if (v === undefined) delete items[k]; else items[k].value = v;
      }
    }
    return json({ items, serverTime });
  }

  const m = path.match(/^\/api\/data\/([^/]+)$/);
  if (m && req.method === "PUT") {
    const key = m[1];
    if (!validKey(key)) return json({ error: "bad key" }, 400);
    let body;
    try { body = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
    const baseRev = Number.isInteger(body.baseRev) ? body.baseRev : 0;
    const sent = body.value === undefined ? null : body.value;
    const rule = ruleFor(who, key);
    if (!rule || rule === "r" || rule === "staffpub" || rule === "settingspub" || rule === "cashbill") return json({ error: "This login can't change this.", readOnly: true }, 403);
    if (key === TRANSFER_KEY) return json({ error: "Transfers change only through Send / Receive.", readOnly: true }, 403);
    if (outlet === "_global" && who.role !== "owner") return json({ error: "Only the owner can change the store list.", readOnly: true }, 403);
    const cur = await readOne(env, outlet, key);
    if (cur.rev !== baseRev) return json({ conflict: true, rev: cur.rev, value: isFull(who) ? cur.value : readView(rule, cur.value, who) }, 409);
    if (who.role === "owner" && needsCode(key, cur.value, sent) && (await ownerTotp(env)) && !(await steppedUp(req, env)))
      return json({ error: "Enter your 6-digit two-step code to change past records or partner money.", needCode: true }, 403);
    let value = sent;
    if (key === "pos_v1") {
      const pw = await poWrite(env, outlet, cur.value, sent, who);
      if (pw.error) return json({ error: pw.error, readOnly: true }, 403);
      value = pw.value;
    } else if (rule === "poappend") {
      value = await poAppendWrite(env, outlet, cur.value, sent, who);
    } else if (rule === "mytasks") {
      const tw = await myTasksWrite(env, outlet, cur.value, sent, who);
      if (tw.error) return json({ error: tw.error, readOnly: true }, 403);
      value = tw.value;
    } else if (!isFull(who) || isViewOnly(who)) {
      const mw = mergeWrite(rule, cur.value, sent, who);
      if (mw.error) return json({ error: mw.error, readOnly: true }, 403);
      value = mw.value;
    }
    const r = await writeOne(env, outlet, key, value, baseRev);
    if (r.tooBig) return json({ error: "too big" }, 413);
    if (r.conflict) {
      const now = await readOne(env, outlet, key);
      return json({ conflict: true, rev: now.rev, value: isFull(who) ? now.value : readView(rule, now.value, who) }, 409);
    }
    // Who changed what, for the owner's activity log (owner PIN saves are logged without counts).
    try {
      const d = who.role === "owner" ? { added: -1, changed: -1, removed: -1 } : diffCounts(cur.value, value);
      if (d.added || d.changed || d.removed) {
        await env.DB.prepare("INSERT INTO audit (ts, outlet, key, who, access, added, changed, removed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(Date.now(), outlet, key, who.role === "owner" ? "owner" : who.login, accessOf(who), d.added, d.changed, d.removed).run();
      }
    } catch (e) { /* the log never blocks a save */ }
    return isFull(who) ? json({ rev: r.rev }) : json({ rev: r.rev, value: readView(rule, value, who) });
  }
  return json({ error: "not found" }, 404);
}

// ---- transfers between outlets (central kitchen / central store → outlets) ----
// One entry, kept in transfers_v1 of BOTH outlets, written only here so the two copies always match:
// { id, date, from, fromName, to, toName, lines:[{ item, ingId, qty, unit, rate }], total, note, by, at,
//   status:"sent"|"received"|"cancelled", recvBy, recvAt, recvDate, recvNote }.
// Send: owner, full access, manager / area manager, chef, store keeper of the sending outlet. Receive: the same posts
// at the receiving outlet. Cancel: the sender while not received yet (the owner any time).
const TRANSFER_KEY = "transfers_v1";
const TRANSFER_POSTS = { owner: true, full: true, manager: true, chef: true };
function mayTransfer(who) { const a = accessOf(who); return !isViewOnly(who) && (who.role === "owner" || !!TRANSFER_POSTS[baseRole(a)] || a === "store"); }
async function transferEdit(env, outlet, fn) {
  for (let i = 0; i < 5; i++) {
    const cur = await readOne(env, outlet, TRANSFER_KEY);
    const next = fn(arr(cur.value).slice());
    if (next === null) return { error: "Transfer not found." };
    const r = await writeOne(env, outlet, TRANSFER_KEY, next, cur.rev);
    if (!r.conflict) return r.tooBig ? { error: "too big" } : { ok: true, value: next, rev: r.rev };
  }
  return { error: "Busy, try again." };
}
async function handleTransfer(req, env, who) {
  let b = {}; try { b = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  if (!mayTransfer(who)) return json({ error: "This login can't send or receive transfers.", readOnly: true }, 403);
  const outlets = arr((await readOne(env, "_global", "outlets_v1")).value);
  const nameOf = (id) => { const o = outlets.find((x) => x && x.id === id); return o ? o.name : (id === "rimjhim" ? "Rimjhim Cafe" : ""); };
  const okId = (id) => typeof id === "string" && /^[a-z0-9_-]{1,40}$/i.test(id) && id !== "_global" && !!nameOf(id);
  const by = who.role === "owner" ? "Owner" : (who.name || who.login || "");
  if (b.action === "send") {
    const from = String(b.from || ""), to = String(b.to || "");
    if (!okId(from) || !okId(to) || from === to) return json({ error: "Pick the outlet to send to." }, 400);
    if (!canUseOutlet(who, from)) return json({ error: "This login can't send from that outlet." }, 403);
    const lines = arr(b.lines).slice(0, 200).map((l) => ({ item: String((l && l.item) || "").trim().slice(0, 80), ingId: String((l && l.ingId) || "").slice(0, 40),
      qty: Math.round((+l.qty || 0) * 1000) / 1000, unit: String((l && l.unit) || "").slice(0, 20), rate: Math.round((+l.rate || 0) * 100) / 100 }))
      .filter((l) => l.item && l.qty > 0 && l.rate >= 0);
    if (!lines.length) return json({ error: "Add at least one item with a quantity." }, 400);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || "") ? b.date : istDay(0);
    if (date > istDay(0)) return json({ error: "The date can't be in the future." }, 400);
    if (date < istDay(-1) && who.role !== "owner") return json({ error: "Only the owner can enter a transfer for an older date." }, 403);
    if (who.role === "owner" && date < istDay(-1) && (await ownerTotp(env)) && !(await steppedUp(req, env)))
      return json({ error: "Enter your 6-digit two-step code to enter an older transfer.", needCode: true }, 403);
    const rec = { id: crypto.randomUUID().replace(/-/g, "").slice(0, 16), date, from, fromName: nameOf(from), to, toName: nameOf(to), lines,
      total: Math.round(lines.reduce((a, l) => a + l.qty * l.rate, 0) * 100) / 100, note: String(b.note || "").slice(0, 200), by, at: Date.now(), status: "sent" };
    const a = await transferEdit(env, from, (v) => v.concat([rec]));
    if (a.error) return json({ error: a.error }, 409);
    const c = await transferEdit(env, to, (v) => v.concat([rec]));
    if (c.error) { await transferEdit(env, from, (v) => v.filter((x) => x && x.id !== rec.id)); return json({ error: c.error }, 409); }
    return json({ ok: true, transfer: rec, value: a.value, rev: a.rev });
  }
  if (b.action === "receive" || b.action === "cancel") {
    const outlet = String(b.outlet || ""), id = String(b.id || "");
    if (!okId(outlet) || !canUseOutlet(who, outlet)) return json({ error: "not allowed" }, 403);
    const t = arr((await readOne(env, outlet, TRANSFER_KEY)).value).find((x) => x && x.id === id);
    if (!t) return json({ error: "Transfer not found." }, 404);
    let patch;
    if (b.action === "receive") {
      if (t.to !== outlet) return json({ error: "Only the outlet it was sent to can receive it." }, 403);
      if (t.status !== "sent") return json({ error: t.status === "received" ? "Already received." : "This transfer was cancelled." }, 409);
      patch = { status: "received", recvBy: by, recvAt: Date.now(), recvDate: istDay(0), recvNote: String(b.note || "").slice(0, 200) };
    } else {
      if (t.from !== outlet) return json({ error: "Only the sending outlet can cancel it." }, 403);
      if (t.status === "cancelled") return json({ error: "Already cancelled." }, 409);
      if (t.status === "received" && who.role !== "owner") return json({ error: "Already received — only the owner can cancel it now." }, 403);
      if (who.role === "owner" && (t.status === "received" || t.date < istDay(-1)) && (await ownerTotp(env)) && !(await steppedUp(req, env)))
        return json({ error: "Enter your 6-digit two-step code to cancel this transfer.", needCode: true }, 403);
      patch = { status: "cancelled", cancelBy: by, cancelAt: Date.now() };
    }
    const upd = (v) => { const i = v.findIndex((x) => x && x.id === id); if (i < 0) return v; v[i] = Object.assign({}, v[i], patch); return v; };
    const r1 = await transferEdit(env, outlet, upd);
    if (r1.error) return json({ error: r1.error }, 409);
    await transferEdit(env, outlet === t.from ? t.to : t.from, upd);
    return json({ ok: true, value: r1.value, rev: r1.rev });
  }
  return json({ error: "bad action" }, 400);
}

async function handleExport(env, url, who) {
  const outlet = outletOf(url);
  if (!outlet) return json({ error: "bad outlet" }, 400);
  if (!canUseOutlet(who, outlet) || !isFull(who) || (who.feat && !who.feat.backup)) return json({ error: "not allowed" }, 403);
  const items = await readAll(env, outlet, -1);
  const out = { exportedAt: new Date().toISOString(), outlet };
  for (const k of Object.keys(items)) out[k] = items[k].value;
  return json(out, 200, { "Content-Disposition": `attachment; filename="${outlet}_cloud_export.json"` });
}

// ---- staff check-in with face + place ----
// The phone sends the face numbers (from face-api on the phone), its GPS and the selfie's photo id.
// The face is compared with the registered one and the place with the cafe's saved location here,
// so a phone can only send what it sees, not decide the result. A passing check-in marks the day Present.
const FACE_MATCH = 0.5;
function metersBetween(a, b, c, d) { const R = 6371000, r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2); return 2 * R * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y)); }
async function handleCheckin(req, env, url, who) {
  const outlet = outletOf(url);
  if (!outlet || !canUseOutlet(who, outlet)) return json({ error: "not allowed" }, 403);
  let b = {}; try { b = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const s = arr((await readOne(env, outlet, "staff_v1")).value).find((x) => x && x.id === String(b.staffId || ""));
  if (!s || s.status === "Left") return json({ error: "Staff member not found." }, 404);
  const st = (await readOne(env, outlet, "settings_v1")).value || {};
  const rec = { id: crypto.randomUUID().replace(/-/g, "").slice(0, 16), staffId: s.id, name: s.name || "", date: istDay(0), time: istHM(), at: Date.now(), by: who.login || who.name || who.role };
  if (typeof b.photo === "string" && /^\/api\/photos\/[a-f0-9]{32}$/.test(b.photo)) rec.photo = b.photo;
  const d = Array.isArray(b.desc) && b.desc.length === 128 && b.desc.every((v) => typeof v === "number" && isFinite(v)) ? b.desc : null;
  if (!Array.isArray(s.faceDesc) || s.faceDesc.length !== 128) { rec.faceOk = null; rec.faceNote = "no face registered"; }
  else if (!d) { rec.faceOk = null; rec.faceNote = "face checker didn't run"; }
  else { let t = 0; for (let i = 0; i < 128; i++) t += (d[i] - s.faceDesc[i]) ** 2; rec.faceDist = Math.round(Math.sqrt(t) * 1000) / 1000; rec.faceOk = rec.faceDist < FACE_MATCH; }
  const loc = st.outletLoc, lat = +b.lat, lng = +b.lng, acc = Math.max(0, Math.round(+b.acc || 0));
  if (isFinite(lat) && isFinite(lng) && b.lat != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) { rec.lat = Math.round(lat * 1e5) / 1e5; rec.lng = Math.round(lng * 1e5) / 1e5; rec.acc = acc; }
  if (!loc || !isFinite(+loc.lat)) { rec.locOk = null; rec.locNote = "cafe location not set"; }
  else if (rec.lat == null) { rec.locOk = false; rec.locNote = String(b.locError || "no location from the phone").slice(0, 120); }
  else { rec.dist = Math.round(metersBetween(+loc.lat, +loc.lng, lat, lng)); rec.locOk = rec.dist - Math.min(acc, 100) <= (+loc.radius || 100); }
  let att = null;
  for (let tries = 0; tries < 4; tries++) {
    const cur = await readOne(env, outlet, "checkins_v1"), list = arr(cur.value);
    const mine = list.filter((c) => c && c.staffId === s.id && c.date === rec.date).sort((x, y) => (x.at || 0) - (y.at || 0)), last = mine[mine.length - 1];
    rec.kind = last && last.kind === "in" ? "out" : "in";
    if (last && rec.at - (last.at || 0) < 60000) return json({ error: (last.kind === "in" ? "Already checked in" : "Already checked out") + " at " + last.time + ". Wait a minute to change it." }, 409);
    const keepFrom = istDayOffset(-120);
    const next = list.filter((c) => c && c.date >= keepFrom).concat([rec]);
    const w = await writeOne(env, outlet, "checkins_v1", next, cur.rev);
    if (w.tooBig) return json({ error: "Storage full." }, 507);
    if (!w.conflict) break;
    if (tries === 3) return json({ error: "Busy, please try again." }, 503);
  }
  // A check-in that passes both checks marks the day Present (a status already set by a person stays).
  if (rec.kind === "in" && rec.faceOk !== false && rec.locOk !== false && rec.faceOk !== null) {
    for (let tries = 0; tries < 4; tries++) {
      const cur = await readOne(env, outlet, "attendance_v1"), list = arr(cur.value);
      if (list.some((a) => a && a.date === rec.date && a.staffId === s.id)) break;
      att = { id: "att_" + rec.date + "_" + s.id, date: rec.date, staffId: s.id, status: "Present", via: "face", checkinId: rec.id, time: rec.time };
      const w = await writeOne(env, outlet, "attendance_v1", list.concat([att]), cur.rev);
      if (!w.conflict) break; att = null;
    }
  }
  return json({ ok: true, checkin: rec, attendance: att });
}
function istDayOffset(n) { return istDay(n); }

// ---- bill details (cafe name / address on customer bill PDFs) ----
// Counter logins can't change settings, but they may save the bill details once when none are set,
// so the address typed on the first bill PDF is kept for every phone. Owner / partners / managers can
// always change them (also from Counter settings).
async function handleBillInfo(req, env, url, who) {
  const outlet = outletOf(url);
  if (!outlet || !canUseOutlet(who, outlet)) return json({ error: "not allowed" }, 403);
  let b = {}; try { b = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const clean = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
  const info = { name: clean(b.name, 80), address: clean(b.address, 240), phone: clean(b.phone, 40), gstin: clean(b.gstin, 20).toUpperCase(), footer: clean(b.footer, 120) };
  if (!info.address) return json({ error: "Type the cafe address." }, 400);
  const boss = isFull(who) || baseRole(accessOf(who)) === "manager";
  for (let tries = 0; tries < 4; tries++) {
    const cur = await readOne(env, outlet, "settings_v1"), st = Object.assign({}, cur.value || {});
    const old = st.billInfo || {};
    if (old.address && !boss) return json({ error: "The bill details are already set. Ask the owner or manager to change them." }, 403, {});
    st.billInfo = Object.assign({}, old, info, { footer: info.footer || old.footer || "" });
    const w = await writeOne(env, outlet, "settings_v1", st, cur.rev);
    if (w.tooBig) return json({ error: "Storage full." }, 507);
    if (!w.conflict) return json({ ok: true, billInfo: st.billInfo });
  }
  return json({ error: "Busy, please try again." }, 503);
}

// ---- photos ----
async function handlePhotoUpload(req, env, url, who) {
  const outlet = outletOf(url);
  if (!outlet) return json({ error: "bad outlet" }, 400);
  if (!canUseOutlet(who, outlet)) return json({ error: "not allowed" }, 403);
  let body;
  try { body = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl || ""));
  if (!m) return json({ error: "Not an image." }, 400);
  const bin = atob(m[2]);
  if (bin.length > MAX_PHOTO_BYTES) return json({ error: "Photo too large." }, 413);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const id = crypto.randomUUID().replace(/-/g, "");
  await env.DB.prepare("INSERT INTO photos (id, outlet, mime, data, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(id, outlet, m[1], bytes, Date.now()).run();
  return json({ url: "/api/photos/" + id });
}

// ---- copy the menu from another outlet (owner / partner) ----
// POST /api/menucopy?outlet=<to> { from, old:"off"|"delete" }  or  { undo:true }
// Dishes come with their photos (copied into this outlet), SOP step photos and recipes. Recipe ingredients are matched
// by name; ones this outlet lacks are added (no stock). A dish with the same name keeps this outlet's id, so its sales
// history stays linked. Dishes not on the other menu are switched off (or deleted). The menu before is kept for Undo.
async function copyPhotoTo(env, url, fromOutlet, toOutlet, cache) {
  const m = /^\/api\/photos\/([a-f0-9]{32})$/.exec(String(url || ""));
  if (!m) return url ? null : url;
  if (cache[m[1]] !== undefined) return cache[m[1]];
  const id = crypto.randomUUID().replace(/-/g, "");
  const r = await env.DB.prepare("INSERT INTO photos (id, outlet, mime, data, created_at) SELECT ?, ?, mime, data, ? FROM photos WHERE id = ? AND outlet = ?")
    .bind(id, toOutlet, Date.now(), m[1], fromOutlet).run();
  return (cache[m[1]] = (r.meta && r.meta.changes) ? "/api/photos/" + id : null);
}
async function handleMenuCopy(req, env, url, who) {
  const to = outletOf(url);
  if (!to || to === "_global" || !canUseOutlet(who, to) || !isFull(who) || accessOf(who) === "full") return json({ error: "Only the owner or a partner can copy a menu." }, 403);
  let body = {};
  try { body = await req.json(); } catch (e) { /* empty */ }
  const cur = await readOne(env, to, "menu_v1");
  if (body.undo) {
    const bak = await readOne(env, to, "menubak_v1");
    if (!bak.value || !Array.isArray(bak.value.menu)) return json({ error: "Nothing to undo." }, 400);
    const w = await writeOne(env, to, "menu_v1", bak.value.menu, cur.rev);
    if (w.conflict || w.tooBig) return json({ error: "The menu changed just now. Try again." }, 409);
    await writeOne(env, to, "menubak_v1", null, bak.rev);
    return json({ ok: true, undone: true, count: bak.value.menu.length });
  }
  const from = String(body.from || "");
  if (!from || from === to || from === "_global" || !canUseOutlet(who, from)) return json({ error: "Pick another outlet to copy from." }, 400);
  const src = arr((await readOne(env, from, "menu_v1")).value).filter((m) => m && m.name);
  if (!src.length) return json({ error: "That outlet has no dishes yet." }, 400);
  const srcIng = arr((await readOne(env, from, "ingredients_v1")).value);
  const ingDoc = await readOne(env, to, "ingredients_v1"), ings = arr(ingDoc.value).slice();
  const old = arr(cur.value), photos = {}, key = (n) => String(n || "").trim().toLowerCase();
  const nid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const today = istDay(0);
  let ingAdded = 0, photoCount = 0;
  const ingFor = async (id) => {
    const si = srcIng.find((x) => x && x.id === id); if (!si || !si.name) return null;
    const have = ings.find((x) => x && key(x.name) === key(si.name)); if (have) return have.id;
    const copy = Object.assign({}, si, { id: nid(), openingStock: 0, openingDate: today, photo: si.photo ? await copyPhotoTo(env, si.photo, from, to, photos) : si.photo });
    ings.push(copy); ingAdded++; return copy.id;
  };
  const used = {}, out = [];
  for (const m of src) {
    const same = old.find((o) => o && key(o.name) === key(m.name) && !used[o.id]);
    const d = Object.assign({}, m, { id: same ? same.id : nid() }); delete d.soldOut;
    if (same) used[same.id] = 1;
    if (m.photo) { d.photo = await copyPhotoTo(env, m.photo, from, to, photos); if (d.photo) photoCount++; }
    if (m.thumb && m.thumbFor === m.photo && d.photo) { d.thumb = await copyPhotoTo(env, m.thumb, from, to, photos); d.thumbFor = d.thumb ? d.photo : ""; }
    else { delete d.thumb; delete d.thumbFor; }
    if (Array.isArray(m.sop)) d.sop = await Promise.all(m.sop.map(async (st) => (st && st.photo) ? Object.assign({}, st, { photo: await copyPhotoTo(env, st.photo, from, to, photos) }) : st));
    if (Array.isArray(m.recipe)) {
      const rec = [];
      for (const r of m.recipe) { if (!r) continue; if (!r.ingredientId) { rec.push(r); continue; } const iid = await ingFor(r.ingredientId); if (iid) rec.push(Object.assign({}, r, { ingredientId: iid })); }
      d.recipe = rec;
    }
    out.push(d);
  }
  const leftover = old.filter((o) => o && !used[o.id]);
  const fromName = (arr((await readOne(env, "_global", "outlets_v1")).value).find((o) => o && o.id === from) || {}).name || from;
  const keepOff = body.old === "delete" ? [] : leftover.map((o) => Object.assign({}, o, o.active === false ? {} : { active: false,
    offBy: who.role === "owner" ? "Owner" : (who.name || who.login), offAt: Date.now(), offWhy: "not on " + fromName + "’s menu (Copy menu from another outlet)" }));
  const next = out.concat(keepOff);
  const bakDoc = await readOne(env, to, "menubak_v1");
  await writeOne(env, to, "menubak_v1", { at: Date.now(), from, menu: old }, bakDoc.rev);
  if (ingAdded) {
    const wi = await writeOne(env, to, "ingredients_v1", ings, ingDoc.rev);
    if (wi.conflict || wi.tooBig) return json({ error: "Stock items changed just now. Try again." }, 409);
  }
  const w = await writeOne(env, to, "menu_v1", next, cur.rev);
  if (w.tooBig) return json({ error: "The menu is too big to save." }, 413);
  if (w.conflict || w.tooBig) return json({ error: "The menu changed just now. Try again." }, 409);
  return json({ ok: true, copied: out.length, kept: out.filter((d) => old.some((o) => o && o.id === d.id)).length, photos: photoCount,
    ingredientsAdded: ingAdded, oldOff: keepOff.length, oldDeleted: body.old === "delete" ? leftover.length : 0 });
}

async function handlePhotoGet(env, id, who) {
  if (!/^[a-f0-9]{32}$/.test(id)) return new Response("Not found", { status: 404 });
  const row = await env.DB.prepare("SELECT outlet, mime, data FROM photos WHERE id = ?").bind(id).first();
  // A store login only sees its own store's bill photos.
  if (!row || !canUseOutlet(who, row.outlet)) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(row.data), {
    headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=31536000, immutable" }
  });
}

// ---- AI note reading ----
// Uses Claude when ANTHROPIC_API_KEY is set; otherwise Cloudflare Workers AI,
// which is free within the account's daily allowance and needs no key.
const FREE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

function aiAvailable(env) { return !!(env.ANTHROPIC_API_KEY || env.AI); }

async function handleAi(req, env) {
  if (!aiAvailable(env)) return json({ error: "AI not configured" }, 503);
  let body;
  try { body = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
  const prompt = String(body.prompt || "");
  if (!prompt || prompt.length > 20000) return json({ error: "bad prompt" }, 400);
  try {
    if (env.ANTHROPIC_API_KEY) {
      const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
      const msg = await client.messages.create({
        model: env.AI_MODEL || "claude-opus-5",
        max_tokens: 16000,
        output_config: { effort: "low" },
        messages: [{ role: "user", content: prompt }]
      });
      if (msg.stop_reason === "refusal") return json({ error: "refused" }, 502);
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      return json({ text });
    }
    const out = await env.AI.run(env.FREE_AI_MODEL || FREE_MODEL, {
      messages: [
        { role: "system", content: "You turn a cafe owner's short notes into data. Reply with only the JSON array asked for - no explanation, no markdown." },
        { role: "user", content: prompt }
      ],
      max_tokens: 4096,
      temperature: 0
    });
    const r = out && out.response;
    const text = typeof r === "string" ? r : JSON.stringify(r);
    return json({ text });
  } catch (e) {
    return json({ error: "AI request failed" }, 502);
  }
}

// ---- import from the old single-file app ----
// The old app's "Cloud sync → Push to cloud" sends every list in one PUT to
// {Backend URL}/api/data?outlet=..., with the API key in an x-api-key header.
// Accept that here (the PIN is the API key) so old data moves over in one tap,
// without copying a backup that phones cut short.
const LEGACY_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-api-key",
  "Access-Control-Max-Age": "86400"
};

function mergeIncoming(current, incoming) {
  if (!Array.isArray(incoming)) {
    if (incoming && typeof incoming === "object" && current && typeof current === "object" && !Array.isArray(current)) {
      return Object.assign({}, current, incoming);
    }
    return incoming === null || incoming === undefined ? current : incoming;
  }
  if (!Array.isArray(current) || !current.length) return incoming;
  const withIds = (a) => a.every((x) => x && typeof x === "object" && x.id !== undefined);
  if (!withIds(current) || !withIds(incoming)) {
    const seen = new Set(current.map((x) => JSON.stringify(x)));
    return current.concat(incoming.filter((x) => !seen.has(JSON.stringify(x))));
  }
  const out = current.slice();
  const at = new Map(out.map((x, i) => [x.id, i]));
  for (const x of incoming) {
    if (at.has(x.id)) out[at.get(x.id)] = x; else out.push(x);
  }
  return out;
}

async function handleLegacyPush(req, env, url) {
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const since = Date.now() - LOGIN_WINDOW_MS;
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_fails WHERE ip = ? AND ts > ?").bind(ip, since).first();
  if (row && row.n >= LOGIN_MAX_FAILS) return json({ error: "Too many wrong attempts. Wait 15 minutes." }, 429, LEGACY_CORS);
  const key = req.headers.get("x-api-key") || "";
  if (!safeEqual(await hmacHex("pin-check", key), await hmacHex("pin-check", env.APP_PIN))) {
    await env.DB.prepare("INSERT INTO login_fails (ip, ts) VALUES (?, ?)").bind(ip, Date.now()).run();
    return json({ error: "Wrong API key - use the app PIN." }, 401, LEGACY_CORS);
  }
  const outlet = outletOf(url);
  if (!outlet) return json({ error: "bad outlet" }, 400, LEGACY_CORS);
  if (req.method === "GET") {
    const items = await readAll(env, outlet, -1);
    const data = {};
    for (const k of Object.keys(items)) data[k] = items[k].value;
    return json({ data }, 200, LEGACY_CORS);
  }
  let body;
  try { body = await req.json(); } catch (e) { return json({ error: "bad json" }, 400, LEGACY_CORS); }
  if (!body || typeof body !== "object") return json({ error: "bad data" }, 400, LEGACY_CORS);
  const counts = {};
  for (const k of Object.keys(body)) {
    if (!validKey(k)) continue;
    for (let attempt = 0; attempt < 5; attempt++) {
      const cur = await readOne(env, outlet, k);
      const r = await writeOne(env, outlet, k, mergeIncoming(cur.value, body[k]), cur.rev);
      if (r.tooBig) return json({ error: "too big: " + k }, 413, LEGACY_CORS);
      if (!r.conflict) break;
    }
    if (Array.isArray(body[k])) counts[k] = body[k].length;
  }
  return json({ ok: true, imported: counts }, 200, LEGACY_CORS);
}

// ---- daily backups ----
// Once a day every store's data is copied into the backups table and kept for 14 days,
// so a bad day (a wrong delete, a lost phone syncing old data) can be undone.
const BACKUP_DAYS = 14;
async function dailyBackup(env) {
  await ensureSchema(env);
  const day = istDay(0);
  const outs = await env.DB.prepare("SELECT DISTINCT outlet FROM kv").all();
  for (const r of outs.results) {
    const items = await readAll(env, r.outlet, -1);
    const data = { backupDay: day, outlet: r.outlet };
    for (const k of Object.keys(items)) data[k] = items[k].value;
    const text = JSON.stringify(data);
    const stmts = [env.DB.prepare("DELETE FROM backups WHERE outlet = ? AND day = ?").bind(r.outlet, day)];
    for (let i = 0, idx = 0; i < text.length; i += CHUNK_CHARS, idx++) {
      stmts.push(env.DB.prepare("INSERT INTO backups (outlet, day, idx, data) VALUES (?, ?, ?, ?)").bind(r.outlet, day, idx, text.slice(i, i + CHUNK_CHARS)));
    }
    await env.DB.batch(stmts);
  }
  await env.DB.prepare("DELETE FROM backups WHERE day < ?").bind(istDay(-BACKUP_DAYS)).run();
  await env.DB.prepare("DELETE FROM audit WHERE ts < ?").bind(Date.now() - 180 * 86400000).run();
}
async function handleBackups(req, env, url, path, who) {
  const outlet = outletOf(url);
  if (!outlet || !canUseOutlet(who, outlet) || !isFull(who) || accessOf(who) === "full" || (who.feat && !who.feat.backup)) return json({ error: "Only the owner or a partner can open server backups." }, 403);
  if (path === "/api/backups") {
    if (req.method === "POST" && who.role === "owner") { await dailyBackup(env); }
    const rows = await env.DB.prepare("SELECT day, SUM(LENGTH(data)) AS size FROM backups WHERE outlet = ? GROUP BY day ORDER BY day DESC").bind(outlet).all();
    return json({ backups: rows.results });
  }
  const m = path.match(/^\/api\/backups\/(\d{4}-\d{2}-\d{2})$/);
  if (m) {
    const rows = await env.DB.prepare("SELECT data FROM backups WHERE outlet = ? AND day = ? ORDER BY idx").bind(outlet, m[1]).all();
    if (!rows.results.length) return json({ error: "No backup for that day." }, 404);
    return new Response(rows.results.map((x) => x.data).join(""), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="${outlet}_backup_${m[1]}.json"` } });
  }
  return json({ error: "not found" }, 404);
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(dailyBackup(env));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(req);

    if (!env.APP_PIN) {
      return json({ error: "The server has no APP_PIN set. Run: npx wrangler secret put APP_PIN" }, 500);
    }
    // The old PIN-header import route reads everything from any website, so it is off
    // unless the server is deliberately configured with ALLOW_LEGACY_PUSH = "1".
    const legacy = env.ALLOW_LEGACY_PUSH === "1" && path === "/api/data" && (req.headers.has("x-api-key") || req.method === "OPTIONS");
    if (legacy && req.method === "OPTIONS") return new Response(null, { status: 204, headers: LEGACY_CORS });
    if (legacy) {
      try { await ensureSchema(env); return await handleLegacyPush(req, env, url); }
      catch (e) { return json({ error: "server error", detail: String(e && e.message || e) }, 500, LEGACY_CORS); }
    }
    // Cookie auth + JSON bodies: reject cross-site writes outright.
    if (req.method !== "GET") {
      const origin = req.headers.get("Origin");
      if (origin && origin !== url.origin) return json({ error: "bad origin" }, 403);
    }
    try {
      await ensureSchema(env);
      if (path === "/api/login" && req.method === "POST") return await handleLogin(req, env);
      if (path === "/api/logout" && req.method === "POST") {
        return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
      }
      // Customer accounts: their own sign-in, cookie and view.
      if (path === "/api/cust/login" && req.method === "POST") return await handleCustLogin(req, env);
      if (path === "/api/cust/logout" && req.method === "POST") return json({ ok: true }, 200, { "Set-Cookie": `${CUST_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
      if (path === "/api/cust/me" && req.method === "GET") {
        const c = await custWho(req, env);
        return c ? await handleCustMe(env, c) : json({ error: "login required" }, 401);
      }
      if (path === "/api/cust/tiffin" && req.method === "POST") {
        const c = await custWho(req, env);
        return c ? await handleCustTiffin(req, env, c) : json({ error: "login required" }, 401);
      }
      if (path.startsWith("/api/cust/photo/") && req.method === "GET") {
        const c = await custWho(req, env), id = path.slice(16);
        if (!c || !/^[A-Za-z0-9_-]{1,80}$/.test(id) || !(await custPhotoAllowed(env, c, id))) return json({ error: "not found" }, 404);
        return await handlePhotoGet(env, id, { role: "store", outlet: c.outlet, login: "customer", access: "billing" });
      }
      const who = await whoIs(req, env);
      if (who) who.feat = await featuresFor(env, who);
      // Errors that happen in the app on someone's phone, so they can be fixed (signed-in users only).
      if (path === "/api/clienterror" && req.method === "POST") {
        const c = who ? null : await custWho(req, env);
        if (!who && !c) return json({ error: "login required" }, 401);
        let b = {}; try { b = await req.json(); } catch (e) { /* empty */ }
        const cut = (v, n) => String(v || "").slice(0, n);
        const by = who ? (who.role === "owner" ? "owner" : who.login) : "customer";
        await env.DB.batch([
          env.DB.prepare("INSERT INTO client_errors (ts, who, msg, src, ver, view, ua) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(Date.now(), by, cut(b.msg, 500), cut(b.src, 200), cut(b.ver, 40), cut(b.view, 40), cut(req.headers.get("User-Agent"), 160)),
          env.DB.prepare("DELETE FROM client_errors WHERE id <= (SELECT MAX(id) - 300 FROM client_errors)")
        ]);
        console.error("app error", by, cut(b.msg, 300), cut(b.src, 120));
        return json({ ok: true });
      }
      if (path === "/api/clienterrors" && req.method === "GET") {
        if (!who) return json({ error: "login required" }, 401);
        if (!isFull(who) || accessOf(who) === "full") return json({ error: "Only the owner or a partner can see app errors." }, 403);
        const rows = await env.DB.prepare("SELECT ts, who, msg, src, ver, view, ua FROM client_errors ORDER BY id DESC LIMIT 100").all();
        return json({ errors: rows.results || [] });
      }
      if (path === "/api/backups" || path.startsWith("/api/backups/")) {
        if (!who) return json({ error: "login required" }, 401);
        return await handleBackups(req, env, url, path, who);
      }
      if (path === "/api/audit" && req.method === "GET") {
        if (!who) return json({ error: "login required" }, 401);
        if (!isFull(who) || accessOf(who) === "full") return json({ error: "Only the owner or a partner can see the activity log." }, 403);
        const o = outletOf(url);
        if (!o || !canUseOutlet(who, o)) return json({ error: "not allowed" }, 403);
        const lim = Math.min(500, Math.max(1, parseInt(url.searchParams.get("limit") || "200", 10) || 200));
        const rows = await env.DB.prepare("SELECT ts, key, who, access, added, changed, removed FROM audit WHERE outlet = ? ORDER BY ts DESC LIMIT ?").bind(o, lim).all();
        return json({ entries: rows.results });
      }
      if (path === "/api/session") {
        if (who) { who.access = accessOf(who); who.features = who.feat; who.perms = permsFor(who); }
        if (who && who.role === "store") who.outletName = await outletNameOf(env, who.outlet);
        let setDev = null;
        if (who && (who.role === "owner" || needsPhone(who.access))) {
          // A phone already signed in (before phone approval existed) is approved on its next start.
          const acct = who.role === "owner" ? "owner" : who.login, dev = await deviceOf(req, env, acct);
          if (!dev) setDev = (await addDevice(req, env, "trusted", acct)).cookie;
          else if (dev.status !== "trusted" && !(await trustedCount(env, acct))) await env.DB.prepare("UPDATE owner_devices SET status = 'trusted' WHERE id = ?").bind(dev.id).run();
          else await env.DB.prepare("UPDATE owner_devices SET last_seen = ? WHERE id = ?").bind(Date.now(), dev.id).run();
          const pn = who.role === "owner" ? await env.DB.prepare("SELECT COUNT(*) AS n FROM owner_devices WHERE status = 'pending'").first()
            : await env.DB.prepare("SELECT COUNT(*) AS n FROM owner_devices WHERE status = 'pending' AND account = ?").bind(acct).first();
          who.pendingPhones = pn ? pn.n : 0;
        }
        return json(Object.assign({ ok: !!who, ai: aiAvailable(env) }, who || {}), who ? 200 : 401, setDev ? { "Set-Cookie": setDev } : {});
      }
      if (!who) return json({ error: "login required" }, 401);
      if (isViewOnly(who) && req.method !== "GET" && !viewOnlyMayPost(path))
        return json({ error: "Partners and investors can view but not change data. Send the owner a correction request instead.", readOnly: true }, 403);

      if (path === "/api/data" || path.startsWith("/api/data/")) return await handleData(req, env, url, path, who);
      if (path === "/api/export" && req.method === "GET") return await handleExport(env, url, who);
      if (path === "/api/photos" && req.method === "POST") return await handlePhotoUpload(req, env, url, who);
      if (path === "/api/checkin" && req.method === "POST") return await handleCheckin(req, env, url, who);
      if (path === "/api/billinfo" && req.method === "POST") return await handleBillInfo(req, env, url, who);
      if (path === "/api/menucopy" && req.method === "POST") return await handleMenuCopy(req, env, url, who);
      if (path === "/api/devices" || path === "/api/devices/recovery") return await handleDevices(req, env, url, path, who);
      if (path === "/api/2fa" || path.startsWith("/api/2fa/")) return await handleTwoStep(req, env, path, who);
      if (path === "/api/transfer" && req.method === "POST") return await handleTransfer(req, env, who);
      if (path === "/api/transfer" && req.method === "GET") {
        // Where a transfer can go: every outlet's id and name (store logins can't read the outlet list itself).
        const list = arr((await readOne(env, "_global", "outlets_v1")).value).filter((o) => o && o.id).map((o) => ({ id: o.id, name: o.name || o.id }));
        return json({ outlets: list.length ? list : [{ id: "rimjhim", name: "Rimjhim Cafe" }], may: mayTransfer(who) });
      }
      if (path === "/api/logout-all" && req.method === "POST") {
        if (who.role !== "owner") return json({ error: "Only the owner can sign out every phone." }, 403);
        return await handleLogoutAll(env);
      }
      if (path === "/api/password" && req.method === "POST") {
        if (who.role !== "store") return json({ error: "The owner PIN is changed with the APP_PIN secret." }, 400);
        return await handleOwnPassword(req, env, who);
      }
      // Owner: which features each role gets.
      if (path === "/api/features") {
        if (who.role !== "owner") return json({ error: "Only the owner can choose what each role gets." }, 403);
        if (req.method === "GET") return json({ config: await featureConfig(env), defaults: FEATURE_DEFAULTS, features: Object.keys(FEATURES) });
        if (req.method === "PUT") {
          let b = {}; try { b = await req.json(); } catch (e) { return json({ error: "bad json" }, 400); }
          const cfg = cleanFeatureConfig(b.config);
          await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('role_features', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(cfg)).run();
          featCache = cfg; featCacheAt = Date.now();
          return json({ ok: true, config: cfg });
        }
      }
      if (path === "/api/users" || path.startsWith("/api/users/")) {
        if (who.role !== "owner") return json({ error: "Only the owner can manage logins." }, 403);
        return await handleUsers(req, env, path);
      }
      if (path === "/api/cust/codes" || path === "/api/cust/code" || path === "/api/cust/revoke") return await handleCustCodes(req, env, url, path, who);
      if (path.startsWith("/api/photos/") && req.method === "GET") return await handlePhotoGet(env, path.slice(12), who);
      if (path === "/api/ai" && req.method === "POST") return await handleAi(req, env);
      return json({ error: "not found" }, 404);
    } catch (e) {
      return json({ error: "server error", detail: String(e && e.message || e) }, 500);
    }
  }
};
