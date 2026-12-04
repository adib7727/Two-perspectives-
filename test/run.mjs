// Runs the real server code against an in-memory database and checks every rule.
//   node test/run.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeD1 } from "./d1-shim.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "https://test.local";

let passed = 0;
let failed = 0;
function check(label, condition, extra) {
  if (condition) {
    passed++;
  } else {
    failed++;
    console.log(`  FAIL  ${label}`, extra === undefined ? "" : JSON.stringify(extra));
  }
}
const section = (t) => console.log(`\n• ${t}`);

// Copy the app into temp folders with chosen access codes (works whatever codes are in config.js).
function appCopy(first, second) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tp-test-"));
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  for (const f of fs.readdirSync(path.join(root, "src"))) fs.copyFileSync(path.join(root, "src", f), path.join(dir, "src", f));
  const cfg = fs
    .readFileSync(path.join(root, "config.js"), "utf8")
    .replace(/export const INITIAL_ACCESS_CODE = .*;/, `export const INITIAL_ACCESS_CODE = ${JSON.stringify(first)};`)
    .replace(/export const INVITATION_CODE = .*;/, `export const INVITATION_CODE = ${JSON.stringify(second)};`);
  fs.writeFileSync(path.join(dir, "config.js"), cfg);
  return dir;
}
const FIRST_CODE = "alpha-first-9";
const SECOND_CODE = "beta-second-7";
const tmp = appCopy(FIRST_CODE, SECOND_CODE);
const tmpPlaceholder = appCopy("CHANGE-ME-first-person", "CHANGE-ME-second-person");
const worker = (await import(pathToFileURL(path.join(tmp, "src/worker.js")).href)).default;
const placeholderWorker = (await import(pathToFileURL(path.join(tmpPlaceholder, "src/worker.js")).href)).default;
const { computeScore } = await import(pathToFileURL(path.join(root, "src/score.js")).href);

// A little "browser": remembers its own cookie.
function client(w, env, ip = "1.1.1.1") {
  let cookie = "";
  return async function call(method, p, body, opts = {}) {
    const headers = { "CF-Connecting-IP": ip, Origin: HOST };
    if (body !== undefined) headers["Content-Type"] = opts.contentType || "application/json";
    if (cookie && !opts.noCookie) headers.Cookie = cookie;
    if (opts.origin) headers.Origin = opts.origin;
    const res = await w.fetch(new Request(HOST + p, { method, headers, body: body === undefined ? undefined : opts.raw ? body : JSON.stringify(body) }), env);
    const set = res.headers.get("Set-Cookie");
    if (set) cookie = set.startsWith("tp_session=;") ? "" : set.split(";")[0];
    let data = null;
    try {
      data = await res.json();
    } catch {}
    return { status: res.status, data, res };
  };
}

// --------------------------------------------------------------------------
section("score formula");
check("no adjectives → Not Rated", computeScore(0, 0) === null);
check("3 positive, 0 negative → 10", computeScore(3, 0) === 10);
check("3 positive, 1 negative → 6.7", computeScore(3, 1) === 6.7);
check("3 positive, 2 negative → 5", computeScore(3, 2) === 5);
check("0 positive, 2 negative → 0", computeScore(0, 2) === 0);
check("1 positive, 1 negative → 4", computeScore(1, 1) === 4);

// --------------------------------------------------------------------------
section("registration is locked until the codes are changed");
{
  const call = client(placeholderWorker, { DB: makeD1() });
  const r = await call("POST", "/api/register", { code: "CHANGE-ME-first-person", name: "X", password: "password1" });
  check("placeholder codes cannot register", r.status === 503 && r.data.error === "setup_needed", r);
  const s = await call("GET", "/api/state");
  check("state tells the page setup is needed", s.data.setupNeeded === true);
}
{
  const call = client(worker, {});
  const r = await call("GET", "/api/state");
  check("missing database gives a clear message", r.status === 503 && r.data.error === "database_missing", r);
}

// --------------------------------------------------------------------------
const env = { DB: makeD1() };
const A = client(worker, env, "10.0.0.1"); // first person's device
const B = client(worker, env, "10.0.0.2"); // second person's device
const B2 = client(worker, env, "10.0.0.2"); // second person's phone
const stranger = client(worker, env, "9.9.9.9");

