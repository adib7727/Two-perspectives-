"use strict";
// Things I Like & Dislike About You — screens. Never touches scores or reviews.
(function () {
  const TP = window.TP;
  const X = window.TPX;
  const { api, h, toast, timeAgo } = TP;
  const nameOf = X.nameOf;

  let side = "mine"; // "mine" = what I write about them, "theirs" = what they wrote about me
  let editing = null; // id of the entry being edited (pauses live repainting)

  function verdict(likes, dislikes) {
    const n = likes + dislikes;
    if (!n) return { emoji: "🌱", text: "Nothing here yet. Start with something sweet." };
    if (!dislikes) return { emoji: "☀️", text: "Pure sunshine. Nothing but love so far." };
    if (!likes) return { emoji: "🌧️", text: "Rough start. Find something to love, too." };
    const p = likes / n;
    if (p >= 0.9) return { emoji: "💖", text: "Almost all love, with a tiny pinch of salt." };
    if (p >= 0.75) return { emoji: "🥰", text: "Mostly adoring. A few things to smooth out." };
    if (p >= 0.6) return { emoji: "🍯", text: "A happy balance, leaning sweet." };
    if (p >= 0.4) return { emoji: "⚖️", text: "Perfectly balanced, as all things should be." };
    if (p >= 0.25) return { emoji: "🌶️", text: "Some real talk going on. Be gentle, be honest." };
    return { emoji: "🫂", text: "Lots to work through. Talk it out together." };
  }

  function balance(likes, dislikes, who) {
    const n = likes + dislikes;
    const p = n ? likes / n : 0.5;
    const plank = h("div", { class: "lk-plank" },
      h("div", { class: "lk-pan pos" }, h("span", { class: "lk-pan-emoji", "aria-hidden": "true", text: "👍" }), h("strong", { text: likes })),
      h("div", { class: "lk-pan neg" }, h("span", { class: "lk-pan-emoji", "aria-hidden": "true", text: "👎" }), h("strong", { text: dislikes })));
    const posBar = h("div", { class: "lk-bar-pos" });
    const negBar = h("div", { class: "lk-bar-neg" });
    posBar.style.flexGrow = 1;
    negBar.style.flexGrow = 1;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      plank.style.transform = `rotate(${(-(p - 0.5) * 2 * 13).toFixed(1)}deg)`;
      posBar.style.flexGrow = n ? likes : 1;
      negBar.style.flexGrow = n ? dislikes : 1;
    }));
    const v = verdict(likes, dislikes);
    return h("section", { class: "card card-pad lk-balance", "aria-label": "Likes compared with dislikes" },
      h("p", { class: "lk-who", text: who }),
      h("div", { class: "lk-seesaw", "aria-hidden": "true" }, plank, h("div", { class: "lk-pivot" })),
      h("div", { class: "lk-ratio" },
        h("span", { class: "pos", text: likes }), h("span", { class: "lk-colon", text: ":" }), h("span", { class: "neg", text: dislikes })),
      h("div", { class: "lk-bar", role: "img", "aria-label": n ? `${Math.round(p * 100)} percent likes` : "No entries yet" }, posBar, negBar),
      n ? h("p", { class: "muted small center", text: `${Math.round(p * 100)}% likes · ${100 - Math.round(p * 100)}% dislikes` }) : null,
      h("p", { class: "lk-verdict" }, h("span", { class: "lk-verdict-emoji", "aria-hidden": "true", text: v.emoji }), " ", v.text),
      h("p", { class: "lk-sep small muted", text: "🔒 Just for fun and honesty. This never changes anyone's score." }));
  }

  function card(e, mine, repaint, fresh) {
    const pos = e.kind === "like";
    const body = h("div", { class: "lk-text", text: e.text });
    const el = h("article", { class: `lk-card ${pos ? "pos" : "neg"}${fresh ? " fresh" : ""}` },
      h("span", { class: "lk-tag", text: pos ? "👍 Like" : "👎 Dislike" }), body,
      h("div", { class: "lk-meta" }, h("span", { class: "muted small", text: timeAgo(e.updatedAt > e.createdAt ? e.updatedAt : e.createdAt) + (e.updatedAt > e.createdAt ? " · edited" : "") }),
        mine ? h("span", { class: "lk-actions" },
          h("button", { class: "lk-link", type: "button", text: "Edit", onclick: () => startEdit() }),
          X.confirmButton("Remove", "Sure?", async () => {
            await api("DELETE", `/api/x/likes/${e.id}`);
            await repaint(true);
          }, "lk-link danger")) : null));
    function startEdit() {
      editing = e.id;
      const ta = h("textarea", { class: "input lk-edit", maxlength: 500, "aria-label": "Edit" });
      ta.value = e.text;
      const err = TP.formError();
      const save = h("button", { class: "btn btn-small btn-primary", type: "button", text: "Save" });
      save.addEventListener("click", () => TP.busy(save, err, "Saving…", async () => {
        if (!ta.value.trim()) throw new Error("Write something first.");
        await api("PATCH", `/api/x/likes/${e.id}`, { text: ta.value });
        editing = null;
        await repaint(true);
      }));
      const cancel = h("button", { class: "btn btn-small btn-ghost", type: "button", text: "Cancel", onclick: () => { editing = null; repaint(true, false); } });
      el.replaceChildren(h("span", { class: "lk-tag", text: pos ? "👍 Like" : "👎 Dislike" }), ta, err, h("div", { class: "row" }, save, cancel));
      ta.focus();
    }
    return el;
  }

  async function view(parts, token) {
    let data = await api("GET", "/api/x/likes");
    if (token !== TP.token()) return;
    const me = data.me;
    const other = X.otherProfile();
    if (!other) {
      return TP.show(h("div", {}, X.header("likes", "Likes & Dislikes"), h("p", { class: "muted", text: "Waiting for the other person to join." })), { title: "Likes & Dislikes" });
    }
    const balanceBox = h("div");
    const listsBox = h("div", { class: "lk-lists" });
    const tabMine = h("button", { type: "button", role: "tab", onclick: () => set("mine") });
    const tabTheirs = h("button", { type: "button", role: "tab", onclick: () => set("theirs") });

    // ---- add form (stays put while the lists refresh) ----
    let kind = "like";
    const ta = h("textarea", { class: "input lk-input", maxlength: data.limits.text, rows: 3, "aria-label": "What do you like or dislike?" });
    const kLike = h("button", { type: "button", role: "radio", class: "lk-kind pos", text: "👍 I like…", onclick: () => setKind("like") });
    const kDis = h("button", { type: "button", role: "radio", class: "lk-kind neg", text: "👎 I dislike…", onclick: () => setKind("dislike") });
    const err = TP.formError();
    const add = h("button", { class: "btn btn-primary", type: "submit", text: "Add" });
    function setKind(k) {
      kind = k;
      kLike.setAttribute("aria-checked", String(k === "like"));
      kDis.setAttribute("aria-checked", String(k === "dislike"));
      ta.placeholder = k === "like" ? `Something I like about ${other.name}…` : `Something I dislike about ${other.name}…`;
      form.className = `card card-pad stack lk-form ${k === "like" ? "pos" : "neg"}`;
    }
    let freshId = null;
    const form = h("form", {
      class: "card card-pad stack lk-form", novalidate: true,
      onsubmit(e) {
        e.preventDefault();
        TP.busy(add, err, "Adding…", async () => {
          if (!ta.value.trim()) throw new Error("Write something first.");
          const r = await api("POST", "/api/x/likes", { kind, text: ta.value });
          freshId = r.id;
          ta.value = "";
          await repaint(true);
        });
      },
    }, h("div", { class: "lk-kinds", role: "radiogroup", "aria-label": "Like or dislike" }, kLike, kDis), ta, err, add);
    setKind("like");

    const root = h("div", { class: "lk-stage" },
      X.header("likes", "Likes & Dislikes", "Be honest. Be kind. Two lists, side by side."),
      h("div", { class: "lt-tabs lk-tabs", role: "tablist" }, tabMine, tabTheirs),
      balanceBox, h("div", { class: "lk-formslot" }, form), listsBox);
    TP.show(root, { title: "Likes & Dislikes" });

    let sig = "";
    async function repaint(force, refetch = true) {
      if (refetch) data = await api("GET", "/api/x/likes");
      const s = side + JSON.stringify(data.entries);
      if (!force && (s === sig || editing)) return;
      sig = s;
      const mine = side === "mine";
      const authorId = mine ? me : other.id;
      const entries = data.entries.filter((e) => e.authorId === authorId);
      const likes = entries.filter((e) => e.kind === "like");
      const dislikes = entries.filter((e) => e.kind === "dislike");
      tabMine.textContent = `${nameOf(me) === "Someone" ? "Me" : "Me"} → ${other.name}`;
      tabTheirs.textContent = `${other.name} → me`;
      tabMine.className = mine ? "on" : "";
      tabTheirs.className = mine ? "" : "on";
      tabMine.setAttribute("aria-selected", String(mine));
      tabTheirs.setAttribute("aria-selected", String(!mine));
      form.hidden = !mine;
      balanceBox.replaceChildren(balance(likes.length, dislikes.length, mine ? `What you like and dislike about ${other.name}` : `What ${other.name} likes and dislikes about you`));
      const col = (title, cls, list, emptyText) =>
        h("section", { class: `lk-col ${cls}` },
          h("h3", {}, title, h("span", { class: "lk-count", text: list.length })),
          list.length ? list.map((e) => { const c = card(e, mine, repaint, e.id === freshId); return c; }) : h("p", { class: "lk-empty muted small", text: emptyText }));
      listsBox.replaceChildren(
        col("Likes", "pos", likes, mine ? `Nothing yet. What do you love about ${other.name}?` : "Nothing yet."),
        col("Dislikes", "neg", dislikes, mine ? "Nothing yet. Honest is good, kind is better." : "Nothing yet."));
      freshId = null;
    }
    function set(s) {
      side = s;
      editing = null;
      repaint(true, false);
    }
    await repaint(true, false);
    X.live(root, token, () => repaint(false));
  }

  X.mods.likes = { view };
})();
