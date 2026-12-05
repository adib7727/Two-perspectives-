// Owner tools and "start fresh". Only ever reached through /api/x/owner/* and /api/x/me/*.
// The owner is person 1 (the one who joined with the initial access code).
const FIFTEEN_MIN = 15 * 60 * 1000;

// Runs one statement, ignoring "no such table" (an activity that was never opened has no table yet).
async function tolerant(db, sql, ...args) {
  try {
    await db.prepare(sql).bind(...args).run();
  } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
  }
}

// Everything this person wrote (their account, name, picture and password stay).
async function wipeWrittenBy(db, id) {
  await tolerant(db, "DELETE FROM x_letters WHERE sender_id = ?", id);
  await tolerant(db, "DELETE FROM x_likes WHERE author_id = ?", id);
  await tolerant(db, "DELETE FROM x_quiz_results WHERE quiz_id IN (SELECT id FROM x_quizzes WHERE creator_id = ?) OR taker_id = ?", id, id);
  await tolerant(db, "DELETE FROM x_quiz_questions WHERE quiz_id IN (SELECT id FROM x_quizzes WHERE creator_id = ?)", id);
  await tolerant(db, "DELETE FROM x_quizzes WHERE creator_id = ?", id);
  await tolerant(db, "DELETE FROM x_mood WHERE user_id = ?", id);
  await tolerant(db, "DELETE FROM x_notes WHERE user_id = ?", id);
  await db.batch([
    db.prepare("DELETE FROM adjectives WHERE review_id IN (SELECT id FROM reviews WHERE reviewer_id = ?)").bind(id),
    db.prepare("DELETE FROM reviews WHERE reviewer_id = ?").bind(id),
    db.prepare("DELETE FROM activity WHERE actor_id = ?").bind(id),
  ]);
}

export async function ensure() {}

export async function handle(ctx) {
  const { db, me, group, sub, method, request, json, HttpError, readJson } = ctx;

  async function confirmPassword(body) {
    const key = `own:${me.id}`;
    await ctx.throttleCheck(db, key, 6, FIFTEEN_MIN);
    const row = await db.prepare("SELECT pass_hash FROM users WHERE id = ?").bind(me.id).first();
    if (typeof body.password !== "string" || !body.password || !(await ctx.checkPassword(body.password, row.pass_hash))) {
      await ctx.throttleFail(db, key, FIFTEEN_MIN);
      throw new HttpError(403, "wrong_password", "That password isn't right.");
    }
    await ctx.throttleClear(db, key);
  }
  const ownerOnly = () => {
    if (me.slot !== 1) throw new HttpError(403, "owner_only", "Only the owner can do that.");
  };

  // Each person can clear what THEY wrote and begin again.
  if (group === "me" && sub === "/reset" && method === "POST") {
    await confirmPassword(await readJson(request));
    await wipeWrittenBy(db, me.id);
    return json({ ok: true });
  }

  // Owner: wipe everything for both people; both accounts stay.
  if (group === "owner" && sub === "/fresh" && method === "POST") {
    ownerOnly();
    await confirmPassword(await readJson(request));
    for (const t of ["x_letters", "x_likes", "x_quiz_results", "x_quiz_questions", "x_quizzes", "x_mood", "x_notes"]) await tolerant(db, `DELETE FROM ${t}`);
    await db.batch([db.prepare("DELETE FROM adjectives"), db.prepare("DELETE FROM reviews"), db.prepare("DELETE FROM activity")]);
    return json({ ok: true });
  }

  // Owner: remove the second person and everything connected to them. Registration reopens.
  if (group === "owner" && sub === "/remove-partner" && method === "POST") {
    ownerOnly();
    const body = await readJson(request);
    const partner = await db.prepare("SELECT id, name FROM users WHERE id <> ? ORDER BY slot LIMIT 1").bind(me.id).first();
    if (!partner) throw new HttpError(409, "no_partner", "There's no second person to remove.");
    if (String(body.confirmName || "").trim().toLowerCase() !== partner.name.toLowerCase())
      throw new HttpError(400, "name_mismatch", `Type ${partner.name}'s name exactly to confirm.`);
    await confirmPassword(body);
    const id = partner.id;
    await wipeWrittenBy(db, id);
    // things the owner wrote that were about them
    await tolerant(db, "DELETE FROM x_letters WHERE recipient_id = ?", id);
    await tolerant(db, "DELETE FROM x_likes WHERE about_id = ?", id);
    await tolerant(db, "DELETE FROM x_prefs WHERE user_id = ?", id);
    // quizzes the owner made were for them, so they go too
    for (const t of ["x_quiz_results", "x_quiz_questions", "x_quizzes"]) await tolerant(db, `DELETE FROM ${t}`);
    await db.batch([
      db.prepare("DELETE FROM adjectives WHERE review_id IN (SELECT id FROM reviews WHERE target_id = ?)").bind(id),
      db.prepare("DELETE FROM reviews WHERE target_id = ?").bind(id),
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
      db.prepare("DELETE FROM users WHERE id = ?").bind(id),
    ]);
    return json({ ok: true, removed: partner.name });
  }
  return null;
}