section("welcome / state");
let st = await A("GET", "/api/state");
check("starts in 'first' phase with no profiles", st.data.phase === "first" && st.data.profiles.length === 0, st.data);
check("presets are served", st.data.presets.positive.includes("Caring") && st.data.presets.negative.includes("Toxic"));
check("not logged in", st.data.me === null);

section("registration");
let r = await A("POST", "/api/register", { code: "nope", name: "Ava", password: "password1" });
check("wrong initial code rejected", r.status === 403 && r.data.error === "bad_code", r);
r = await A("POST", "/api/register", { code: FIRST_CODE, name: "Ava", password: "short" });
check("short password rejected", r.status === 400, r);
r = await A("POST", "/api/register", { code: FIRST_CODE, name: "   ", password: "password1" });
check("empty name rejected", r.status === 400, r);
r = await A("POST", "/api/register", { code: FIRST_CODE, name: "Ava", password: "password1", avatar: "javascript:alert(1)" });
check("bad avatar rejected", r.status === 400 && r.data.error === "bad_avatar", r);
r = await B("POST", "/api/register", { code: SECOND_CODE, name: "Ben", password: "password2" });
check("invitation code can't be used before the first person joins", r.status === 403, r);

const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
r = await A("POST", "/api/register", { code: FIRST_CODE, name: "Ava", password: "password1", avatar: tinyPng });
check("first person registers with the initial code", r.status === 201 && r.data.me.name === "Ava", r);
check("picture is optional and stored when given", r.data.me.avatar === tinyPng);
check("recovery code looks right", /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(r.data.recoveryCode), r.data);
check("session cookie is HttpOnly + Secure + SameSite", /HttpOnly/.test(r.res.headers.get("Set-Cookie")) && /Secure/.test(r.res.headers.get("Set-Cookie")) && /SameSite=Strict/.test(r.res.headers.get("Set-Cookie")));
const avaRecovery1 = r.data.recoveryCode;

st = await stranger("GET", "/api/state");
check("phase becomes 'second'", st.data.phase === "second" && st.data.profiles.length === 1);
r = await stranger("POST", "/api/register", { code: FIRST_CODE, name: "Eve", password: "password3" });
check("initial code can't be reused by the second person", r.status === 403, r);
r = await B("POST", "/api/register", { code: SECOND_CODE, name: "ava", password: "password2" });
check("duplicate name (any case) rejected", r.status === 409 && r.data.error === "name_taken", r);
r = await B("POST", "/api/register", { code: SECOND_CODE.toUpperCase(), name: "Ben", password: "password2" });
check("second person joins with the invitation code (case-insensitive)", r.status === 201 && r.data.me.name === "Ben", r);
check("avatar defaults to none", r.data.me.avatar === null);
const benRecovery1 = r.data.recoveryCode;
check("each person gets a different recovery code", benRecovery1 !== avaRecovery1);

r = await stranger("POST", "/api/register", { code: SECOND_CODE, name: "Eve", password: "password3" });
check("registration is closed after two people", r.status === 403 && r.data.error === "registration_closed", r);
r = await stranger("POST", "/api/register", { code: FIRST_CODE, name: "Eve", password: "password3" });
check("closed for the initial code too", r.status === 403 && r.data.error === "registration_closed", r);
st = await stranger("GET", "/api/state");
check("phase is 'closed'", st.data.phase === "closed" && st.data.profiles.length === 2);

const avaId = st.data.profiles[0].id;
const benId = st.data.profiles[1].id;

// --------------------------------------------------------------------------
section("login");
r = await stranger("GET", "/api/dashboard");
check("dashboard needs login", r.status === 401);
r = await stranger("POST", "/api/login", { userId: avaId, password: "wrongpass" });
check("wrong password rejected", r.status === 401 && r.data.error === "wrong_password", r);
r = await stranger("POST", "/api/login", { userId: 999, password: "x" });
check("unknown profile rejected", r.status === 404);
r = await B2("POST", "/api/login", { userId: benId, password: "password2" });
check("Ben logs in on a second device", r.status === 200 && r.data.me.id === benId, r);
r = await B2("GET", "/api/dashboard");
check("second device sees the dashboard", r.status === 200);

