// The shared "shell": mood status, notification bell, look (theme / layout) preferences.
// Always available to logged-in people; separate from the three switchable activities.
export const THEMES = ["midnight", "rose", "ocean", "forest", "sunset"];
export const LAYOUTS = ["classic", "side"];
export const MOODS = ["😊", "🥰", "😍", "😎", "🤩", "😴", "😌", "🤔", "😅", "😢", "😠", "🤒", "🥳", "💪", "☕", "🌧️"];
const TEN_MIN = 10 * 60 * 1000;

export async function ensure(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS x_mood (user_id INTEGER PRIMARY KEY, emoji TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS x_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, link TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, read_at INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS x_prefs (user_id INTEGER PRIMARY KEY, theme TEXT, layout TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS x_site (k TEXT PRIMARY KEY, v TEXT NOT NULL)`),
  ]);
}

// Adds a line to someone's bell. Same kind of unread note within 10 minutes is merged.
export async function notify(db, userId, kind, text, link = "") {
  const now = Date.now();
  const recent = await db
    .prepare("SELECT id FROM x_notes WHERE user_id = ? AND kind = ? AND link = ? AND read_at IS NULL AND created_at > ? ORDER BY id DESC LIMIT 1")
    .bind(userId, kind, link, now - TEN_MIN)
    .first();
  if (recent) await db.prepare("UPDATE x_notes SET text = ?, created_at = ? WHERE id = ?").bind(text, now, recent.id).run();
  else await db.prepare("INSERT INTO x_notes (user_id, kind, text, link, created_at) VALUES (?, ?, ?, ?, ?)").bind(userId, kind, text, link, now).run();
  await db.prepare("DELETE FROM x_notes WHERE user_id = ? AND id NOT IN (SELECT id FROM x_notes WHERE user_id = ? ORDER BY id DESC LIMIT 40)").bind(userId, userId).run();
}

async function siteDefaults(db) {
  const { results } = await db.prepare("SELECT k, v FROM x_site").all();
  const m = Object.fromEntries(results.map((r) => [r.k, r.v]));
  return {
    theme: THEMES.includes(m.theme) ? m.theme : "midnight",
    layout: LAYOUTS.includes(m.layout) ? m.layout : "classic",
  };
}

export async function summary({ db, me }) {
  const moods = (await db.prepare("SELECT user_id, emoji, note, updated_at FROM x_mood").all()).results;
  const notes = (await db.prepare("SELECT id, kind, text, link, created_at, read_at FROM x_notes WHERE user_id = ? ORDER BY id DESC LIMIT 30").bind(me.id).all()).results;
  const prefs = (await db.prepare("SELECT theme, layout FROM x_prefs WHERE user_id = ?").bind(me.id).first()) || {};
  const site = await siteDefaults(db);
  return {
    owner: me.slot === 1,
    moods: Object.fromEntries(moods.map((m) => [m.user_id, { emoji: m.emoji, note: m.note, at: m.updated_at }])),
    notes: notes.map((n) => ({ id: n.id, kind: n.kind, text: n.text, link: n.link, at: n.created_at, unread: n.read_at === null })),
    unread: notes.filter((n) => n.read_at === null).length,
    site,
    prefs: { theme: THEMES.includes(prefs.theme) ? prefs.theme : null, layout: LAYOUTS.includes(prefs.layout) ? prefs.layout : null },
    options: { themes: THEMES, layouts: LAYOUTS, moods: MOODS },
  };
}

export async function handle({ db, me, other, group, sub, method, request, json, HttpError, readJson }) {
  if (group === "owner" && sub === "/site" && method === "PUT") {
    if (me.slot !== 1) throw new HttpError(403, "owner_only", "Only the owner can do that.");
    const b = await readJson(request);
    for (const [k, list] of [["theme", THEMES], ["layout", LAYOUTS]]) {
      if (b[k] === undefined) continue;
      if (!list.includes(b[k])) throw new HttpError(400, "bad_request", "That request wasn't understood.");
      await db.prepare("INSERT INTO x_site (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, b[k]).run();
    }
    return json({ ok: true, site: await siteDefaults(db) });
  }

  if (sub === "/mood" && method === "PUT") {
    const b = await readJson(request);
    if (b.emoji === null) {
      await db.prepare("DELETE FROM x_mood WHERE user_id = ?").bind(me.id).run();
      return json({ ok: true });
    }
    if (!MOODS.includes(b.emoji)) throw new HttpError(400, "bad_request", "That request wasn't understood.");
    const note = String(b.note ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    await db.prepare("INSERT INTO x_mood (user_id, emoji, note, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET emoji = excluded.emoji, note = excluded.note, updated_at = excluded.updated_at").bind(me.id, b.emoji, note, Date.now()).run();
    if (other) await notify(db, other.id, "mood", `${me.name} is feeling ${b.emoji}${note ? ` · ${note}` : ""}`, "#/dashboard");
    return json({ ok: true });
  }

  if (sub === "/notes/read" && method === "POST") {
    await db.prepare("UPDATE x_notes SET read_at = ? WHERE user_id = ? AND read_at IS NULL").bind(Date.now(), me.id).run();
    return json({ ok: true });
  }

  if (sub === "/prefs" && method === "PUT") {
    const b = await readJson(request);
    const cur = (await db.prepare("SELECT theme, layout FROM x_prefs WHERE user_id = ?").bind(me.id).first()) || { theme: null, layout: null };
    for (const [k, list] of [["theme", THEMES], ["layout", LAYOUTS]]) {
      if (b[k] === undefined) continue;
      if (b[k] !== null && !list.includes(b[k])) throw new HttpError(400, "bad_request", "That request wasn't understood.");
      cur[k] = b[k];
    }
    await db.prepare("INSERT INTO x_prefs (user_id, theme, layout) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET theme = excluded.theme, layout = excluded.layout").bind(me.id, cur.theme, cur.layout).run();
    return json({ ok: true });
  }
  return null;
}
