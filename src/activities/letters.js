// Letters I Never Sent — sealed letters the other person chooses when to open.
const THEMES = ["rose", "gold", "sky", "mint", "violet", "ember"];
const EMOJIS = ["💌", "❤️", "🌹", "🌙", "⭐", "🦋", "🌻", "🕊️", "🔥", "🍃", "☕", "✨"];
const L = { title: 80, body: 5000, perSender: 200 };

export async function ensure(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS x_letters (id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id INTEGER NOT NULL, recipient_id INTEGER NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, theme TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, revealed_at INTEGER, notified INTEGER NOT NULL DEFAULT 0)`
    )
    .run();
}

export async function summary({ db, me }) {
  const sealed = await db.prepare("SELECT COUNT(*) AS n FROM x_letters WHERE recipient_id = ? AND revealed_at IS NULL").bind(me.id).first();
  const { results } = await db
    .prepare("SELECT l.id, l.sender_id, l.theme, l.emoji, u.name AS from_name FROM x_letters l JOIN users u ON u.id = l.sender_id WHERE l.recipient_id = ? AND l.notified = 0 ORDER BY l.id")
    .bind(me.id)
    .all();
  return {
    sealed: sealed.n,
    fresh: results.map((r) => ({ id: r.id, fromId: r.sender_id, fromName: r.from_name, theme: r.theme, emoji: r.emoji })),
  };
}

const clean = (v, max) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);

export async function handle({ db, me, other, sub, method, request, json, HttpError, readJson, notify }) {
  if (sub === "" && method === "GET") {
    const rec = await db.prepare("SELECT * FROM x_letters WHERE recipient_id = ? ORDER BY created_at DESC, id DESC").bind(me.id).all();
    const sent = await db.prepare("SELECT * FROM x_letters WHERE sender_id = ? ORDER BY created_at DESC, id DESC").bind(me.id).all();
    return json({
      me: me.id,
      otherId: other ? other.id : null,
      themes: THEMES,
      emojis: EMOJIS,
      limits: L,
      // A sealed letter's words never leave the server until its recipient opens it.
      received: rec.results.map((r) => {
        const base = { id: r.id, fromId: r.sender_id, theme: r.theme, emoji: r.emoji, createdAt: r.created_at, revealed: r.revealed_at !== null };
        return r.revealed_at === null ? base : { ...base, title: r.title, body: r.body, revealedAt: r.revealed_at };
      }),
      sent: sent.results.map((r) => ({
        id: r.id, toId: r.recipient_id, title: r.title, body: r.body, theme: r.theme, emoji: r.emoji,
        createdAt: r.created_at, revealed: r.revealed_at !== null, revealedAt: r.revealed_at,
      })),
    });
  }

  if (sub === "" && method === "POST") {
    if (!other) throw new HttpError(409, "no_partner", "The other person hasn't joined yet.");
    const b = await readJson(request);
    const body = clean(b.body, L.body);
    const title = clean(b.title, L.title);
    if (!body) throw new HttpError(400, "empty", "Write something in your letter first.");
    const theme = THEMES.includes(b.theme) ? b.theme : THEMES[0];
    const emoji = EMOJIS.includes(b.emoji) ? b.emoji : EMOJIS[0];
    const count = await db.prepare("SELECT COUNT(*) AS n FROM x_letters WHERE sender_id = ?").bind(me.id).first();
    if (count.n >= L.perSender) throw new HttpError(409, "too_many", "That's a lot of letters! Delete an old one to make room.");
    const res = await db
      .prepare("INSERT INTO x_letters (sender_id, recipient_id, title, body, theme, emoji, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(me.id, other.id, title, body, theme, emoji, Date.now())
      .run();
    notify && (await notify(other.id, "letter", `${me.name} sent you a sealed letter`, "#/x/letters"));
    return json({ ok: true, id: res.meta.last_row_id }, 201);
  }

  if (sub === "/seen" && method === "POST") {
    const b = await readJson(request);
    const ids = (Array.isArray(b.ids) ? b.ids : []).filter(Number.isInteger).slice(0, 50);
    if (ids.length)
      await db.prepare(`UPDATE x_letters SET notified = 1 WHERE recipient_id = ? AND id IN (${ids.map(() => "?").join(",")})`).bind(me.id, ...ids).run();
    return json({ ok: true });
  }

  let m = sub.match(/^\/(\d+)\/reveal$/);
  if (m && method === "POST") {
    const id = Number(m[1]);
    const row = await db.prepare("SELECT * FROM x_letters WHERE id = ? AND recipient_id = ?").bind(id, me.id).first();
    if (!row) throw new HttpError(404, "not_found", "That letter isn't here any more.");
    if (row.revealed_at === null)
      await db.prepare("UPDATE x_letters SET revealed_at = ?, notified = 1 WHERE id = ?").bind(Date.now(), id).run();
    const r = await db.prepare("SELECT * FROM x_letters WHERE id = ?").bind(id).first();
    return json({ ok: true, letter: { id: r.id, fromId: r.sender_id, title: r.title, body: r.body, theme: r.theme, emoji: r.emoji, createdAt: r.created_at, revealed: true, revealedAt: r.revealed_at } });
  }

  m = sub.match(/^\/(\d+)$/);
  if (m && method === "DELETE") {
    const res = await db.prepare("DELETE FROM x_letters WHERE id = ? AND sender_id = ?").bind(Number(m[1]), me.id).run();
    if (!res.meta.changes) throw new HttpError(404, "not_found", "That letter isn't here any more.");
    return json({ ok: true });
  }
  return null;
}