// throttle: 6 wrong guesses then locked, correct password also blocked from that IP
for (let i = 0; i < 6; i++) await stranger("POST", "/api/login", { userId: avaId, password: "guess" + i });
r = await stranger("POST", "/api/login", { userId: avaId, password: "password1" });
check("too many wrong passwords locks that guesser out", r.status === 429, r);
r = await A("POST", "/api/login", { userId: avaId, password: "password1" });
check("the real owner (other IP) is not locked out", r.status === 200, r);

// --------------------------------------------------------------------------
section("dashboard");
r = await A("GET", "/api/dashboard");
check("both profiles shown with names", r.data.profiles.length === 2 && r.data.profiles[0].name === "Ava" && r.data.profiles[1].name === "Ben", r.data);
check("everyone starts 'Not Rated'", r.data.profiles.every((p) => p.score === null));
check("flags which card is mine", r.data.profiles[0].isMe === true && r.data.profiles[1].isMe === false);
check("someone joined shows in latest updates", r.data.activity.length >= 2);

// --------------------------------------------------------------------------
section("reviews: who can write and edit what");
r = await A("PUT", `/api/review/${avaId}`, { adjectives: [{ word: "Kind", kind: "pos" }], comment: "me" });
check("Ava cannot review herself", r.status === 403 && r.data.error === "no_self_review", r);
r = await B2("PUT", `/api/review/${benId}`, { adjectives: [], comment: "" });
check("Ben cannot review himself", r.status === 403, r);
r = await A("PUT", `/api/review/999`, { adjectives: [], comment: "" });
check("reviewing a missing profile fails", r.status === 404);
r = await stranger("PUT", `/api/review/${benId}`, { adjectives: [{ word: "Kind", kind: "pos" }], comment: "" });
check("logged-out visitor cannot review", r.status === 401 || r.status === 429, r);

r = await A("PUT", `/api/review/${benId}`, {
  adjectives: [
    { word: "Kind", kind: "pos" },
    { word: "caring", kind: "pos" },
    { word: "Toxic", kind: "neg" },
    { word: "Sparkly", kind: "pos" },
    { word: "Grumpy", kind: "neg" },
    { word: "KIND", kind: "pos" },
    { word: "Lazy", kind: "pos" },
  ],
  comment: "Ben is wonderful,\nbut can be grumpy in the mornings.",
});
check("Ava reviews Ben", r.status === 200, r);
check("duplicate words are merged", r.data.positive.filter((p) => p.word.toLowerCase() === "kind").length === 1);
check("preset words keep their real kind (Lazy is negative)", r.data.negative.some((n) => n.word === "Lazy") && !r.data.positive.some((p) => p.word === "Lazy"), r.data);
check("custom adjectives are flagged", r.data.positive.find((p) => p.word === "Sparkly").custom === true && r.data.negative.find((n) => n.word === "Grumpy").custom === true);
check("preset adjectives are not flagged custom", r.data.positive.find((p) => p.word === "Kind").custom === false);
// positives: Kind, Caring, Sparkly = 3 ; negatives: Toxic, Grumpy, Lazy = 3 → 10*3/(3+4.5)=4
check("score = 10×P/(P+1.5×N)", r.data.score === 4 && r.data.pos === 3 && r.data.neg === 3, r.data);
check("comment kept with line breaks", r.data.comment.includes("\n"));

r = await B2("GET", `/api/profile/${benId}`);
check("Ben can read everything written about him", r.status === 200 && r.data.isMe === true && r.data.comment.startsWith("Ben is wonderful") && r.data.positive.length === 3 && r.data.negative.length === 3, r.data);
check("…and sees who wrote it", r.data.reviewerName === "Ava");
check("…but cannot edit his incoming review", r.data.canEdit === false);
check("score on his own profile comes from Ava's adjectives", r.data.score === 4);

r = await A("GET", `/api/profile/${benId}`);
check("Ava (the author) can edit her review of Ben", r.data.canEdit === true);

r = await B2("PUT", `/api/review/${avaId}`, {
  adjectives: [{ word: "Funny", kind: "pos" }, { word: "Loyal", kind: "pos" }, { word: "Impatient", kind: "neg" }],
  comment: "Ava makes me laugh.",
});
check("Ben reviews Ava", r.status === 200 && r.data.score === 5.7, r.data);

