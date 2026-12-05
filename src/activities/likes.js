// Things I Like & Dislike About You — free-text lists. Completely separate from the score.
const L = { text: 500, perKind: 100 };

export async function ensure(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS x_likes (id INTEGER PRIMARY KEY AUTOINCREMENT, author_id INTEGER NOT NULL, about_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('like','dislike')), text TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`
    )
    .run();
}

export async function summary({ db }) {
  const { results } = await db.prepare("SELECT author_id, kind, COUNT(*) AS n FROM x_likes GROUP BY author_id, kind").all();
  return { counts: results.map((r) => ({ authorId: r.author_id, kind: r.kind, n: r.n })) };
}

const clean = (v) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, L.text);

export async function handle({ db, me, other, sub, method, request, json, HttpError, readJson, notify }) {
  if (sub === "" && method === "GET") {
    const { results } = await db.prepare("SELECT * FROM x_likes ORDER BY created_at DESC, id DESC").all();
    return json({
      me: me.id,
      otherId: other ? other.id : null,
      limits: L,
      entries: results.map((r) => ({ id: r.id, authorId: r.author_id, aboutId: r.about_id, kind: r.kind, text: r.text, createdAt: r.created_at, updatedAt: r.updated_at })),
    });
  }

  if (sub === "" && method === "POST") {
    if (!other) throw new HttpError(409, "no_partner", "The other person hasn't joined yet.");
    const b = await readJson(request);
    if (b.kind !== "like" && b.kind !== "dislike") throw new HttpError(400, "bad_request", "That request wasn't understood.");
    const text = clean(b.text);
    if (!text) throw new HttpError(400, "empty", "Write something first.");
    const count = await db.prepare("SELECT COUNT(*) AS n FROM x_likes WHERE author_id = ? AND kind = ?").bind(me.id, b.kind).first();
    if (count.n >= L.perKind) throw new HttpError(409, "too_many", "That's the most you can add. Remove one to make room.");
    const now = Date.now();
    const res = await db
      .prepare("INSERT INTO x_likes (author_id, about_id, kind, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(me.id, other.id, b.kind, text, now, now)
      .run();
    notify && (await notify(other.id, "likes", `${me.name} added something to your Likes & Dislikes`, "#/x/likes"));
    return json({ ok: true, id: res.meta.last_row_id }, 201);
  }

  const m = sub.match(/^\/(\d+)$/);
  if (m && method === "PATCH") {
    const text = clean((await readJson(request)).text);
    if (!text) throw new HttpError(400, "empty", "Write something first.");
    const res = await db.prepare("UPDATE x_likes SET text = ?, updated_at = ? WHERE id = ? AND author_id = ?").bind(text, Date.now(), Number(m[1]), me.id).run();
    if (!res.meta.changes) throw new HttpError(404, "not_found", "That entry isn't here any more.");
    return json({ ok: true });
  }
  if (m && method === "DELETE") {
    const res = await db.prepare("DELETE FROM x_likes WHERE id = ? AND author_id = ?").bind(Number(m[1]), me.id).run();
    if (!res.meta.changes) throw new HttpError(404, "not_found", "That entry isn't here any more.");
    return json({ ok: true });
  }
  return null;
}
