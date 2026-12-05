// Two Perspectives — the three extra activities (Letters, Likes & Dislikes, Quiz).
//
// Everything here is OPTIONAL and sits beside the original site:
//   * its own database tables (names start with x_) — the original tables are never touched
//   * its own switch per activity (config.js master switch + in-app switch in Settings)
//   * each activity is loaded on demand inside try/catch, so a problem in one cannot
//     reach the others or the original site
//   * if the switches can't be read for any reason, every activity is treated as OFF

import * as CFG from "../../config.js";

export const KEYS = ["letters", "likes", "quiz"];
const LOADERS = {
  letters: () => import("./letters.js"),
  likes: () => import("./likes.js"),
  quiz: () => import("./quiz.js"),
};

const FLAGS_SQL = `CREATE TABLE IF NOT EXISTS x_flags (k TEXT PRIMARY KEY, on_flag INTEGER NOT NULL, by_user INTEGER, t INTEGER NOT NULL)`;
const ready = new WeakMap(); // db -> Map(name -> Promise)

function once(db, name, run) {
  let m = ready.get(db);
  if (!m) ready.set(db, (m = new Map()));
  if (!m.has(name)) {
    m.set(
      name,
      Promise.resolve()
        .then(run)
        .catch((e) => {
          m.delete(name);
          throw e;
        })
    );
  }
  return m.get(name);
}

// The master switch in config.js (ACTIVITIES = { letters: true, ... }). Missing = allowed.
function masterOf(key) {
  const cfg = CFG.ACTIVITIES;
  return !(cfg && typeof cfg === "object" && cfg[key] === false);
}

// Effective switches. Any trouble reading them => everything OFF (fail-safe).
export async function readFlags(db) {
  const master = {};
  for (const k of KEYS) master[k] = masterOf(k);
  try {
    await once(db, "flags", () => db.prepare(FLAGS_SQL).run());
    const { results } = await db.prepare("SELECT k, on_flag FROM x_flags").all();
    const rows = new Map(results.map((r) => [r.k, r.on_flag === 1]));
    const flags = {};
    for (const k of KEYS) flags[k] = master[k] && (rows.has(k) ? rows.get(k) : true);
    return { flags, master, failsafe: false };
  } catch (e) {
    console.error("activity switches unreadable — all OFF", e);
    const flags = {};
    for (const k of KEYS) flags[k] = false;
    return { flags, master, failsafe: true };
  }
}

// Bell notifications. Never throws: a notification problem must not break the action that caused it.
async function notify(db, userId, kind, text, link) {
  try {
    const s = await import("./shell.js");
    await once(db, "shell", () => s.ensure(db));
    await s.notify(db, userId, kind, text, link);
  } catch (e) {
    console.error("notify failed", e);
  }
}

async function loadShell(db, file) {
  const mod = await import(file === "owner" ? "./owner.js" : "./shell.js");
  if (file !== "owner") await once(db, "shell", () => mod.ensure(db));
  return mod;
}

async function load(db, key) {
  const mod = await LOADERS[key]();
  await once(db, key, () => mod.ensure(db));
  return mod;
}

export async function handleActivityApi(ctx) {
  const { db, me, path, method, json, HttpError } = ctx;
  try {
    const { flags, master, failsafe } = await readFlags(db);
    const sub = path.replace(/^\/api\/x/, "");

    if (sub === "/flags" && method === "GET") return json({ flags, master, failsafe, owner: me.slot === 1 });

    let m = sub.match(/^\/flags\/(letters|likes|quiz)$/);
    if (m && method === "PUT") {
      const body = await ctx.readJson(ctx.request);
      if (me.slot !== 1) throw new HttpError(403, "owner_only", "Only the owner can switch activities on or off.");
      if (typeof body.on !== "boolean") throw new HttpError(400, "bad_request", "That request wasn't understood.");
      if (failsafe) throw new HttpError(503, "switch_unavailable", "The switches can't be reached right now. Try again in a moment.");
      if (!master[m[1]])
        throw new HttpError(409, "master_off", "This activity is switched off in config.js, so it can't be turned on here.");
      await db
        .prepare("INSERT INTO x_flags (k, on_flag, by_user, t) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET on_flag = excluded.on_flag, by_user = excluded.by_user, t = excluded.t")
        .bind(m[1], body.on ? 1 : 0, me.id, Date.now())
        .run();
      return json({ ok: true, ...(await readFlags(db)) });
    }

    const other = await db.prepare("SELECT id, name FROM users WHERE id <> ? ORDER BY slot LIMIT 1").bind(me.id).first();
    const sctx = { ...ctx, other: other || null, notify: (uid, kind, text, link) => notify(db, uid, kind, text, link) };

    if (sub === "/summary" && method === "GET") {
      const out = { flags, failsafe };
      try {
        out.shell = await (await loadShell(db, "shell")).summary(sctx);
      } catch (e) {
        console.error("shell summary failed", e);
        out.shell = null;
      }
      for (const k of KEYS) {
        if (!flags[k]) continue;
        try {
          out[k] = await (await load(db, k)).summary(sctx);
        } catch (e) {
          console.error(`activity ${k} summary failed`, e);
          out[k] = null;
        }
      }
      return json(out);
    }

    // mood, bell, look preferences, owner tools, "start fresh" (not switchable activities)
    m = sub.match(/^\/(shell|owner|me)(\/.*)?$/);
    if (m) {
      const group = m[1];
      const rest = m[2] || "";
      const useShell = group === "shell" || (group === "owner" && rest === "/site");
      const mod = await loadShell(db, useShell ? "shell" : "owner");
      const res = await mod.handle({ ...sctx, group, sub: rest });
      if (res) return res;
      throw new HttpError(404, "not_found", "Not found.");
    }

    m = sub.match(/^\/(letters|likes|quiz)(\/.*)?$/);
    if (m) {
      const key = m[1];
      if (!flags[key]) throw new HttpError(403, "activity_off", "This activity is switched off right now.");
      const mod = await load(db, key);
      const res = await mod.handle({ ...sctx, sub: m[2] || "" });
      if (res) return res;
    }
    throw new HttpError(404, "not_found", "Not found.");
  } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error("activity error", e);
    return json({ error: "activity_failed", message: "This activity ran into a problem. The rest of the site is fine." }, 500);
  }
}
