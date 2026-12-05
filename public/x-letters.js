"use strict";
// Letters I Never Sent — screens. Loaded only when the activity is opened.
(function () {
  const TP = window.TP;
  const X = window.TPX;
  const { api, h, toast, timeAgo, go } = TP;
  const nameOf = X.nameOf;
  let tab = "received";
  let reader = null; // the open letter overlay, if any

  const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });

  function closeReader() {
    if (!reader) return;
    const r = reader;
    reader = null;
    document.removeEventListener("keydown", r.onKey);
    r.el.classList.add("out");
    setTimeout(() => r.el.remove(), 350);
    if (r.opener && r.opener.isConnected) r.opener.focus();
  }

  function petals() {
    return h("div", { class: "lt-petals", "aria-hidden": "true" }, ["🌸", "💗", "✨", "🌸", "💌", "✨", "💗", "🌸", "✨", "💗"].map((e) => h("span", { class: "pt", text: e })));
  }

  function sealEl(emoji, cls = "") {
    return h("div", { class: `lt-seal ${cls}`, "aria-hidden": "true" }, h("span", { text: emoji }));
  }

  // ------------------------------------------------------------ reading
  function openReader(l, mine, opener, after) {
    closeReader();
    const who = mine ? "You" : nameOf(l.fromId);
    const onKey = (e) => e.key === "Escape" && closeReader();
    const stickers = ["s1", "s2", "s3", "s4", "s5", "s6"].map((c) => h("span", { class: `lt-sticker ${c}`, "aria-hidden": "true", text: l.emoji }));
    const actions = [h("button", { class: "btn btn-small", type: "button", text: "Close", onclick: closeReader })];
    if (mine) {
      actions.push(X.confirmButton("Delete this letter", "Tap again to delete for good", async () => {
        await api("DELETE", `/api/x/letters/${l.id}`);
        closeReader();
        toast("Letter deleted.");
        after && after();
      }));
    }
    const el = h("div", { class: "lt-reader", role: "dialog", "aria-modal": "true", "aria-label": "Letter" },
      h("div", { class: "lt-dim", onclick: closeReader }),
      h("div", { class: "lt-sheet" },
        h("article", { class: `lt-paper t-${l.theme}` },
          stickers,
          h("p", { class: "lt-date", text: `${fmtDate(l.createdAt)}${l.revealed && l.revealedAt && mine ? ` · opened ${timeAgo(l.revealedAt)}` : ""}` }),
          l.title ? h("h3", { class: "lt-title", text: l.title }) : null,
          h("div", { class: "lt-body", text: l.body }),
          h("p", { class: "lt-sign" }, "— ", h("strong", { text: who })),
          sealEl(l.emoji, "broken")),
        h("div", { class: "lt-actions" }, actions)));
    document.body.append(el);
    reader = { el, id: l.id, onKey, opener };
    document.addEventListener("keydown", onKey);
    el.querySelector(".btn").focus();
    window.addEventListener("hashchange", closeReader, { once: true });
  }

  // ------------------------------------------------------------- lists
  function receivedList(data, repaint) {
    if (!data.received.length)
      return h("div", { class: "lt-empty" }, h("div", { class: "lt-empty-env", "aria-hidden": "true", text: "💌" }),
        h("p", { text: `Nothing yet. When ${data.otherId ? nameOf(data.otherId) : "the other person"} writes you a letter, it arrives here, sealed.` }));
    return h("div", { class: "lt-grid" }, data.received.map((l, i) => {
      const sealed = !l.revealed;
      const env = h("button", { type: "button", class: `lt-env t-${l.theme} ${sealed ? "sealed" : "open"}`, "aria-label": sealed ? `Sealed letter from ${nameOf(l.fromId)}. Open it.` : `Open letter from ${nameOf(l.fromId)}` },
        h("div", { class: "lt-env-flap" }), sealEl(l.emoji),
        h("div", { class: "lt-env-label" },
          h("strong", { text: sealed ? `From ${nameOf(l.fromId)}` : l.title || `A letter from ${nameOf(l.fromId)}` }),
          h("span", { text: sealed ? `Sealed · arrived ${timeAgo(l.createdAt)}` : `Opened ${timeAgo(l.revealedAt)}` })));
      env.style.setProperty("--i", i);
      env.addEventListener("click", async () => {
        if (!sealed) return openReader(l, false, env);
        if (env.classList.contains("cracking")) return;
        env.classList.add("cracking");
        try {
          const [res] = await Promise.all([api("POST", `/api/x/letters/${l.id}/reveal`), new Promise((r) => setTimeout(r, 1000))]);
          Object.assign(l, res.letter);
          repaint(true);
          openReader(res.letter, false);
        } catch (e) {
          env.classList.remove("cracking");
          toast(e.message, "err");
          repaint(true, true);
        }
      });
      return env;
    }));
  }

  function sentList(data, repaint) {
    if (!data.sent.length)
      return h("div", { class: "lt-empty" }, h("div", { class: "lt-empty-env", "aria-hidden": "true", text: "🕊️" }),
        h("p", { text: "You haven't written any letters yet. Say what you never said." }));
    return h("div", { class: "lt-sent" }, data.sent.map((l) =>
      h("div", { class: `lt-row t-${l.theme}` },
        sealEl(l.emoji, "mini"),
        h("div", { class: "lt-row-text" },
          h("strong", { text: l.title || "Untitled letter" }),
          h("span", { class: "muted small", text: `To ${nameOf(l.toId)} · ${timeAgo(l.createdAt)}` }),
          h("span", { class: "lt-status " + (l.revealed ? "read" : "wait"), text: l.revealed ? `Opened ${timeAgo(l.revealedAt)}` : "Still sealed 🔒" })),
        h("div", { class: "lt-row-actions" },
          h("button", { class: "btn btn-small btn-ghost", type: "button", text: "Read", onclick: (e) => openReader(l, true, e.currentTarget, () => repaint(true, true)) }),
          X.confirmButton("Delete", "Sure?", async () => {
            await api("DELETE", `/api/x/letters/${l.id}`);
            toast("Letter deleted.");
            repaint(true, true);
          })))));
  }

  // -------------------------------------------------------------- main
  async function mainView(token) {
    let data = await api("GET", "/api/x/letters");
    if (token !== TP.token()) return;
    const list = h("div", { class: "lt-list" });
    const tabRec = h("button", { type: "button", role: "tab", onclick: () => setTab("received") });
    const tabSent = h("button", { type: "button", role: "tab", onclick: () => setTab("sent") });
    const other = X.otherProfile();
    const root = h("div", { class: "lt-stage" }, petals(),
      X.header("letters", "Letters I Never Sent", other ? `Words you kept inside. ${other.name} chooses when to open yours; you choose when to open theirs.` : "Words you kept inside."),
      h("div", { class: "lt-bar" },
        h("div", { class: "lt-tabs", role: "tablist" }, tabRec, tabSent),
        other ? h("a", { class: "btn btn-primary", href: "#/x/letters/write", text: "✍️ Write a letter" }) : h("span", { class: "muted small", text: "Waiting for the other person to join." })),
      list);
    TP.show(root, { title: "Letters I Never Sent" });

    let sig = "";
    const label = () => {
      const sealed = data.received.filter((l) => !l.revealed).length;
      tabRec.textContent = `Received${data.received.length ? ` (${data.received.length})` : ""}${sealed ? " 💌" : ""}`;
      tabSent.textContent = `Sent${data.sent.length ? ` (${data.sent.length})` : ""}`;
      tabRec.className = tab === "received" ? "on" : "";
      tabSent.className = tab === "sent" ? "on" : "";
      tabRec.setAttribute("aria-selected", String(tab === "received"));
      tabSent.setAttribute("aria-selected", String(tab === "sent"));
    };
    const repaint = async (force, refetch) => {
      if (refetch) {
        try { data = await api("GET", "/api/x/letters"); } catch {}
      }
      const s = tab + JSON.stringify(data);
      if (!force && s === sig) return;
      sig = s;
      label();
      const node = tab === "received" ? receivedList(data, repaint) : sentList(data, repaint);
      node.classList.add("noanim-stagger");
      list.replaceChildren(node);
      // a letter that was taken back while it was open
      if (reader && ![...data.received, ...data.sent].some((l) => l.id === reader.id)) {
        closeReader();
        toast("That letter was taken back.");
      }
    };
    function setTab(t) {
      tab = t;
      repaint(true);
    }
    repaint(true);
    X.live(root, token, async () => {
      data = await api("GET", "/api/x/letters");
      repaint(false);
    });
  }

  // ------------------------------------------------------------- write
  async function writeView(token) {
    const data = await api("GET", "/api/x/letters");
    if (token !== TP.token()) return;
    const other = X.otherProfile();
    if (!other) return go("/x/letters");
    const st = { theme: data.themes[0], emoji: data.emojis[0] };
    const title = h("input", { class: "input", maxlength: data.limits.title, placeholder: "A title (optional)", "aria-label": "Title" });
    const body = h("textarea", { class: "input lt-textarea", maxlength: data.limits.body, placeholder: `Dear ${other.name},\n\nThings I never said…`, "aria-label": "Your letter" });
    const count = h("span", { class: "muted small", text: `0 / ${data.limits.body}` });
    body.addEventListener("input", () => (count.textContent = `${body.value.length} / ${data.limits.body}`));
    const err = TP.formError();
    const prevSeal = sealEl(st.emoji);
    const prev = h("div", { class: `lt-env lt-preview t-${st.theme} sealed static`, "aria-hidden": "true" },
      h("div", { class: "lt-paper-peek" }), h("div", { class: "lt-env-flap" }), prevSeal,
      h("div", { class: "lt-env-label" }, h("strong", { text: `To ${other.name}` }), h("span", { text: "Sealed until they open it" })));
    const sync = () => {
      data.themes.forEach((t) => prev.classList.toggle(`t-${t}`, t === st.theme));
      prevSeal.firstChild.textContent = st.emoji;
      swatches.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === st.theme)));
      emojis.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === st.emoji)));
    };
    const swatches = data.themes.map((t) => h("button", { type: "button", role: "radio", class: `lt-swatch t-${t}`, "data-v": t, "aria-label": `${t} colour`, onclick() { st.theme = t; sync(); } }));
    const emojis = data.emojis.map((e) => h("button", { type: "button", role: "radio", class: "lt-emoji", "data-v": e, "aria-label": `Seal ${e}`, text: e, onclick() { st.emoji = e; sync(); } }));
    const send = h("button", { class: "btn btn-primary btn-lg", type: "submit", text: "Seal & send 💌" });
    const form = h("form", {
      class: "lt-write", novalidate: true,
      onsubmit(e) {
        e.preventDefault();
        TP.busy(send, err, "Sealing…", async () => {
          if (!body.value.trim()) throw new Error("Write something in your letter first.");
          await api("POST", "/api/x/letters", { title: title.value, body: body.value, theme: st.theme, emoji: st.emoji });
          prev.classList.add("sending");
          send.disabled = true;
          send.textContent = "Sent 💌";
          await new Promise((r) => setTimeout(r, 1700));
          tab = "sent";
          go("/x/letters");
          toast(`Your letter is on its way to ${other.name}.`);
        });
      },
    },
      h("div", { class: "lt-compose card card-pad stack" }, title, body, h("div", { class: "row lt-count" }, count)),
      h("div", { class: "lt-side stack" },
        prev,
        h("div", { class: "card card-pad stack" },
          h("span", { class: "field-label", text: "Colour" }), h("div", { class: "lt-swatches", role: "radiogroup", "aria-label": "Letter colour" }, swatches),
          h("span", { class: "field-label", text: "Seal emoji" }), h("div", { class: "lt-emojis", role: "radiogroup", "aria-label": "Seal emoji" }, emojis)),
        err, send,
        h("p", { class: "muted small center", text: `${other.name} won't see a word until they choose to open it. You can delete it any time, even after it's been read.` })));
    sync();
    TP.show(h("div", { class: "lt-stage" }, petals(), X.header("letters", `A letter to ${other.name}`, "Take your time.", "#/x/letters"), form), { title: "Write a letter" });
    body.focus();
  }

  X.mods.letters = { view: (parts, token) => (parts[0] === "write" ? writeView(token) : mainView(token)) };
})();
