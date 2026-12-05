// How Well Do You Know Me? — multiple-choice quizzes, scored on the server.
const L = { title: 80, question: 200, option: 120, minOptions: 2, maxOptions: 4, maxQuestions: 10, maxQuizzes: 30 };

export async function ensure(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS x_quizzes (id INTEGER PRIMARY KEY AUTOINCREMENT, creator_id INTEGER NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS x_quiz_questions (id INTEGER PRIMARY KEY AUTOINCREMENT, quiz_id INTEGER NOT NULL, position INTEGER NOT NULL, text TEXT NOT NULL, options_json TEXT NOT NULL, correct INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS x_quiz_results (quiz_id INTEGER PRIMARY KEY, taker_id INTEGER NOT NULL, score INTEGER NOT NULL, total INTEGER NOT NULL, answers_json TEXT NOT NULL, taken_at INTEGER NOT NULL)`),
  ]);
}

export async function summary({ db, me }) {
  const todo = await db
    .prepare("SELECT COUNT(*) AS n FROM x_quizzes q LEFT JOIN x_quiz_results r ON r.quiz_id = q.id WHERE q.creator_id <> ? AND r.quiz_id IS NULL")
    .bind(me.id)
    .first();
  const mineDone = await db
    .prepare("SELECT COUNT(*) AS n FROM x_quizzes q JOIN x_quiz_results r ON r.quiz_id = q.id WHERE q.creator_id = ?")
    .bind(me.id)
    .first();
  const last = await db
    .prepare("SELECT q.title, r.score, r.total, r.taker_id, r.taken_at FROM x_quiz_results r JOIN x_quizzes q ON q.id = r.quiz_id ORDER BY r.taken_at DESC LIMIT 1")
    .first();
  return {
    toTake: todo.n,
    resultsOnMine: mineDone.n,
    latest: last ? { title: last.title, score: last.score, total: last.total, takerId: last.taker_id, at: last.taken_at } : null,
  };
}

const str = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// Validates a quiz sent by the creator. Throws a friendly message for anything off.
function cleanQuiz(b, HttpError) {
  const bad = (m) => new HttpError(400, "bad_quiz", m);
  const title = str(b.title, L.title);
  if (!title) throw bad("Give your quiz a title.");
  if (!Array.isArray(b.questions) || b.questions.length < 1) throw bad("Add at least one question.");
  if (b.questions.length > L.maxQuestions) throw bad(`A quiz can have up to ${L.maxQuestions} questions.`);
  const questions = b.questions.map((q, i) => {
    const text = str(q && q.text, L.question);
    if (!text) throw bad(`Question ${i + 1} needs some text.`);
    const raw = Array.isArray(q.options) ? q.options : [];
    if (raw.length < L.minOptions || raw.length > L.maxOptions) throw bad(`Question ${i + 1} needs ${L.minOptions}–${L.maxOptions} answers.`);
    const options = raw.map((o) => str(o, L.option));
    if (options.some((o) => !o)) throw bad(`Every answer in question ${i + 1} needs some text.`);
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw bad(`Question ${i + 1} has two identical answers.`);
    if (!Number.isInteger(q.correct) || q.correct < 0 || q.correct >= options.length) throw bad(`Mark the correct answer for question ${i + 1}.`);
    return { text, options, correct: q.correct };
  });
  return { title, questions };
}

async function questionsOf(db, quizId) {
  const { results } = await db.prepare("SELECT * FROM x_quiz_questions WHERE quiz_id = ? ORDER BY position").bind(quizId).all();
  return results.map((r) => ({ text: r.text, options: JSON.parse(r.options_json), correct: r.correct }));
}

function resultOf(row, questions) {
  if (!row) return null;
  const chosen = JSON.parse(row.answers_json);
  return {
    takerId: row.taker_id, score: row.score, total: row.total, takenAt: row.taken_at,
    items: questions.map((q, i) => ({ text: q.text, options: q.options, chosen: chosen[i], correct: q.correct, right: chosen[i] === q.correct })),
  };
}

function saveStatements(db, quizId, questions) {
  return questions.map((q, i) =>
    db.prepare("INSERT INTO x_quiz_questions (quiz_id, position, text, options_json, correct) VALUES (?, ?, ?, ?, ?)").bind(quizId, i, q.text, JSON.stringify(q.options), q.correct)
  );
}

export async function handle({ db, me, other, sub, method, request, json, HttpError, readJson, notify }) {
  const notFound = () => new HttpError(404, "not_found", "That quiz isn't here any more.");

  if (sub === "" && method === "GET") {
    const { results } = await db
      .prepare(
        `SELECT q.id, q.creator_id, q.title, q.created_at, q.updated_at,
           (SELECT COUNT(*) FROM x_quiz_questions WHERE quiz_id = q.id) AS n,
           r.score, r.total, r.taken_at, r.taker_id
         FROM x_quizzes q LEFT JOIN x_quiz_results r ON r.quiz_id = q.id ORDER BY q.updated_at DESC, q.id DESC`
      )
      .all();
    const quiz = (r) => ({
      id: r.id, creatorId: r.creator_id, title: r.title, questions: r.n, updatedAt: r.updated_at,
      latest: r.taken_at ? { score: r.score, total: r.total, takenAt: r.taken_at, takerId: r.taker_id } : null,
    });
    return json({
      me: me.id,
      otherId: other ? other.id : null,
      limits: L,
      mine: results.filter((r) => r.creator_id === me.id).map(quiz),
      forMe: results.filter((r) => r.creator_id !== me.id).map(quiz),
    });
  }

  if (sub === "" && method === "POST") {
    if (!other) throw new HttpError(409, "no_partner", "The other person hasn't joined yet.");
    const { title, questions } = cleanQuiz(await readJson(request), HttpError);
    const count = await db.prepare("SELECT COUNT(*) AS n FROM x_quizzes WHERE creator_id = ?").bind(me.id).first();
    if (count.n >= L.maxQuizzes) throw new HttpError(409, "too_many", "That's a lot of quizzes! Delete an old one first.");
    const now = Date.now();
    const res = await db.prepare("INSERT INTO x_quizzes (creator_id, title, created_at, updated_at) VALUES (?, ?, ?, ?)").bind(me.id, title, now, now).run();
    const id = res.meta.last_row_id;
    await db.batch(saveStatements(db, id, questions));
    notify && (await notify(other.id, "quiz", `${me.name} made a quiz for you: “${title}”`, "#/x/quiz"));
    return json({ ok: true, id }, 201);
  }

  const m = sub.match(/^\/(\d+)(?:\/(take))?$/);
  if (!m) return null;
  const id = Number(m[1]);
  const quiz = await db.prepare("SELECT * FROM x_quizzes WHERE id = ?").bind(id).first();

  if (!m[2] && method === "GET") {
    if (!quiz) throw notFound();
    const questions = await questionsOf(db, id);
    const result = resultOf(await db.prepare("SELECT * FROM x_quiz_results WHERE quiz_id = ?").bind(id).first(), questions);
    const mine = quiz.creator_id === me.id;
    return json({
      me: me.id, id, title: quiz.title, creatorId: quiz.creator_id, mine, limits: L,
      // The taker never receives the right answers until the quiz has been submitted.
      questions: questions.map((q) => (mine ? q : { text: q.text, options: q.options })),
      result,
    });
  }

  if (!m[2] && method === "PUT") {
    if (!quiz || quiz.creator_id !== me.id) throw notFound();
    const { title, questions } = cleanQuiz(await readJson(request), HttpError);
    await db.batch([
      db.prepare("UPDATE x_quizzes SET title = ?, updated_at = ? WHERE id = ?").bind(title, Date.now(), id),
      db.prepare("DELETE FROM x_quiz_questions WHERE quiz_id = ?").bind(id),
      db.prepare("DELETE FROM x_quiz_results WHERE quiz_id = ?").bind(id),
      ...saveStatements(db, id, questions),
    ]);
    return json({ ok: true });
  }

  if (!m[2] && method === "DELETE") {
    if (!quiz || quiz.creator_id !== me.id) throw notFound();
    await db.batch([
      db.prepare("DELETE FROM x_quiz_results WHERE quiz_id = ?").bind(id),
      db.prepare("DELETE FROM x_quiz_questions WHERE quiz_id = ?").bind(id),
      db.prepare("DELETE FROM x_quizzes WHERE id = ?").bind(id),
    ]);
    return json({ ok: true });
  }

  if (m[2] && method === "POST") {
    if (!quiz) throw notFound();
    if (quiz.creator_id === me.id) throw new HttpError(403, "own_quiz", "You can't take your own quiz.");
    const questions = await questionsOf(db, id);
    const answers = (await readJson(request)).answers;
    if (!Array.isArray(answers) || answers.length !== questions.length || answers.some((a, i) => !Number.isInteger(a) || a < 0 || a >= questions[i].options.length))
      throw new HttpError(400, "incomplete", "Answer every question first.");
    const score = answers.reduce((n, a, i) => n + (a === questions[i].correct ? 1 : 0), 0);
    // Only the latest attempt is kept: a new one replaces the old one.
    await db
      .prepare("INSERT OR REPLACE INTO x_quiz_results (quiz_id, taker_id, score, total, answers_json, taken_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, me.id, score, questions.length, JSON.stringify(answers), Date.now())
      .run();
    notify && (await notify(quiz.creator_id, "quiz-result", `${me.name} scored ${score}/${questions.length} on “${quiz.title}”`, `#/x/quiz/${id}`));
    return json({ ok: true, result: resultOf(await db.prepare("SELECT * FROM x_quiz_results WHERE quiz_id = ?").bind(id).first(), questions) });
  }
  return null;
}
