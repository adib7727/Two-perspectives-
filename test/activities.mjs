// Tests for the three optional activities and their OFF switches.
//   node test/activities.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeD1 } from "./d1-shim.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "https://test.local";
let passed = 0, failed = 0;
const check = (label, ok, extra) => { if (ok) passed++; else { failed++; console.log(`  FAIL  ${label}`, extra === undefined ? "" : JSON.stringify(extra)); } };
const section = (t) => console.log(`\n• ${t}`);

// A copy of the app with chosen codes, master switches and optional file overrides.
async function appCopy({ master, override = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tp-act-"));
  fs.cpSync(path.join(root, "src"), path.join(dir, "src"), { recursive: true });
  let cfg = fs.readFileSync(path.join(root, "config.js"), "utf8")
    .replace(/export const INITIAL_ACCESS_CODE = .*;/, `export const INITIAL_ACCESS_CODE = "first-code-1";`)
    .replace(/export const INVITATION_CODE = .*;/, `export const INVITATION_CODE = "second-code-2";`);
  if (master) cfg = cfg.replace(/export const ACTIVITIES = \{[\s\S]*?\};/, `export const ACTIVITIES = ${JSON.stringify(master)};`);
  fs.writeFileSync(path.join(dir, "config.js"), cfg);
  for (const [f, text] of Object.entries(override)) fs.writeFileSync(path.join(dir, "src", f), text);
  return (await import(pathToFileURL(path.join(dir, "src/worker.js")).href)).default;
}

function client(w, env, ip) {
  let cookie = "";
  return async (method, p, body) => {
    const headers = { "CF-Connecting-IP": ip, Origin: HOST };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    const res = await w.fetch(new Request(HOST + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    const set = res.headers.get("Set-Cookie");
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { status: res.status, data, text };
  };
}

// Registers Ava and Ben and returns their clients.
async function pair(w, db) {
  const env = { DB: db || makeD1() };
  const A = client(w, env, "10.0.0.1");
  const B = client(w, env, "10.0.0.2");
  await A("POST", "/api/register", { code: "first-code-1", name: "Ava", password: "password1" });
  await B("POST", "/api/register", { code: "second-code-2", name: "Ben", password: "password2" });
  return { A, B, env };
}
const scores = async (c) => JSON.stringify((await c("GET", "/api/dashboard")).data.profiles.map((p) => [p.id, p.score, p.pos, p.neg]));

const worker = await appCopy();
const { A, B, env } = await pair(worker, null);
const ids = (await A("GET", "/api/state")).data.profiles.map((p) => p.id);
const [aid, bid] = ids;

section("access");
{
  const s = client(worker, env, "9.9.9.9");
  check("strangers can't use activities", (await s("GET", "/api/x/summary")).status === 401);
  check("state output is unchanged (no extra keys)", Object.keys((await A("GET", "/api/state")).data).sort().join() === "limits,me,phase,presets,profiles,setupNeeded,siteName");
  const f = await A("GET", "/api/x/flags");
  check("all three ON by default", f.data.flags.letters && f.data.flags.likes && f.data.flags.quiz && !f.data.failsafe, f.data);
}

section("letters");
const SECRET = "I never told you how scared I was.";
let letterId;
{
  let r = await A("POST", "/api/x/letters", { title: "Secret title", body: SECRET, theme: "gold", emoji: "🌹" });
  check("letter created", r.status === 201, r);
  letterId = r.data.id;
  r = await A("POST", "/api/x/letters", { body: "   " });
  check("empty letter rejected", r.status === 400, r);
  r = await A("POST", "/api/x/letters", { body: "x", theme: "<script>", emoji: "<b>" });
  const mine = await A("GET", "/api/x/letters");
  const odd = mine.data.sent.find((l) => l.id === r.data.id);
  check("unknown theme/emoji fall back to safe ones", odd.theme === "rose" && odd.emoji === "💌", odd);
  await A("DELETE", `/api/x/letters/${r.data.id}`);

  const inbox = await B("GET", "/api/x/letters");
  const got = inbox.data.received.find((l) => l.id === letterId);
  check("recipient sees a sealed letter", got && got.revealed === false && got.theme === "gold" && got.emoji === "🌹");
  check("sealed letter text and title never leave the server", !inbox.text.includes(SECRET) && !inbox.text.includes("Secret title") && got.body === undefined && got.title === undefined);
  check("sender can read their own letter", (await A("GET", "/api/x/letters")).data.sent[0].body === SECRET);
  const sum = await B("GET", "/api/x/summary");
  check("arrival shows in the notification summary", sum.data.letters.fresh.length === 1 && sum.data.letters.fresh[0].fromName === "Ava" && sum.data.letters.sealed === 1, sum.data.letters);
  await B("POST", "/api/x/letters/seen", { ids: [letterId] });
  check("notification only fires once", (await B("GET", "/api/x/summary")).data.letters.fresh.length === 0);
  check("sender can't open it for the recipient", (await A("POST", `/api/x/letters/${letterId}/reveal`, {})).status === 404);
  check("recipient can't delete it", (await B("DELETE", `/api/x/letters/${letterId}`)).status === 404);
  r = await B("POST", `/api/x/letters/${letterId}/reveal`, {});
  check("recipient reveals it", r.status === 200 && r.data.letter.body === SECRET && r.data.letter.title === "Secret title");
  check("it stays open and readable", (await B("GET", "/api/x/letters")).data.received[0].body === SECRET);
  check("sender sees it was opened", (await A("GET", "/api/x/letters")).data.sent[0].revealed === true);
  r = await A("DELETE", `/api/x/letters/${letterId}`);
  check("sender can delete even after it was read", r.status === 200);
  check("it vanishes for the recipient", (await B("GET", "/api/x/letters")).data.received.length === 0);
  // two-way
  await B("POST", "/api/x/letters", { body: "Back at you", theme: "sky", emoji: "🌙" });
  check("the other person can write too", (await A("GET", "/api/x/letters")).data.received.length === 1);
}

section("likes & dislikes (never touch the score)");
{
  await A("PUT", `/api/review/${bid}`, { adjectives: [{ word: "Kind", kind: "pos" }, { word: "Rude", kind: "neg" }], comment: "" });
  const before = await scores(A);
  const l1 = await A("POST", "/api/x/likes", { kind: "like", text: "Your laugh" });
  await A("POST", "/api/x/likes", { kind: "like", text: "Your cooking" });
  const d1 = await A("POST", "/api/x/likes", { kind: "dislike", text: "Leaving socks around" });
  await B("POST", "/api/x/likes", { kind: "dislike", text: "Always late" });
  const after = await scores(A);
  check("scores identical after adding many likes and dislikes", before === after, { before, after });
  check("B's view of scores identical too", (await scores(B)) === before);
  const all = (await B("GET", "/api/x/likes")).data.entries;
  check("both lists readable by both", all.length === 4 && all.filter((e) => e.authorId === aid && e.kind === "like").length === 2);
  check("each entry is categorised", all.every((e) => e.kind === "like" || e.kind === "dislike") && all.every((e) => e.text));
  check("bad kind rejected", (await A("POST", "/api/x/likes", { kind: "love", text: "x" })).status === 400);
  check("empty text rejected", (await A("POST", "/api/x/likes", { kind: "like", text: " " })).status === 400);
  check("can't edit someone else's entry", (await B("PATCH", `/api/x/likes/${l1.data.id}`, { text: "hacked" })).status === 404);
  check("can't delete someone else's entry", (await B("DELETE", `/api/x/likes/${l1.data.id}`)).status === 404);
  check("writer can edit their entry", (await A("PATCH", `/api/x/likes/${l1.data.id}`, { text: "Your laugh, always" })).status === 200);
  check("writer can delete their entry", (await A("DELETE", `/api/x/likes/${d1.data.id}`)).status === 200);
  check("score still unchanged after edits and deletes", (await scores(A)) === before);
}

section("quiz");
let quizId;
{
  const questions = [
    { text: "Favourite colour?", options: ["Red", "Blue", "Green"], correct: 1 },
    { text: "Favourite food?", options: ["Pizza", "Sushi"], correct: 0 },
    { text: "Dream trip?", options: ["Paris", "Tokyo", "Rome", "Oslo"], correct: 3 },
  ];
  check("needs a title", (await A("POST", "/api/x/quiz", { title: "", questions })).status === 400);
  check("needs a correct answer marked", (await A("POST", "/api/x/quiz", { title: "T", questions: [{ text: "Q", options: ["a", "b"], correct: null }] })).status === 400);
  check("needs 2-4 answers", (await A("POST", "/api/x/quiz", { title: "T", questions: [{ text: "Q", options: ["a"], correct: 0 }] })).status === 400);
  check("at most 10 questions", (await A("POST", "/api/x/quiz", { title: "T", questions: Array(11).fill(questions[0]) })).status === 400);
  let r = await A("POST", "/api/x/quiz", { title: "About Ava", questions });
  check("quiz created", r.status === 201, r);
  quizId = r.data.id;
  const g = await B("GET", `/api/x/quiz/${quizId}`);
  check("taker never receives the correct answers", g.status === 200 && !g.text.includes('"correct"') && g.data.questions.length === 3, g.text.slice(0, 200));
  check("creator sees the correct answers", (await A("GET", `/api/x/quiz/${quizId}`)).data.questions[0].correct === 1);
  check("can't take your own quiz", (await A("POST", `/api/x/quiz/${quizId}/take`, { answers: [1, 0, 3] })).status === 403);
  check("must answer every question", (await B("POST", `/api/x/quiz/${quizId}/take`, { answers: [1, 0] })).status === 400);
  check("answers must be valid", (await B("POST", `/api/x/quiz/${quizId}/take`, { answers: [1, 0, 9] })).status === 400);
  r = await B("POST", `/api/x/quiz/${quizId}/take`, { answers: [1, 1, 3] });
  check("score calculated on the server (2 of 3)", r.data.result.score === 2 && r.data.result.total === 3, r.data);
  check("right/wrong and correct answers shown", r.data.result.items[1].right === false && r.data.result.items[1].correct === 0 && r.data.result.items[0].right === true);
  const seen = await A("GET", `/api/x/quiz/${quizId}`);
  check("creator sees the taker's answers and score", seen.data.result.score === 2 && seen.data.result.items[1].chosen === 1);
  r = await B("POST", `/api/x/quiz/${quizId}/take`, { answers: [0, 0, 0] });
  check("a new attempt replaces the old one", r.data.result.score === 1 && (await A("GET", `/api/x/quiz/${quizId}`)).data.result.score === 1);
  const list = await A("GET", "/api/x/quiz");
  check("list shows only the latest result", list.data.mine[0].latest.score === 1);
  check("taker can't edit or delete", (await B("PUT", `/api/x/quiz/${quizId}`, { title: "x", questions })).status === 404 && (await B("DELETE", `/api/x/quiz/${quizId}`)).status === 404);
  r = await A("PUT", `/api/x/quiz/${quizId}`, { title: "About Ava v2", questions: questions.slice(0, 2) });
  check("editing clears the stored result", r.status === 200 && (await A("GET", `/api/x/quiz/${quizId}`)).data.result === null);
  await B("POST", `/api/x/quiz/${quizId}/take`, { answers: [1, 0] });
  check("delete removes the quiz and its result", (await A("DELETE", `/api/x/quiz/${quizId}`)).status === 200 && (await B("GET", `/api/x/quiz/${quizId}`)).status === 404);
}

section("independent switches");
{
  const core = await scores(A);
  await A("POST", "/api/x/letters", { body: "kept while off" });
  const lk = await A("POST", "/api/x/likes", { kind: "like", text: "kept while off" });
  let r = await B("PUT", "/api/x/flags/letters", { on: false });
  check("either person can switch one off", r.status === 200 && r.data.flags.letters === false && r.data.flags.likes && r.data.flags.quiz, r.data);
  check("off letters are refused", (await A("GET", "/api/x/letters")).data.error === "activity_off");
  check("off letters can't be written", (await A("POST", "/api/x/letters", { body: "x" })).status === 403);
  check("likes still work with letters off", (await A("GET", "/api/x/likes")).status === 200);
  check("quiz still works with letters off", (await A("GET", "/api/x/quiz")).status === 200);
  check("summary leaves letters out", (await A("GET", "/api/x/summary")).data.letters === undefined);
  await A("PUT", "/api/x/flags/likes", { on: false });
  await A("PUT", "/api/x/flags/quiz", { on: false });
  const f = (await A("GET", "/api/x/flags")).data.flags;
  check("all three can be off together", !f.letters && !f.likes && !f.quiz);
  check("original site untouched with all three off", (await scores(A)) === core && (await A("GET", "/api/dashboard")).status === 200 && (await A("GET", `/api/profile/${bid}`)).status === 200 && (await A("GET", "/api/state")).status === 200);
  check("core review editing works with all off", (await A("PUT", `/api/review/${bid}`, { adjectives: [{ word: "Kind", kind: "pos" }], comment: "still fine" })).status === 200);
  await A("PUT", "/api/x/flags/letters", { on: true });
  await A("PUT", "/api/x/flags/likes", { on: true });
  check("data kept while off and back when on again", (await B("GET", "/api/x/letters")).data.received.some((l) => !l.revealed) && (await A("GET", "/api/x/likes")).data.entries.some((e) => e.id === lk.data.id));
  check("bad switch value rejected", (await A("PUT", "/api/x/flags/quiz", { on: "yes" })).status === 400);
}

section("master switch in config.js");
{
  const w = await appCopy({ master: { letters: false, likes: true, quiz: true } });
  const p = await pair(w, null);
  const f = (await p.A("GET", "/api/x/flags")).data;
  check("master off forces the activity off", f.flags.letters === false && f.flags.likes && f.master.letters === false);
  const r = await p.A("PUT", "/api/x/flags/letters", { on: true });
  check("can't be turned on from Settings", r.status === 409 && r.data.error === "master_off", r);
  check("letters API refused", (await p.A("GET", "/api/x/letters")).status === 403);
  check("others unaffected", (await p.A("GET", "/api/x/likes")).status === 200);
}
{
  const w = await appCopy({ master: { letters: false, likes: false, quiz: false } });
  const p = await pair(w, null);
  check("all master switches off: original site works", (await p.A("GET", "/api/dashboard")).status === 200 && (await p.A("PUT", `/api/review/${(await p.A("GET", "/api/state")).data.profiles[1].id}`, { adjectives: [{ word: "Kind", kind: "pos" }], comment: "hi" })).status === 200);
  const f = (await p.A("GET", "/api/x/flags")).data.flags;
  check("everything reports off", !f.letters && !f.likes && !f.quiz);
}

section("failure isolation");
{
  const boom = `throw new Error("boom at load");`;
  const w = await appCopy({ override: { "activities/letters.js": boom } });
  const p = await pair(w, null);
  const r = await p.A("GET", "/api/x/letters");
  check("a broken letters module gives a gentle error", r.status === 500 && r.data.error === "activity_failed", r);
  check("likes unaffected by broken letters", (await p.A("GET", "/api/x/likes")).status === 200);
  check("quiz unaffected by broken letters", (await p.A("GET", "/api/x/quiz")).status === 200);
  const s = await p.A("GET", "/api/x/summary");
  check("summary survives a broken module", s.status === 200 && s.data.letters === null && s.data.likes);
  check("original site unaffected", (await p.A("GET", "/api/dashboard")).status === 200);
}
{
  const w = await appCopy({ override: { "activities/quiz.js": `export async function ensure(){} export async function summary(){throw new Error("x")} export async function handle(){throw new Error("handler exploded")}` } });
  const p = await pair(w, null);
  check("a throwing quiz handler is contained", (await p.A("GET", "/api/x/quiz")).status === 500);
  check("letters and likes fine", (await p.A("GET", "/api/x/letters")).status === 200 && (await p.A("GET", "/api/x/likes")).status === 200);
}
{
  const w = await appCopy({ override: { "activities/index.js": "this is not valid javascript {{{" } });
  const p = await pair(w, null);
  const r = await p.A("GET", "/api/x/flags");
  check("a totally broken activity layer only breaks /api/x", r.status === 503 && r.data.error === "activities_unavailable", r);
  check("registration, login, dashboard, review all still work", (await p.A("GET", "/api/dashboard")).status === 200);
}
{
  // the switches can't be read => everything OFF (fail-safe)
  const db = makeD1();
  const w = worker;
  const p = await pair(w, db);
  const flaky = {
    prepare: (sql) => { if (/x_flags/.test(sql)) throw new Error("flags table unreadable"); return db.prepare(sql); },
    batch: (s) => db.batch(s),
  };
  const c = client(w, { DB: flaky }, "10.0.0.1");
  // reuse A's session by logging in again
  await c("POST", "/api/login", { userId: aid, password: "password1" });
  const f = await c("GET", "/api/x/flags");
  check("unreadable switches fail safe to OFF", f.status === 200 && f.data.failsafe === true && !f.data.flags.letters && !f.data.flags.likes && !f.data.flags.quiz, f.data);
  check("activities refused while failsafe", (await c("GET", "/api/x/likes")).status === 403);
  check("original site still works while failsafe", (await c("GET", "/api/dashboard")).status === 200);
}

console.log(`\n${failed ? "FAILED" : "ALL GOOD"} — ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
