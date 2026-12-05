// Two Perspectives — server code (Cloudflare Worker + D1 database).
// Everything under /api/* is handled here. The website itself lives in /public.

import {
  INITIAL_ACCESS_CODE,
  INVITATION_CODE,
  SESSION_DAYS,
  POSITIVE_ADJECTIVES,
  NEGATIVE_ADJECTIVES,
} from "../config.js";
import { computeScore } from "./score.js";

// ---------------------------------------------------------------- constants
const SITE_NAME = "Two Perspectives";
const COOKIE = "tp_session";
const PBKDF2_ITERATIONS = 100000; // the maximum Cloudflare Workers allows
const LIMITS = {
  name: 30,
  minPassword: 8,
  maxPassword: 200,
  word: 24,
  adjectives: 60,
  comment: 3000,
  body: 400000,
  avatar: 200000,
};
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 symbols, no 0/O/1/I
const TEN_MIN = 10 * 60 * 1000;
const FIFTEEN_MIN = 15 * 60 * 1000;

const enc = new TextEncoder();

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Preset adjectives (lower-case lookup so "kind" and "Kind" are the same word).
const PRESETS = new Map();
for (const w of POSITIVE_ADJECTIVES) PRESETS.set(w.toLowerCase(), { word: w, kind: "pos" });
for (const w of NEGATIVE_ADJECTIVES) PRESETS.set(w.toLowerCase(), { word: w, kind: "neg" });

// ------------------------------------------------------------------ schema
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, slot INTEGER NOT NULL UNIQUE CHECK (slot IN (1,2)), name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, recovery_hash TEXT NOT NULL, recovery_salt TEXT NOT NULL, avatar TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, reviewer_id INTEGER NOT NULL REFERENCES users(id), target_id INTEGER NOT NULL REFERENCES users(id), comment TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, UNIQUE (reviewer_id, target_id), CHECK (reviewer_id <> target_id))`,
  `CREATE TABLE IF NOT EXISTS adjectives (review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE, word TEXT NOT NULL, word_key TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('pos','neg')), is_custom INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (review_id, word_key))`,
  `CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS throttle (k TEXT PRIMARY KEY, n INTEGER NOT NULL, t INTEGER NOT NULL)`,
];

const schemaReady = new WeakMap();
function ensureSchema(db) {
  if (!schemaReady.has(db)) {
    const p = db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => {
      schemaReady.delete(db);
      throw e;
    });
    schemaReady.set(db, p);
  }
  return schemaReady.get(db);
}

// ----------------------------------------------------------------- helpers
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

const toHex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const randBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function sha256Hex(text) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

async function pbkdf2(secret, saltHex, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex), iterations },
    key,
    256
  );
  return toHex(new Uint8Array(bits));
}

// Stored as  pbkdf2$<iterations>$<salt>$<hash>
async function hashPassword(password) {
  const salt = toHex(randBytes(16));
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt}$${await pbkdf2(password, salt, PBKDF2_ITERATIONS)}`;
}

async function checkPassword(password, stored) {
  const [scheme, iter, salt, hash] = String(stored).split("$");
  if (scheme !== "pbkdf2") return false;
  const iterations = Math.min(parseInt(iter, 10) || PBKDF2_ITERATIONS, PBKDF2_ITERATIONS);
  return safeEqual(await pbkdf2(password, salt, iterations), hash);
}

function makeRecoveryCode() {
  const bytes = randBytes(16);
  let out = "";
  for (let i = 0; i < 16; i++) {
    out += RECOVERY_ALPHABET[bytes[i] % 32];
    if (i % 4 === 3 && i < 15) out += "-";
  }
  return out;
}
const normalizeRecovery = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

async function newRecoveryRecord() {
  const code = makeRecoveryCode();
  const salt = toHex(randBytes(16));
  const hash = await sha256Hex(salt + normalizeRecovery(code)); // 80 random bits: no stretching needed
  return { code, salt, hash };
}

