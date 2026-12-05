"use strict";
// How Well Do You Know Me? — screens. Loaded only when the activity is opened.
(function () {
  const TP = window.TP;
  const X = window.TPX;
  const { api, h, svg, toast, timeAgo, go } = TP;
  const nameOf = X.nameOf;
  const LETTERS = ["A", "B", "C", "D"];

  const messageFor = (score, total) => {
    const p = total ? score / total : 0;
    if (p === 1) return { emoji: "🏆", text: "Perfect score. Knows you inside out." };
    if (p >= 0.8) return { emoji: "🌟", text: "Wow, a true expert on you." };
    if (p >= 0.6) return { emoji: "😊", text: "Pretty good! There's still more to learn." };
    if (p >= 0.4) return { emoji: "☕", text: "Halfway there. Time for a deep conversation." };
    if (p >= 0.2) return { emoji: "🙈", text: "Hmm. More time together might help." };
    return { emoji: "😅", text: "Oops. Fresh start, anyone?" };
  };

  function ring(score, total) {
    const r = 52;
    const c = 2 * Math.PI * r;
    const p = total ? score / total : 0;
    const prog = svg("circle", { class: "qz-ring-prog", cx: 60, cy: 60, r, fill: "none", "stroke-width": 10, "stroke-linecap": "round", "stroke-dasharray": c.toFixed(2), transform: "rotate(-90 60 60)" });
    prog.style.strokeDashoffset = c;
    prog.style.stroke = `hsl(${Math.round(p * 130)} 75% 60%)`;
    const num = h("div", { class: "qz-ring-num", text: "0" });
    const el = h("div", { class: "qz-ring", role: "img", "aria-label": `${score} out of ${total}` },
      svg("svg", { viewBox: "0 0 120 120", "aria-hidden": "true" }, svg("circle", { class: "qz-ring-track", cx: 60, cy: 60, r, fill: "none", "stroke-width": 10 }), prog),
      h("div", { class: "qz-ring-center" }, num, h("div", { class: "qz-ring-of", text: `out of ${total}` })));
    requestAnimationFrame(() => requestAnimationFrame(() => (prog.style.strokeDashoffset = c * (1 - p))));
    let n = 0;
    const t = setInterval(() => {
      if (!el.isConnected && n > 0) return clearInterval(t);
      n++;
      num.textContent = String(Math.min(n, score));
      if (n >= score) clearInterval(t);
    }, Math.max(60, 900 / Math.max(score, 1)));
    if (!score) num.textContent = "0";
    return el;
  }

  const confetti = () => h("div", { class: "qz-confetti", "aria-hidden": "true" }, Array.from({ length: 18 }, (_, i) => h("span", { class: `cf cf${i + 1}` })));

  // --------------------------------------------------------------- results
  function resultBlock(quiz, result) {
    const taker = nameOf(result.takerId);
    const msg = messageFor(result.score, result.total);
    const iAmTaker = result.takerId === quiz.me;
    return h("div", { class: "qz-result" },
      h("section", { class: "card card-pad qz-hero" },
        result.score / result.total >= 0.6 ? confetti() : null,
        h("p", { class: "muted", text: `${iAmTaker ? "You" : taker} scored` }),
        ring(result.score, result.total),
        h("p", { class: "qz-msg" }, h("span", { class: "qz-msg-emoji", "aria-hidden": "true", text: msg.emoji }), " ", msg.text),
        h("p", { class: "muted small", text: `"${quiz.title}" · taken ${timeAgo(result.takenAt)}` })),
      h("div", { class: "qz-review" }, result.items.map((it, i) =>
        h("article", { class: `card card-pad qz-item ${it.right ? "right" : "wrong"}` },
          h("div", { class: "qz-item-head" }, h("span", { class: "qz-mark", "aria-label": it.right ? "Correct" : "Incorrect", text: it.right ? "✓" : "✗" }), h("strong", { text: `${i + 1}. ${it.text}` })),
          h("ul", { class: "qz-opts-review" }, it.options.map((o, k) => {
            const isCorrect = k === it.correct;
            const isChosen = k === it.chosen;
            return h("li", { class: `${isCorrect ? "is-correct" : ""} ${isChosen ? (isCorrect ? "chosen-right" : "chosen-wrong") : ""}` },
              h("span", { class: "qz-letter", text: LETTERS[k] }), h("span", { class: "qz-opt-text", text: o }),
              isChosen ? h("span", { class: "qz-pill", text: iAmTaker ? "Your answer" : `${taker}'s answer` }) : null,
              isCorrect ? h("span", { class: "qz-pill ok", text: "Correct" }) : null);
          }))))));
  }

  // ------------------------------------------------------------------ list
  async function listView(token) {
    let data = await api("GET", "/api/x/quiz");
    if (token !== TP.token()) return;
    const other = X.otherProfile();
    const box = h("div", { class: "qz-lists" });
    const root = h("div", { class: "qz-stage" },
      X.header("quiz", "How Well Do You Know Me?", other ? `Make a quiz about yourself for ${other.name}, or see how well you know them.` : "Waiting for the other person to join."),
      other ? h("div", { class: "qz-top" }, h("a", { class: "btn btn-primary", href: "#/x/quiz/new", text: "✏️ Create a quiz" })) : null, box);
    TP.show(root, { title: "How Well Do You Know Me?" });
    let sig = "";
    const paint = (force) => {
      const s = JSON.stringify(data);
      if (!force && s === sig) return;
      sig = s;
      const forMe = data.forMe.map((q) => {
        const l = q.latest;
        return h("article", { class: "card card-pad qz-card" },
          h("div", { class: "qz-card-top" }, h("span", { class: "qz-card-emoji", "aria-hidden": "true", text: "🎯" }),
            h("div", {}, h("strong", { text: q.title }), h("p", { class: "muted small", text: `${q.questions} question${q.questions === 1 ? "" : "s"} · by ${nameOf(q.creatorId)}` }))),
          l ? h("p", { class: "qz-score-pill", text: `Your latest: ${l.score}/${l.total} · ${timeAgo(l.takenAt)}` }) : h("p", { class: "qz-new", text: "✨ Not taken yet" }),
          h("div", { class: "row" },
            h("a", { class: "btn btn-primary btn-small", href: l ? `#/x/quiz/${q.id}` : `#/x/quiz/${q.id}/take`, text: l ? "See results" : "Start quiz" }),
            l ? h("a", { class: "btn btn-small btn-ghost", href: `#/x/quiz/${q.id}/take`, text: "Retake" }) : null));
      });
      const mine = data.mine.map((q) => {
        const l = q.latest;
        return h("article", { class: "card card-pad qz-card" },
          h("div", { class: "qz-card-top" }, h("span", { class: "qz-card-emoji", "aria-hidden": "true", text: "📝" }),
            h("div", {}, h("strong", { text: q.title }), h("p", { class: "muted small", text: `${q.questions} question${q.questions === 1 ? "" : "s"}` }))),
          l ? h("p", { class: "qz-score-pill", text: `${nameOf(l.takerId)} scored ${l.score}/${l.total} · ${timeAgo(l.takenAt)}` }) : h("p", { class: "muted small", text: `Waiting for ${other ? other.name : "them"} to take it` }),
          h("div", { class: "row" },
            h("a", { class: "btn btn-primary btn-small", href: `#/x/quiz/${q.id}`, text: l ? "See results" : "Preview" }),
            h("a", { class: "btn btn-small btn-ghost", href: `#/x/quiz/${q.id}/edit`, text: "Edit" }),
            X.confirmButton("Delete", "Tap again to delete", async () => {
              await api("DELETE", `/api/x/quiz/${q.id}`);
              toast("Quiz deleted.");
              data = await api("GET", "/api/x/quiz");
              paint(true);
            })));
      });
      const empty = (t) => h("p", { class: "muted qz-empty", text: t });
      box.replaceChildren(
        h("section", {}, h("h3", { class: "qz-h", text: `Quizzes for you${forMe.length ? ` (${forMe.length})` : ""}` }), forMe.length ? h("div", { class: "qz-grid" }, forMe) : empty(`Nothing yet. When ${other ? other.name : "they"} makes a quiz about themselves, it shows up here.`)),
        h("section", {}, h("h3", { class: "qz-h", text: `Your quizzes${mine.length ? ` (${mine.length})` : ""}` }), mine.length ? h("div", { class: "qz-grid" }, mine) : empty("You haven't made one yet. Ask things only they should know about you.")));
    };
    paint(true);
    X.live(root, token, async () => {
      data = await api("GET", "/api/x/quiz");
      paint(false);
    });
  }

  // ---------------------------------------------------------------- taking
  async function takeView(id, token) {
    const quiz = await api("GET", `/api/x/quiz/${id}`);
    if (token !== TP.token()) return;
    if (quiz.mine) return go(`/x/quiz/${id}`);
    const total = quiz.questions.length;
    const answers = new Array(total).fill(null);
    let i = 0;
    const stage = h("div", { class: "qz-q-wrap" });
    const bar = h("div", { class: "qz-progress-bar" });
    const counter = h("span", { class: "muted small" });
    const err = TP.formError();
    const root = h("div", { class: "qz-stage qz-play" },
      X.header("quiz", quiz.title, `A quiz by ${nameOf(quiz.creatorId)}`, "#/x/quiz"),
      h("div", { class: "qz-progress", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": total }, bar), h("div", { class: "qz-counter" }, counter), stage, err);
    TP.show(root, { title: quiz.title });

    function paint(dir) {
      const q = quiz.questions[i];
      counter.textContent = `Question ${i + 1} of ${total}`;
      bar.style.width = `${(i / total) * 100}%`;
      const opts = q.options.map((o, k) =>
        h("button", {
          type: "button", role: "radio", class: "qz-opt", "aria-checked": String(answers[i] === k),
          onclick() {
            answers[i] = k;
            opts.forEach((b, j) => b.setAttribute("aria-checked", String(j === k)));
            next.disabled = false;
          },
        }, h("span", { class: "qz-letter", text: LETTERS[k] }), h("span", { class: "qz-opt-text", text: o })));
      const last = i === total - 1;
      const next = h("button", { class: "btn btn-primary", type: "button", text: last ? "Finish 🎉" : "Next →", disabled: answers[i] === null });
      next.addEventListener("click", async () => {
        err.set("");
        if (!last) { i++; return paint("fwd"); }
        next.disabled = true;
        next.textContent = "Scoring…";
        try {
          const r = await api("POST", `/api/x/quiz/${id}/take`, { answers });
          bar.style.width = "100%";
          showResult({ ...quiz, result: r.result }, token);
        } catch (e) {
          err.set(e.message);
          next.disabled = false;
          next.textContent = "Finish 🎉";
        }
      });
      const back = h("button", { class: "btn btn-ghost", type: "button", text: "← Back", disabled: i === 0, onclick() { i--; paint("back"); } });
      stage.replaceChildren(h("section", { class: `card card-pad qz-q ${dir || ""}` },
        h("h3", { class: "qz-q-text", text: q.text }), h("div", { class: "qz-opts", role: "radiogroup", "aria-label": q.text }, opts), h("div", { class: "qz-nav" }, back, next)));
    }
    paint();
  }

  // --------------------------------------------------------- results page
  function showResult(quiz, token) {
    const other = X.otherProfile();
    const mine = quiz.mine || quiz.creatorId === quiz.me;
    const holder = h("div");
    const actions = h("div", { class: "row qz-after" },
      mine ? h("a", { class: "btn", href: `#/x/quiz/${quiz.id}/edit`, text: "Edit quiz" }) : h("a", { class: "btn btn-primary", href: `#/x/quiz/${quiz.id}/take`, text: "Retake quiz" }),
      h("a", { class: "btn btn-ghost", href: "#/x/quiz", text: "All quizzes" }));
    const root = h("div", { class: "qz-stage" }, X.header("quiz", quiz.title, mine ? "Your quiz" : `A quiz by ${nameOf(quiz.creatorId)}`, "#/x/quiz"), holder, actions);
    TP.show(root, { title: "Results" });
    let sig = "";
    const paint = (q) => {
      const s = JSON.stringify(q.result) + JSON.stringify(q.questions.length);
      if (s === sig) return;
      sig = s;
      if (q.result) return holder.replaceChildren(resultBlock(q, q.result));
      // creator, nobody has taken it yet
      holder.replaceChildren(h("section", { class: "card card-pad qz-wait center stack" },
        h("div", { class: "qz-wait-emoji", "aria-hidden": "true", text: "⏳" }),
        h("h3", { text: `Waiting for ${other ? other.name : "them"}` }),
        h("p", { class: "muted", text: "Their result will appear here the moment they finish." })),
        h("div", { class: "qz-review" }, q.questions.map((qq, n) =>
          h("article", { class: "card card-pad qz-item" }, h("strong", { text: `${n + 1}. ${qq.text}` }),
            h("ul", { class: "qz-opts-review" }, qq.options.map((o, k) => h("li", { class: k === qq.correct ? "is-correct" : "" }, h("span", { class: "qz-letter", text: LETTERS[k] }), h("span", { class: "qz-opt-text", text: o }), k === qq.correct ? h("span", { class: "qz-pill ok", text: "Correct" }) : null)))))));
    };
    paint(quiz);
    X.live(root, token, async () => {
      const q = await api("GET", `/api/x/quiz/${quiz.id}`);
      if (!q.mine && !q.result) return go(`/x/quiz/${quiz.id}/take`); // the creator edited it: start fresh
      paint(q);
    });
  }

  async function resultView(id, token) {
    const quiz = await api("GET", `/api/x/quiz/${id}`);
    if (token !== TP.token()) return;
    if (!quiz.mine && !quiz.result) return go(`/x/quiz/${id}/take`);
    showResult(quiz, token);
  }

  // -------------------------------------------------------------- builder
  async function builderView(id, token) {
    const L = (await api("GET", "/api/x/quiz")).limits;
    let existing = null;
    if (id) {
      existing = await api("GET", `/api/x/quiz/${id}`);
      if (!existing.mine) return go("/x/quiz");
    }
    if (token !== TP.token()) return;
    const st = existing
      ? { title: existing.title, questions: existing.questions.map((q) => ({ text: q.text, options: [...q.options], correct: q.correct })) }
      : { title: "", questions: [{ text: "", options: ["", ""], correct: null }] };
    const title = h("input", { class: "input", maxlength: L.title, placeholder: "Quiz title, e.g. “How well do you know me?”", "aria-label": "Quiz title", value: st.title });
    title.addEventListener("input", () => (st.title = title.value));
    const qbox = h("div", { class: "qz-builder" });
    const err = TP.formError();
    const save = h("button", { class: "btn btn-primary btn-lg", type: "submit", text: existing ? "Save changes" : "Create quiz" });
    const other = X.otherProfile();

    function paintQs(focusQ, focusO) {
      qbox.replaceChildren(...st.questions.map((q, qi) => {
        const qText = h("input", { class: "input", maxlength: L.question, placeholder: "Your question", "aria-label": `Question ${qi + 1}`, value: q.text });
        qText.addEventListener("input", () => (q.text = qText.value));
        const rows = q.options.map((o, oi) => {
          const inp = h("input", { class: "input", maxlength: L.option, placeholder: `Answer ${LETTERS[oi]}`, "aria-label": `Question ${qi + 1} answer ${LETTERS[oi]}`, value: o });
          inp.addEventListener("input", () => (q.options[oi] = inp.value));
          if (focusQ === qi && focusO === oi) setTimeout(() => inp.focus());
          const mark = h("button", { type: "button", class: "qz-correct", role: "radio", "aria-checked": String(q.correct === oi), title: "Mark as the correct answer", "aria-label": `Question ${qi + 1}: mark answer ${LETTERS[oi]} as correct`, text: "✓",
            onclick() { q.correct = oi; paintQs(); } });
          return h("div", { class: `qz-optrow${q.correct === oi ? " is-correct" : ""}` }, h("span", { class: "qz-letter", text: LETTERS[oi] }), inp, mark,
            q.options.length > L.minOptions ? h("button", { type: "button", class: "lk-link", "aria-label": "Remove answer", text: "✕", onclick() { q.options.splice(oi, 1); if (q.correct === oi) q.correct = null; else if (q.correct > oi) q.correct--; paintQs(); } }) : null);
        });
        return h("section", { class: "card card-pad stack qz-bq" },
          h("div", { class: "row qz-bq-head" }, h("strong", { text: `Question ${qi + 1}` }), st.questions.length > 1 ? h("button", { type: "button", class: "lk-link danger", text: "Remove question", onclick() { st.questions.splice(qi, 1); paintQs(); } }) : null),
          qText, h("p", { class: "muted small", text: "Tap ✓ beside the right answer." }), h("div", { class: "stack qz-optrows" }, rows),
          q.options.length < L.maxOptions ? h("button", { type: "button", class: "btn btn-ghost btn-small", text: "+ Add an answer", onclick() { q.options.push(""); paintQs(qi, q.options.length - 1); } }) : null);
      }), st.questions.length < L.maxQuestions
        ? h("button", { type: "button", class: "btn", text: "+ Add a question", onclick() { st.questions.push({ text: "", options: ["", ""], correct: null }); paintQs(); } })
        : h("p", { class: "muted small", text: `That's the maximum of ${L.maxQuestions} questions.` }));
    }
    paintQs();

    const form = h("form", {
      class: "stack", novalidate: true,
      onsubmit(e) {
        e.preventDefault();
        TP.busy(save, err, "Saving…", async () => {
          const body = { title: st.title, questions: st.questions };
          if (existing) await api("PUT", `/api/x/quiz/${id}`, body);
          else await api("POST", "/api/x/quiz", body);
          toast(existing ? "Quiz saved." : `Quiz created. ${other ? other.name : "They"} can take it now.`);
          go("/x/quiz");
        });
      },
    },
      existing && existing.result ? h("p", { class: "banner warn", text: "Saving changes clears the result of the last attempt, because the questions will be different." }) : null,
      h("div", { class: "card card-pad stack" }, h("label", { class: "field-label", text: "Title" }), title), qbox, err, save);
    TP.show(h("div", { class: "qz-stage" }, X.header("quiz", existing ? "Edit quiz" : "Create a quiz", `Questions about you, for ${other ? other.name : "them"} to answer.`, "#/x/quiz"), form), { title: existing ? "Edit quiz" : "Create a quiz" });
  }

  X.mods.quiz = {
    view(parts, token) {
      const [a, b] = parts;
      if (!a) return listView(token);
      if (a === "new") return builderView(null, token);
      if (!/^\d+$/.test(a)) return listView(token);
      if (b === "edit") return builderView(a, token);
      if (b === "take") return takeView(a, token);
      return resultView(a, token);
    },
  };
})();