// Ava editing her review of Ben never touches Ben's review of her
r = await A("PUT", `/api/review/${benId}`, { adjectives: [{ word: "Kind", kind: "pos" }], comment: "Updated thoughts." });
check("Ava edits her review", r.status === 200 && r.data.score === 10 && r.data.neg === 0 && r.data.pos === 1, r.data);
r = await A("GET", `/api/profile/${avaId}`);
check("Ben's review of Ava is untouched by Ava's edit", r.data.pos === 2 && r.data.neg === 1 && r.data.comment === "Ava makes me laugh." && r.data.score === 5.7, r.data);
check("Ava can read what Ben wrote about her but can't edit it", r.data.canEdit === false && r.data.isMe === true);

// score changes on removal; empty = Not Rated, and everything stays saved
r = await A("PUT", `/api/review/${benId}`, { adjectives: [], comment: "Still thinking." });
check("removing every adjective → Not Rated", r.data.score === null && r.data.pos === 0 && r.data.neg === 0, r.data);
check("comment doesn't affect the score", r.data.comment === "Still thinking.");
r = await B2("GET", `/api/profile/${benId}`);
check("changes are visible to the other person right away", r.data.comment === "Still thinking." && r.data.score === null);
r = await A("PUT", `/api/review/${benId}`, { adjectives: [{ word: "Honest", kind: "pos" }, { word: "Quirky", kind: "pos" }, { word: "Rude", kind: "neg" }], comment: "" });
check("selections save again after removal (custom 'Quirky')", r.data.pos === 2 && r.data.neg === 1 && r.data.score === 5.7, r.data);

section("review limits");
r = await A("PUT", `/api/review/${benId}`, { adjectives: [], comment: "x".repeat(3001) });
check("comment over the limit rejected", r.status === 400, r);
r = await A("PUT", `/api/review/${benId}`, { adjectives: [{ word: "y".repeat(40), kind: "pos" }, { word: "ok", kind: "weird" }], comment: "" });
check("over-long words and unknown kinds are dropped", r.status === 200 && r.data.pos === 0 && r.data.neg === 0, r.data);
r = await A("PUT", `/api/review/${benId}`, "not json", { raw: true, contentType: "text/plain" });
check("non-JSON body rejected", r.status === 415, r);

section("shared updates feed");
r = await B2("GET", "/api/dashboard");
check("scores shown on dashboard", r.data.profiles.find((p) => p.id === avaId).score === 5.7);
check("Ben sees Ava's latest update", r.data.activity.some((a) => a.actorId === avaId && a.kind === "review"), r.data.activity);
check("review activity is merged, not spammed", r.data.activity.filter((a) => a.actorId === avaId && a.kind === "review").length === 1);

// --------------------------------------------------------------------------
section("settings: name and picture");
r = await B2("PATCH", "/api/me", { name: "Benjamin" });
check("change name", r.status === 200 && r.data.me.name === "Benjamin", r);
r = await B2("PATCH", "/api/me", { name: "Ava" });
check("can't take the other person's name", r.status === 409, r);
r = await B2("PATCH", "/api/me", { avatar: tinyPng });
check("change picture", r.status === 200 && r.data.me.avatar === tinyPng && r.data.me.name === "Benjamin", r);
r = await B2("PATCH", "/api/me", { avatar: "data:text/html;base64,AAAA" });
check("non-image picture rejected", r.status === 400);
r = await B2("PATCH", "/api/me", { avatar: null });
check("remove picture", r.status === 200 && r.data.me.avatar === null);
r = await A("GET", `/api/profile/${benId}`);
check("Ava sees Ben's new name", r.data.name === "Benjamin");
r = await B2("PATCH", "/api/me", {});
check("empty update rejected", r.status === 400);