function getCookie(req, name) {
  const header = req.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

const sessionCookie = (token) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`;
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

async function createSession(db, userId) {
  const token = toHex(randBytes(32));
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(Date.now()),
    db
      .prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(token), userId, Date.now() + SESSION_DAYS * 86400000),
  ]);
  return token;
}

async function getAuth(req, db) {
  const token = getCookie(req, COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      "SELECT u.id, u.slot, u.name, u.avatar FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?"
    )
    .bind(tokenHash, Date.now())
    .first();
  return row ? { ...row, tokenHash } : null;
}

function requireAuth(auth) {
  if (!auth) throw new HttpError(401, "not_logged_in", "Please log in first.");
  return auth;
}

function checkOrigin(req, url) {
  const origin = req.headers.get("Origin");
  if (origin) {
    let host = null;
    try {
      host = new URL(origin).host;
    } catch {}
    if (host !== url.host) throw new HttpError(403, "forbidden", "Blocked a request from another site.");
  }
  const site = req.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") {
    throw new HttpError(403, "forbidden", "Blocked a request from another site.");
  }
}

async function readJson(req) {
  const type = req.headers.get("Content-Type") || "";
  if (!type.includes("application/json")) throw new HttpError(415, "bad_request", "That request wasn't understood.");
  const text = await req.text();
  if (text.length > LIMITS.body) throw new HttpError(413, "too_big", "That is too large to save.");
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("bad");
    return value;
  } catch {
    throw new HttpError(400, "bad_request", "That request wasn't understood.");
  }
}

const clientIp = (req) => req.headers.get("CF-Connecting-IP") || "local";

// ---- rate limiting (stops password / code guessing)
async function throttleCheck(db, key, max, windowMs) {
  const row = await db.prepare("SELECT n, t FROM throttle WHERE k = ?").bind(key).first();
  if (row && Date.now() - row.t < windowMs && row.n >= max) {
    const mins = Math.max(1, Math.ceil((windowMs - (Date.now() - row.t)) / 60000));
    throw new HttpError(429, "too_many_tries", `Too many tries. Please wait about ${mins} minute${mins === 1 ? "" : "s"} and try again.`);
  }
}
async function throttleFail(db, key, windowMs) {
  const now = Date.now();
  const row = await db.prepare("SELECT n, t FROM throttle WHERE k = ?").bind(key).first();
  if (row && now - row.t < windowMs) {
    await db.prepare("UPDATE throttle SET n = n + 1 WHERE k = ?").bind(key).run();
  } else {
    await db
      .prepare("INSERT INTO throttle (k, n, t) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = 1, t = excluded.t")
      .bind(key, now)
      .run();
  }
}
const throttleClear = (db, key) => db.prepare("DELETE FROM throttle WHERE k = ?").bind(key).run();

// ---- validation
function cleanName(value) {
  if (typeof value !== "string") throw new HttpError(400, "bad_name", "Please enter a name.");
  const name = value.replace(/\s+/g, " ").trim();
  if (!name) throw new HttpError(400, "bad_name", "Please enter a name.");
  if ([...name].length > LIMITS.name) throw new HttpError(400, "bad_name", `Names can be up to ${LIMITS.name} characters.`);
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new HttpError(400, "bad_name", "That name has characters we can't use.");
  return name;
}

function cleanPassword(value) {
  if (typeof value !== "string" || value.length < LIMITS.minPassword) {
    throw new HttpError(400, "bad_password", `Your password needs at least ${LIMITS.minPassword} characters.`);
  }
  if (value.length > LIMITS.maxPassword) throw new HttpError(400, "bad_password", "That password is too long.");
  return value;
}

function cleanAvatar(value) {
  if (value === null || value === undefined || value === "") return null;
  if (
    typeof value !== "string" ||
    value.length > LIMITS.avatar ||
    !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  ) {
    throw new HttpError(400, "bad_avatar", "That picture couldn't be used. Try a different image.");
  }
  return value;
}

function cleanWord(value) {
  if (typeof value !== "string") return null;
  const word = value.replace(/\s+/g, " ").trim();
  if (!word || [...word].length > LIMITS.word || /[\u0000-\u001f\u007f]/.test(word)) return null;
  return word;
}

const placeholderCode = (c) => !c || /^CHANGE-ME/i.test(String(c));
const setupNeeded = () => placeholderCode(INITIAL_ACCESS_CODE) || placeholderCode(INVITATION_CODE);
const sameCode = (a, b) => safeEqual(String(a || "").trim().toLowerCase(), String(b || "").trim().toLowerCase());

async function logActivity(db, actorId, kind) {
  const now = Date.now();
  const last = await db
    .prepare("SELECT id, kind, created_at FROM activity WHERE actor_id = ? ORDER BY id DESC LIMIT 1")
    .bind(actorId)
    .first();
  if (last && last.kind === kind && now - last.created_at < TEN_MIN) {
    await db.prepare("UPDATE activity SET created_at = ? WHERE id = ?").bind(now, last.id).run();
  } else {
    await db.prepare("INSERT INTO activity (actor_id, kind, created_at) VALUES (?, ?, ?)").bind(actorId, kind, now).run();
  }
  await db.prepare("DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY id DESC LIMIT 50)").run();
}

const phaseFor = (count) => (count === 0 ? "first" : count === 1 ? "second" : "closed");

// ----------------------------------------------------------------- handlers
async function handleState(db, auth) {
  const { results } = await db.prepare("SELECT id, name, avatar FROM users ORDER BY slot").all();
  return json({
    siteName: SITE_NAME,
    phase: phaseFor(results.length),
    setupNeeded: setupNeeded(),
    profiles: results,
    me: auth ? { id: auth.id, name: auth.name, avatar: auth.avatar } : null,
    presets: { positive: POSITIVE_ADJECTIVES, negative: NEGATIVE_ADJECTIVES },
    limits: LIMITS,
  });
}

async function handleRegister(req, db) {
  const body = await readJson(req);
  if (setupNeeded()) {
    throw new HttpError(
      503,
      "setup_needed",
      "This site isn't set up yet. The owner needs to change the two access codes in config.js first."
    );
  }
  const key = `reg:${clientIp(req)}`;
  await throttleCheck(db, key, 10, FIFTEEN_MIN);

  const { count } = await db.prepare("SELECT COUNT(*) AS count FROM users").first();
  if (count >= 2) throw new HttpError(403, "registration_closed", "Registration is closed. Both people have already joined.");

  const expected = count === 0 ? INITIAL_ACCESS_CODE : INVITATION_CODE;
  if (!sameCode(body.code, expected)) {
    await throttleFail(db, key, FIFTEEN_MIN);
    throw new HttpError(403, "bad_code", count === 0 ? "That access code isn't right." : "That invitation code isn't right.");
  }

  const name = cleanName(body.name);
  const password = cleanPassword(body.password);
  const avatar = cleanAvatar(body.avatar);
  const nameKey = name.toLowerCase();
  const taken = await db.prepare("SELECT id FROM users WHERE name_key = ?").bind(nameKey).first();
  if (taken) throw new HttpError(409, "name_taken", "That name is already taken. Please choose a different one.");

  const now = Date.now();
  const recovery = await newRecoveryRecord();
  let userId;
  try {
    const res = await db
      .prepare(
        "INSERT INTO users (slot, name, name_key, pass_hash, recovery_hash, recovery_salt, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(count + 1, name, nameKey, await hashPassword(password), recovery.hash, recovery.salt, avatar, now, now)
      .run();
    userId = res.meta.last_row_id;
  } catch {
    // Two people racing for the same slot: the database allows only one.
    throw new HttpError(409, "registration_closed", "Someone just registered in that spot. Please refresh the page.");
  }
  await throttleClear(db, key);
  await logActivity(db, userId, "joined");
  const token = await createSession(db, userId);
  return json(
    { me: { id: userId, name, avatar }, recoveryCode: recovery.code },
    201,
    { "Set-Cookie": sessionCookie(token) }
  );
}

async function handleLogin(req, db) {
  const body = await readJson(req);
  const user = await db.prepare("SELECT id, name, avatar, pass_hash FROM users WHERE id = ?").bind(Number(body.userId)).first();
  if (!user) throw new HttpError(404, "no_such_profile", "That profile doesn't exist.");
  if (typeof body.password !== "string" || !body.password) throw new HttpError(400, "bad_password", "Please enter your password.");

  const key = `login:${user.id}:${clientIp(req)}`;
  await throttleCheck(db, key, 6, FIFTEEN_MIN);
  if (!(await checkPassword(body.password, user.pass_hash))) {
    await throttleFail(db, key, FIFTEEN_MIN);
    throw new HttpError(401, "wrong_password", "That password isn't right.");
  }
  await throttleClear(db, key);
  const token = await createSession(db, user.id);
  return json({ me: { id: user.id, name: user.name, avatar: user.avatar } }, 200, { "Set-Cookie": sessionCookie(token) });
}

async function handleLogout(db, auth) {
  if (auth) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(auth.tokenHash).run();
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie() });
}

async function handleRecover(req, db) {
  const body = await readJson(req);
  const user = await db
    .prepare("SELECT id, name, avatar, recovery_hash, recovery_salt FROM users WHERE id = ?")
    .bind(Number(body.userId))
    .first();
  if (!user) throw new HttpError(404, "no_such_profile", "That profile doesn't exist.");
  const newPassword = cleanPassword(body.newPassword);

  const key = `recover:${user.id}:${clientIp(req)}`;
  await throttleCheck(db, key, 5, FIFTEEN_MIN);
  const attempt = await sha256Hex(user.recovery_salt + normalizeRecovery(body.recoveryCode));
  if (!safeEqual(attempt, user.recovery_hash)) {
    await throttleFail(db, key, FIFTEEN_MIN);
    throw new HttpError(403, "bad_recovery_code", "That recovery code isn't right.");
  }
  await throttleClear(db, key);

  const recovery = await newRecoveryRecord(); // the used code stops working
  await db.batch([
    db
      .prepare("UPDATE users SET pass_hash = ?, recovery_hash = ?, recovery_salt = ?, updated_at = ? WHERE id = ?")
      .bind(await hashPassword(newPassword), recovery.hash, recovery.salt, Date.now(), user.id),
    db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id), // log out every old device
  ]);
  const token = await createSession(db, user.id);
  return json(
    { me: { id: user.id, name: user.name, avatar: user.avatar }, recoveryCode: recovery.code },
    200,
    { "Set-Cookie": sessionCookie(token) }
  );
}

async function loadCounts(db) {
  const { results } = await db
    .prepare(
      "SELECT r.target_id AS target, a.kind AS kind, COUNT(*) AS c FROM adjectives a JOIN reviews r ON r.id = a.review_id GROUP BY r.target_id, a.kind"
    )
    .all();
  const map = new Map();
  for (const row of results) {
    const entry = map.get(row.target) || { pos: 0, neg: 0 };
    entry[row.kind] = row.c;
    map.set(row.target, entry);
  }
  return map;
}

async function handleDashboard(db, auth) {
  const users = (await db.prepare("SELECT id, slot, name, avatar FROM users ORDER BY slot").all()).results;
  const counts = await loadCounts(db);
  const reviews = (
    await db.prepare("SELECT target_id, reviewer_id, updated_at, LENGTH(comment) AS comment_length FROM reviews").all()
  ).results;
  const profiles = users.map((u) => {
    const c = counts.get(u.id) || { pos: 0, neg: 0 };
    const about = reviews.find((r) => r.target_id === u.id);
    return {
      id: u.id,
      slot: u.slot,
      name: u.name,
      avatar: u.avatar,
      isMe: u.id === auth.id,
      pos: c.pos,
      neg: c.neg,
      score: computeScore(c.pos, c.neg),
      reviewUpdatedAt: about ? about.updated_at : null,
      hasReview: !!about && (c.pos + c.neg > 0 || about.comment_length > 0),
    };
  });
  const activity = (
    await db.prepare("SELECT id, actor_id, kind, created_at FROM activity ORDER BY created_at DESC, id DESC LIMIT 15").all()
  ).results.map((a) => ({ id: a.id, actorId: a.actor_id, kind: a.kind, at: a.created_at }));
  return json({ me: { id: auth.id, name: auth.name }, phase: phaseFor(users.length), profiles, activity });
}

// What the OTHER person wrote about `targetId`.
async function buildProfile(db, targetId, viewerId) {
  const target = await db.prepare("SELECT id, name, avatar FROM users WHERE id = ?").bind(targetId).first();
  if (!target) throw new HttpError(404, "no_such_profile", "That profile doesn't exist.");
  const reviewer = await db.prepare("SELECT id, name FROM users WHERE id <> ? LIMIT 1").bind(targetId).first();
  const review = await db.prepare("SELECT id, comment, updated_at FROM reviews WHERE target_id = ?").bind(targetId).first();
  let positive = [];
  let negative = [];
  if (review) {
    const rows = (
      await db
        .prepare("SELECT word, kind, is_custom FROM adjectives WHERE review_id = ? ORDER BY position, rowid")
        .bind(review.id)
        .all()
    ).results;
    positive = rows.filter((r) => r.kind === "pos").map((r) => ({ word: r.word, custom: !!r.is_custom }));
    negative = rows.filter((r) => r.kind === "neg").map((r) => ({ word: r.word, custom: !!r.is_custom }));
  }
  return {
    id: target.id,
    name: target.name,
    avatar: target.avatar,
    isMe: target.id === viewerId,
    reviewerId: reviewer ? reviewer.id : null,
    reviewerName: reviewer ? reviewer.name : null,
    canEdit: target.id !== viewerId && !!reviewer, // only the OTHER person can edit; nobody edits their own incoming review
    score: computeScore(positive.length, negative.length),
    pos: positive.length,
    neg: negative.length,
    positive,
    negative,
    comment: review ? review.comment : "",
    updatedAt: review ? review.updated_at : null,
    hasReview: !!review && (positive.length + negative.length > 0 || review.comment.length > 0),
  };
}

async function handleProfile(db, auth, id) {
  return json(await buildProfile(db, id, auth.id));
}

async function handleReview(req, db, auth, targetId) {
  if (targetId === auth.id) throw new HttpError(403, "no_self_review", "You can't review yourself.");
  const target = await db.prepare("SELECT id FROM users WHERE id = ?").bind(targetId).first();
  if (!target) throw new HttpError(404, "no_such_profile", "That profile doesn't exist.");

  const body = await readJson(req);
  const comment = typeof body.comment === "string" ? body.comment.replace(/\r\n/g, "\n") : "";
  if (comment.length > LIMITS.comment) {
    throw new HttpError(400, "comment_too_long", `Comments can be up to ${LIMITS.comment} characters.`);
  }
  if (!Array.isArray(body.adjectives) || body.adjectives.length > LIMITS.adjectives * 2) {
    throw new HttpError(400, "bad_request", "That request wasn't understood.");
  }

  const seen = new Set();
  const clean = [];
  for (const item of body.adjectives) {
    const word = cleanWord(item && item.word);
    if (!word) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const preset = PRESETS.get(key);
    if (preset) clean.push({ word: preset.word, key, kind: preset.kind, custom: 0 });
    else if (item.kind === "pos" || item.kind === "neg") clean.push({ word, key, kind: item.kind, custom: 1 });
  }
  if (clean.length > LIMITS.adjectives) {
    throw new HttpError(400, "too_many", `You can pick up to ${LIMITS.adjectives} adjectives.`);
  }

  const now = Date.now();
  const reviewIdOf = "(SELECT id FROM reviews WHERE reviewer_id = ? AND target_id = ?)";
  const statements = [
    db
      .prepare(
        "INSERT INTO reviews (reviewer_id, target_id, comment, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(reviewer_id, target_id) DO UPDATE SET comment = excluded.comment, updated_at = excluded.updated_at"
      )
      .bind(auth.id, targetId, comment, now),
    db.prepare(`DELETE FROM adjectives WHERE review_id = ${reviewIdOf}`).bind(auth.id, targetId),
    ...clean.map((a, i) =>
      db
        .prepare(
          `INSERT INTO adjectives (review_id, word, word_key, kind, is_custom, position) VALUES (${reviewIdOf}, ?, ?, ?, ?, ?)`
        )
        .bind(auth.id, targetId, a.word, a.key, a.kind, a.custom, i)
    ),
  ];
  await db.batch(statements); // one all-or-nothing save
  await logActivity(db, auth.id, "review");
  return json(await buildProfile(db, targetId, auth.id));
}

async function handleUpdateMe(req, db, auth) {
  const body = await readJson(req);
  const current = await db.prepare("SELECT name, avatar FROM users WHERE id = ?").bind(auth.id).first();
  let name = current.name;
  let avatar = current.avatar;
  if ("name" in body) name = cleanName(body.name);
  if ("avatar" in body) avatar = cleanAvatar(body.avatar);
  if (!("name" in body) && !("avatar" in body)) throw new HttpError(400, "bad_request", "Nothing to change.");

  const nameKey = name.toLowerCase();
  const clash = await db.prepare("SELECT id FROM users WHERE name_key = ? AND id <> ?").bind(nameKey, auth.id).first();
  if (clash) throw new HttpError(409, "name_taken", "That name is already taken. Please choose a different one.");

  await db
    .prepare("UPDATE users SET name = ?, name_key = ?, avatar = ?, updated_at = ? WHERE id = ?")
    .bind(name, nameKey, avatar, Date.now(), auth.id)
    .run();
  if (name !== current.name) await logActivity(db, auth.id, "name");
  if (avatar !== current.avatar) await logActivity(db, auth.id, "avatar");
  return json({ me: { id: auth.id, name, avatar } });
}

async function verifyCurrentPassword(req, db, auth, password) {
  const key = `pw:${auth.id}:${clientIp(req)}`;
  await throttleCheck(db, key, 6, FIFTEEN_MIN);
  const row = await db.prepare("SELECT pass_hash FROM users WHERE id = ?").bind(auth.id).first();
  if (typeof password !== "string" || !(await checkPassword(password, row.pass_hash))) {
    await throttleFail(db, key, FIFTEEN_MIN);
    throw new HttpError(403, "wrong_password", "Your current password isn't right.");
  }
  await throttleClear(db, key);
}

async function handleChangePassword(req, db, auth) {
  const body = await readJson(req);
  const next = cleanPassword(body.newPassword);
  await verifyCurrentPassword(req, db, auth, body.currentPassword);
  await db.batch([
    db.prepare("UPDATE users SET pass_hash = ?, updated_at = ? WHERE id = ?").bind(await hashPassword(next), Date.now(), auth.id),
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").bind(auth.id, auth.tokenHash),
  ]);
  return json({ ok: true });
}

async function handleNewRecoveryCode(req, db, auth) {
  const body = await readJson(req);
  await verifyCurrentPassword(req, db, auth, body.password);
  const recovery = await newRecoveryRecord();
  await db
    .prepare("UPDATE users SET recovery_hash = ?, recovery_salt = ? WHERE id = ?")
    .bind(recovery.hash, recovery.salt, auth.id)
    .run();
  return json({ recoveryCode: recovery.code });
}

// ------------------------------------------------------------------- router
async function handleApi(request, env, url) {
  if (!env.DB) {
    throw new HttpError(
      503,
      "database_missing",
      "The database isn't connected yet. Follow the Cloudflare setup steps in the README (Troubleshooting → database)."
    );
  }
  const db = env.DB;
  const method = request.method;
  const path = url.pathname.replace(/\/+$/, "");
  if (method !== "GET" && method !== "HEAD") checkOrigin(request, url);
  await ensureSchema(db);

  if (path === "/api/state" && method === "GET") return handleState(db, await getAuth(request, db));
  if (path === "/api/register" && method === "POST") return handleRegister(request, db);
  if (path === "/api/login" && method === "POST") return handleLogin(request, db);
  if (path === "/api/recover" && method === "POST") return handleRecover(request, db);

  const auth = await getAuth(request, db);
  if (path === "/api/logout" && method === "POST") return handleLogout(db, auth);

  if (path === "/api/dashboard" && method === "GET") return handleDashboard(db, requireAuth(auth));
  if (path === "/api/me" && method === "PATCH") return handleUpdateMe(request, db, requireAuth(auth));
  if (path === "/api/me/password" && method === "POST") return handleChangePassword(request, db, requireAuth(auth));
  if (path === "/api/me/recovery" && method === "POST") return handleNewRecoveryCode(request, db, requireAuth(auth));

  let m = path.match(/^\/api\/profile\/(\d+)$/);
  if (m && method === "GET") return handleProfile(db, requireAuth(auth), Number(m[1]));
  m = path.match(/^\/api\/review\/(\d+)$/);
  if (m && method === "PUT") return handleReview(request, db, requireAuth(auth), Number(m[1]));

  // Optional extra activities (Letters, Likes & Dislikes, Quiz). Loaded on demand and fully
  // fenced off: if anything about them fails, only /api/x/* answers with an error.
  if (path.startsWith("/api/x/")) {
    const user = requireAuth(auth);
    let activities;
    try {
      activities = await import("./activities/index.js");
    } catch (e) {
      console.error("activities failed to load", e);
      throw new HttpError(503, "activities_unavailable", "The extra activities are unavailable right now. The rest of the site is fine.");
    }
    return activities.handleActivityApi({
      request, db, me: user, path, method, json, HttpError, readJson,
      checkPassword, throttleCheck, throttleFail, throttleClear,
    });
  }

  throw new HttpError(404, "not_found", "Not found.");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    }
    try {
      return await handleApi(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.code, message: err.message }, err.status);
      console.error(err);
      return json({ error: "server_error", message: "Something went wrong on the server. Please try again." }, 500);
    }
  },
};