// --------------------------------------------------------------------------
section("settings: password");
r = await B2("POST", "/api/me/password", { currentPassword: "nope-nope", newPassword: "newpassword9" });
check("wrong current password rejected", r.status === 403, r);
r = await B2("POST", "/api/me/password", { currentPassword: "password2", newPassword: "short" });
check("too-short new password rejected", r.status === 400, r);
r = await B2("POST", "/api/me/password", { currentPassword: "password2", newPassword: "newpassword9" });
check("password changed", r.status === 200, r);
const B3 = client(worker, env, "10.0.0.3");
r = await B3("POST", "/api/login", { userId: benId, password: "password2" });
check("old password no longer works", r.status === 401);
r = await B3("POST", "/api/login", { userId: benId, password: "newpassword9" });
check("new password works", r.status === 200);
r = await B2("GET", "/api/dashboard");
check("current device stays logged in", r.status === 200);

// --------------------------------------------------------------------------
section("recovery code");
r = await B2("POST", "/api/me/recovery", { password: "wrong-wrong" });
check("new recovery code needs the password", r.status === 403);
r = await B2("POST", "/api/me/recovery", { password: "newpassword9" });
check("new recovery code issued", r.status === 200 && /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(r.data.recoveryCode), r);
const benRecovery2 = r.data.recoveryCode;
const R = client(worker, env, "10.0.0.7");
r = await R("POST", "/api/recover", { userId: benId, recoveryCode: benRecovery1, newPassword: "resetpassword1" });
check("the OLD recovery code stops working", r.status === 403 && r.data.error === "bad_recovery_code", r);
r = await R("POST", "/api/recover", { userId: benId, recoveryCode: avaRecovery1, newPassword: "resetpassword1" });
check("another person's code doesn't work", r.status === 403, r);
r = await R("POST", "/api/recover", { userId: benId, recoveryCode: benRecovery2.toLowerCase().replace(/-/g, " "), newPassword: "short" });
check("recovery still validates the new password", r.status === 400, r);
r = await R("POST", "/api/recover", { userId: benId, recoveryCode: benRecovery2.toLowerCase().replace(/-/g, " "), newPassword: "resetpassword1" });
check("right code (typed loosely) resets the password", r.status === 200 && r.data.me.id === benId, r);
const benRecovery3 = r.data.recoveryCode;
check("a fresh recovery code replaces the used one", benRecovery3 !== benRecovery2);
r = await R("GET", "/api/dashboard");
check("recovery logs you in", r.status === 200);
r = await B2("GET", "/api/dashboard");
check("other devices are logged out after a reset", r.status === 401);
r = await R("POST", "/api/recover", { userId: benId, recoveryCode: benRecovery2, newPassword: "resetpassword2" });
check("used recovery code can't be used twice", r.status === 403);
const B4 = client(worker, env, "10.0.0.4");
r = await B4("POST", "/api/login", { userId: benId, password: "resetpassword1" });
check("login works with the reset password", r.status === 200);
// recovery guessing is throttled
const G = client(worker, env, "6.6.6.6");
for (let i = 0; i < 5; i++) await G("POST", "/api/recover", { userId: avaId, recoveryCode: "AAAA-BBBB-CCCC-DDD" + i, newPassword: "whatever123" });
r = await G("POST", "/api/recover", { userId: avaId, recoveryCode: avaRecovery1, newPassword: "whatever123" });
check("recovery-code guessing is rate limited", r.status === 429, r);

// --------------------------------------------------------------------------
section("logout and security");
r = await A("POST", "/api/logout", {});
check("logout works", r.status === 200 && /Max-Age=0/.test(r.res.headers.get("Set-Cookie")));
r = await A("GET", "/api/dashboard");
check("logged out afterwards", r.status === 401);
r = await B4("PUT", `/api/review/${avaId}`, { adjectives: [], comment: "" }, { origin: "https://evil.example" });
check("requests from other websites are blocked", r.status === 403, r);
r = await B4("GET", "/api/dashboard", undefined, { noCookie: true });
check("no cookie → no access", r.status === 401);
r = await B4("GET", "/api/nothing-here");
check("unknown API path → 404", r.status === 404);

// all data survived: reviews are still saved
r = await B4("GET", `/api/profile/${benId}`);
check("everything is still saved in the database", r.status === 200 && r.data.hasReview === false && r.data.reviewerName === "Ava");

console.log(`\n${failed === 0 ? "ALL GOOD" : "PROBLEMS FOUND"} — ${passed} passed, ${failed} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
fs.rmSync(tmpPlaceholder, { recursive: true, force: true });
process.exit(failed === 0 ? 0 : 1);
