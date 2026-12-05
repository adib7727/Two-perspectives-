"use strict";
// Two Perspectives — shell: sidebar layout, bell, mood, themes, home highlights.
// Plugs into the site through a few guarded hooks. If this file fails to load or throws,
// the original layout is used and nothing else is affected.
(function () {
  const TP = window.TP;
  const X = window.TPX;
  if (!TP || !X) return;
  const { S, h, svg, api, toast, timeAgo } = TP;

  // ------------------------------------------------------------------ icons
  const ICONS = {
    home: [["path", "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"]],
    user: [["path", "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"], ["circle", { cx: 12, cy: 7, r: 4 }]],
    pencil: [["path", "M12 20h9"], ["path", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"]],
    mail: [["rect", { x: 2, y: 4, width: 20, height: 16, rx: 2 }], ["path", "M22 7l-10 6L2 7"]],
    scale: [["path", "M12 3v18"], ["path", "M6 21h12"], ["path", "M5 7h14"], ["path", "M5 7l-3 7a3 3 0 0 0 6 0z"], ["path", "M19 7l-3 7a3 3 0 0 0 6 0z"]],
    target: [["circle", { cx: 12, cy: 12, r: 10 }], ["circle", { cx: 12, cy: 12, r: 6 }], ["circle", { cx: 12, cy: 12, r: 2 }]],
    sliders: [["path", "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"]],
    shield: [["path", "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"]],
    logout: [["path", "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"], ["path", "M16 17l5-5-5-5"], ["path", "M21 12H9"]],
    bell: [["path", "M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"], ["path", "M13.7 21a2 2 0 0 1-3.4 0"]],
    menu: [["path", "M3 12h18M3 6h18M3 18h18"]],
    close: [["path", "M18 6L6 18M6 6l12 12"]],
    refresh: [["path", "M23 4v6h-6"], ["path", "M1 20v-6h6"], ["path", "M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"]],
    userMinus: [["path", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"], ["circle", { cx: 9, cy: 7, r: 4 }], ["path", "M17 11h6"]],
    smile: [["circle", { cx: 12, cy: 12, r: 10 }], ["path", "M8 14s1.5 2 4 2 4-2 4-2"], ["path", "M9 9h.01M15 9h.01"]],
    palette: [["circle", { cx: 12, cy: 12, r: 10 }], ["circle", { cx: 8, cy: 10, r: 1 }], ["circle", { cx: 12, cy: 7, r: 1 }], ["circle", { cx: 16, cy: 10, r: 1 }]],
    check: [["path", "M20 6L9 17l-5-5"]],
  };
  X.icon = function (name, size = 20) {
    const el = svg("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "x-icon" });
    for (const [tag, a] of ICONS[name] || []) el.append(svg(tag, typeof a === "string" ? { d: a } : a));
    return el;
  };

  // ------------------------------------------------------- theme and layout
  const THEME_NAMES = { midnight: "Midnight", rose: "Rose", ocean: "Ocean", forest: "Forest", sunset: "Sunset" };
  const KEY = "tpx_look";
  const readCache = () => {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
  };
  const writeCache = (o) => {
    try { localStorage.setItem(KEY, JSON.stringify(o)); } catch {}
  };
  const cached = readCache();
  let look = { theme: THEME_NAMES[cached.theme] ? cached.theme : "midnight", layout: cached.layout === "side" ? "side" : "classic" };
  X.layout = look.layout;
  const applyTheme = (t) => (document.documentElement.dataset.theme = t);
  applyTheme(look.theme);

  const isOwner = () => (X.shell ? X.shell.owner : !!(S.me && cached.uid === S.me.id && cached.owner));

  function syncLook() {
    const sh = X.shell;
    if (!sh || !S.me) return;
    const theme = sh.prefs.theme || sh.site.theme;
    const layout = sh.prefs.layout || sh.site.layout;
    const layoutChanged = layout !== look.layout;
    look = { theme, layout };
    X.layout = layout;
    cached.uid = S.me.id;
    cached.owner = sh.owner;
    writeCache({ ...look, uid: S.me.id, owner: sh.owner });
    applyTheme(theme);
    if (layoutChanged) TP.go(location.hash.replace(/^#/, "") || "/");
  }
  document.addEventListener("tpx:summary", syncLook);

  // ------------------------------------------------------------------- bell
  let bellPanel = null;
  function closeBell() {
    if (bellPanel) {
      bellPanel.remove();
      bellPanel = null;
    }
  }
  function makeBell() {
    const badge = h("span", { class: "x-bell-badge", hidden: true });
    const btn = h("button", { class: "x-bell", type: "button", "aria-label": "Notifications", "aria-haspopup": "true" }, X.icon("bell", 20), badge);
    const upd = () => {
      const n = X.shell ? X.shell.unread : 0;
      badge.textContent = n > 9 ? "9+" : String(n);
      badge.hidden = !n;
      btn.classList.toggle("has", n > 0);
    };
    const on = () => (btn.isConnected || !btn.dataset.seen ? upd() : document.removeEventListener("tpx:summary", on));
    document.addEventListener("tpx:summary", on);
    upd();
    requestAnimationFrame(() => (btn.dataset.seen = "1"));
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (bellPanel) return closeBell();
      const notes = X.shell ? X.shell.notes : [];
      bellPanel = h("div", { class: "x-bell-panel", role: "dialog", "aria-label": "Notifications" },
        h("div", { class: "x-bell-head" }, h("strong", { text: "Notifications" })),
        notes.length
          ? h("ul", { class: "x-notes" }, notes.map((n) =>
              h("li", { class: n.unread ? "unread" : "" },
                h("a", { href: n.link || "#/dashboard", onclick: closeBell }, h("span", { class: "x-note-text", text: n.text }), h("span", { class: "x-note-when", text: timeAgo(n.at) })))))
          : h("p", { class: "x-notes-empty muted", text: "You're all caught up." }));
      document.body.append(bellPanel);
      if (X.shell && X.shell.unread) {
        api("POST", "/api/x/shell/notes/read", {}).then(() => {
          X.shell.unread = 0;
          upd();
        }, () => {});
      }
      const away = (ev) => {
        if (bellPanel && !bellPanel.contains(ev.target)) {
          closeBell();
          document.removeEventListener("click", away);
        }
      };
      setTimeout(() => document.addEventListener("click", away), 0);
    });
    return btn;
  }
  document.addEventListener("keydown", (e) => e.key === "Escape" && closeBell());
  window.addEventListener("hashchange", closeBell);

  // ------------------------------------------------------------------- mood
  function openMood() {
    const sh = X.shell;
    if (!sh) return;
    const mine = sh.moods[S.me.id];
    let pick = mine ? mine.emoji : null;
    const note = h("input", { class: "input", maxlength: 60, placeholder: "A few words (optional)", "aria-label": "A few words", value: mine ? mine.note : "" });
    const err = TP.formError();
    const btns = sh.options.moods.map((e) => h("button", { type: "button", role: "radio", class: "x-mood-pick", "aria-checked": String(e === pick), text: e, onclick() { pick = e; btns.forEach((b) => b.setAttribute("aria-checked", String(b.textContent === pick))); } }));
    const save = h("button", { class: "btn btn-primary", type: "button", text: "Save mood" });
    const done = () => {
      document.removeEventListener("keydown", onKey);
      modal.classList.add("out");
      setTimeout(() => modal.remove(), 250);
    };
    const onKey = (e) => e.key === "Escape" && done();
    save.addEventListener("click", () => TP.busy(save, err, "Saving…", async () => {
      if (!pick) throw new Error("Pick an emoji first.");
      await api("PUT", "/api/x/shell/mood", { emoji: pick, note: note.value });
      sh.moods[S.me.id] = { emoji: pick, note: note.value.trim(), at: Date.now() };
      document.dispatchEvent(new CustomEvent("tpx:summary"));
      toast("Mood updated.");
      done();
    }));
    const clear = h("button", { class: "btn btn-ghost", type: "button", text: "Clear", onclick: async () => {
      try {
        await api("PUT", "/api/x/shell/mood", { emoji: null });
        delete sh.moods[S.me.id];
        document.dispatchEvent(new CustomEvent("tpx:summary"));
        done();
      } catch (e) { toast(e.message, "err"); }
    } });
    const modal = h("div", { class: "x-modal", role: "dialog", "aria-modal": "true", "aria-label": "Set your mood" },
      h("div", { class: "x-modal-dim", onclick: done }),
      h("div", { class: "x-modal-card card card-pad stack" },
        h("h3", { text: "How are you feeling?" }),
        h("div", { class: "x-mood-grid", role: "radiogroup" }, btns), note, err,
        h("div", { class: "row" }, save, clear, h("button", { class: "btn btn-ghost", type: "button", text: "Cancel", onclick: done }))));
    document.body.append(modal);
    document.addEventListener("keydown", onKey);
    note.focus();
  }
  X.openMood = openMood;

  function moodStrip() {
    const el = h("div", { class: "x-moods" });
    const paint = () => {
      el.replaceChildren();
      const sh = X.shell;
      if (!sh || !S.boot) return (el.hidden = true);
      el.hidden = false;
      for (const p of S.boot.profiles) {
        const m = sh.moods[p.id];
        const me = p.id === S.me.id;
        const body = [TP.avatar(p, "sm"), h("span", { class: "x-mood-text" }, h("strong", { text: me ? "You" : p.name }), h("span", { class: "muted small", text: m ? m.note || "feeling " + m.emoji : me ? "Set your mood" : "No mood yet" })), m ? h("span", { class: "x-mood-emoji", text: m.emoji }) : null];
        el.append(me ? h("button", { type: "button", class: "x-mood-chip me", "aria-label": "Change your mood", onclick: openMood }, body) : h("div", { class: "x-mood-chip" }, body));
      }
    };
    const on = () => (el.isConnected ? paint() : document.removeEventListener("tpx:summary", on));
    document.addEventListener("tpx:summary", on);
    paint();
    return el;
  }

  // -------------------------------------------------------- home highlights
  function highlights() {
    const el = h("section", { class: "x-high" });
    const paint = () => {
      el.replaceChildren();
      const f = X.flags;
      const sum = X.summary || {};
      if (!f) return (el.hidden = true);
      const other = X.otherProfile();
      const cards = [];
      if (f.letters && sum.letters) {
        const n = sum.letters.sealed;
        cards.push(card("letters", "mail", "Letters", n ? `${n} sealed letter${n > 1 ? "s" : ""} waiting for you` : "No sealed letters right now", "Open letters", n ? `${n} new` : ""));
      }
      if (f.likes && sum.likes && other) {
        const c = (id, k) => (sum.likes.counts.find((x) => x.authorId === id && x.kind === k) || { n: 0 }).n;
        const row = (label, id) => {
          const l = c(id, "like"), d = c(id, "dislike"), t = l + d;
          const bar = h("div", { class: "x-mini-bar" }, h("span", { class: "pos" }), h("span", { class: "neg" }));
          bar.firstChild.style.flexGrow = t ? l : 1;
          bar.lastChild.style.flexGrow = t ? d : 1;
          if (!t) bar.classList.add("empty");
          return h("div", { class: "x-mini" }, h("span", { class: "small", text: label }), bar, h("span", { class: "small muted", text: `${l} 👍 · ${d} 👎` }));
        };
        cards.push(card("likes", "scale", "Likes & Dislikes", null, "Open", "", [row(`You → ${other.name}`, S.me.id), row(`${other.name} → You`, other.id)]));
      }
      if (f.quiz && sum.quiz) {
        const q = sum.quiz;
        const body = q.latest ? `${q.latest.takerId === S.me.id ? "You" : X.nameOf(q.latest.takerId)} scored ${q.latest.score}/${q.latest.total} on “${q.latest.title}”` : q.toTake ? `${q.toTake} quiz${q.toTake > 1 ? "zes" : ""} waiting for you` : "No quiz results yet";
        cards.push(card("quiz", "target", "Quiz", body, "Open quizzes", q.toTake ? `${q.toTake} to take` : ""));
      }
      el.hidden = !cards.length;
      if (cards.length) el.append(h("h3", { class: "x-hub-title", text: "Highlights" }), h("div", { class: "x-high-grid" }, cards));
    };
    function card(key, icon, title, text, cta, badge, extra) {
      return h("a", { class: `x-high-card hc-${key}`, href: `#/x/${key}` },
        h("div", { class: "x-high-top" }, h("span", { class: "x-high-icon" }, X.icon(icon, 20)), h("strong", { text: title }), badge ? h("span", { class: "x-badge static", text: badge }) : null),
        text ? h("p", { class: "x-high-text", text }) : null, extra || null, h("span", { class: "x-high-cta", text: cta + " →" }));
    }
    const on = () => (el.isConnected ? paint() : document.removeEventListener("tpx:summary", on));
    document.addEventListener("tpx:summary", on);
    paint();
    return el;
  }

  const origHub = X.slots.hub;
  X.slots.hub = function () {
    const wrap = h("div", { class: "x-home" });
    wrap.append(moodStrip(), look.layout === "side" ? highlights() : origHub ? origHub() : null);
    if (!X.shell) X.poll();
    return wrap;
  };

  // -------------------------------------------------------------- the layout
  function navLink(href, icon, text, badge) {
    const active = location.hash === href || (href !== "#/dashboard" && location.hash.startsWith(href));
    return h("a", { class: "x-link" + (active ? " active" : ""), href }, X.icon(icon, 19), h("span", { text }), badge ? h("span", { class: "x-badge static", text: badge }) : null);
  }

  X.wrapChrome = function (bar, main) {
    const other = X.otherProfile();
    const bell = makeBell();
    if (look.layout !== "side") {
      const nav = bar.querySelector(".nav");
      bar.classList.add("x-has-bell");
      if (nav) {
        const av = nav.querySelector(".avatar");
        if (isOwner()) nav.insertBefore(h("a", { class: "x-owner-link" + (location.hash === "#/x/owner" ? " active" : ""), href: "#/x/owner", title: "Owner panel", "aria-label": "Owner panel" }, X.icon("shield", 19)), nav.querySelector(".nav-btn"));
        nav.insertBefore(bell, av);
      }
      if (!X.shell) X.poll();
      return null;
    }

    // ---- sidebar layout
    const side = h("aside", { class: "x-sidebar", "aria-label": "Sections" });
    const shell = h("div", { class: "x-shell x-side" });
    const closeDrawer = () => shell.classList.remove("open");
    const paintNav = () => {
      const f = X.flags || {};
      const sum = X.summary || {};
      const mood = X.shell && X.shell.moods[S.me.id];
      side.replaceChildren(
        h("a", { class: "x-side-brand", href: "#/dashboard" },
          svg("svg", { viewBox: "0 0 32 32", class: "brand-mark", "aria-hidden": "true" }, svg("circle", { cx: 12, cy: 16, r: 9, fill: "#8b7bff", "fill-opacity": ".85" }), svg("circle", { cx: 20, cy: 16, r: 9, fill: "#35d4e8", "fill-opacity": ".75" })),
          h("span", { text: "Two Perspectives" })),
        h("button", { class: "x-side-me", type: "button", onclick: openMood, "aria-label": "Set your mood" },
          TP.avatar({ id: S.me.id, name: S.me.name, avatar: S.me.avatar }, "sm"),
          h("span", { class: "x-side-me-text" }, h("strong", { text: S.me.name }), h("span", { class: "muted small", text: mood ? `${mood.emoji} ${mood.note || "feeling " + mood.emoji}` : "Set your mood" }))),
        h("nav", { class: "x-links" },
          navLink("#/dashboard", "home", "Home"),
          other ? navLink(`#/profile/${other.id}`, "user", `What ${other.name} wrote`) : null,
          other ? navLink(`#/review/${other.id}`, "pencil", `Review ${other.name}`) : null,
          f.letters || f.likes || f.quiz ? h("p", { class: "x-side-title", text: "Activities" }) : null,
          f.letters ? navLink("#/x/letters", "mail", "Letters", sum.letters && sum.letters.sealed ? String(sum.letters.sealed) : "") : null,
          f.likes ? navLink("#/x/likes", "scale", "Likes & Dislikes") : null,
          f.quiz ? navLink("#/x/quiz", "target", "Quiz", sum.quiz && sum.quiz.toTake ? String(sum.quiz.toTake) : "") : null),
        h("div", { class: "x-side-grow" }),
        h("nav", { class: "x-links x-links-bottom" },
          navLink("#/settings", "sliders", "Settings"),
          isOwner() ? navLink("#/x/owner", "shield", "Owner panel") : null,
          h("button", { class: "x-link x-link-btn", type: "button", onclick: () => document.querySelector(".nav-btn") ? document.querySelector(".nav-btn").click() : null }, X.icon("logout", 19), h("span", { text: "Log out" }))));
      side.querySelectorAll("a.x-link").forEach((a) => a.addEventListener("click", closeDrawer));
    };
    paintNav();
    const onSum = () => (side.isConnected ? paintNav() : document.removeEventListener("tpx:summary", onSum));
    document.addEventListener("tpx:summary", onSum);

    // top bar: hamburger (phones), brand, bell, avatar. The old links live in the sidebar now.
    const brand = bar.querySelector(".brand");
    const logoutBtn = bar.querySelector(".nav-btn"); // keeps the original log out handler alive
    const burger = h("button", { class: "x-burger", type: "button", "aria-label": "Open menu", onclick: () => shell.classList.toggle("open") }, X.icon("menu", 22));
    bar.replaceChildren(burger, brand, h("span", { class: "x-top-grow" }), bell, TP.avatar({ id: S.me.id, name: S.me.name, avatar: S.me.avatar }, "sm"));
    if (logoutBtn) {
      logoutBtn.className = "x-hidden-logout";
      logoutBtn.hidden = true;
      bar.append(logoutBtn);
    }
    shell.append(side, h("div", { class: "x-shell-main" }, bar, main), h("div", { class: "x-scrim", onclick: closeDrawer }));
    if (!X.shell) X.poll();
    return [shell];
  };

  // ------------------------------------------------- Settings: look and fresh start
  X.slots.settings = function () {
    const el = h("div", { class: "stack" });
    const paint = () => {
      const sh = X.shell;
      const theme = (sh && (sh.prefs.theme || sh.site.theme)) || look.theme;
      const layout = (sh && (sh.prefs.layout || sh.site.layout)) || look.layout;
      const save = async (patch) => {
        try {
          await api("PUT", "/api/x/shell/prefs", patch);
          if (sh) Object.assign(sh.prefs, patch);
          syncLook();
          paint();
        } catch (e) { toast(e.message, "err"); }
      };
      const pw = h("input", { class: "input", type: "password", autocomplete: "current-password", placeholder: "Your password", "aria-label": "Your password" });
      const err = TP.formError();
      const wipe = h("button", { class: "btn btn-danger", type: "button" }, X.icon("refresh", 17), " Clear everything I wrote");
      wipe.addEventListener("click", () => TP.busy(wipe, err, "Clearing…", async () => {
        if (!pw.value) throw new Error("Enter your password to confirm.");
        if (!window.confirm("This permanently deletes everything YOU wrote (reviews, letters, likes, quizzes, mood). Your account, name and picture stay. Continue?")) return;
        await api("POST", "/api/x/me/reset", { password: pw.value });
        pw.value = "";
        X.summary = null;
        toast("All clean. A fresh start.");
        X.poll();
        TP.go("/dashboard");
      }));
      el.replaceChildren(
        h("section", { class: "card card-pad stack" },
          h("h3", { text: "Look & feel" }),
          h("span", { class: "field-label", text: "Theme" }),
          h("div", { class: "x-themes", role: "radiogroup", "aria-label": "Theme" }, Object.entries(THEME_NAMES).map(([k, name]) =>
            h("button", { type: "button", role: "radio", class: "x-theme-sw", "data-theme": k, "aria-checked": String(theme === k), onclick: () => save({ theme: k }) }, h("span", { class: "x-theme-dot" }), h("span", { text: name })))),
          h("span", { class: "field-label", text: "Layout" }),
          h("div", { class: "lt-tabs x-seg", role: "radiogroup", "aria-label": "Layout" },
            h("button", { type: "button", role: "radio", class: layout === "classic" ? "on" : "", "aria-checked": String(layout === "classic"), text: "Classic", onclick: () => save({ layout: "classic" }) }),
            h("button", { type: "button", role: "radio", class: layout === "side" ? "on" : "", "aria-checked": String(layout === "side"), text: "Sidebar", onclick: () => save({ layout: "side" }) })),
          h("p", { class: "muted small", text: "Only you see these choices on this account." })),
        h("section", { class: "card card-pad stack" }, h("h3", { text: "Mood" }),
          h("p", { class: "muted", text: "Let the other person know how you're feeling." }),
          h("button", { class: "btn", type: "button", onclick: openMood }, X.icon("smile", 17), " Set my mood")),
        h("section", { class: "card card-pad stack x-danger" }, h("h3", { text: "Start fresh" }),
          h("p", { class: "muted", text: "Clears everything you wrote: your reviews, letters, likes and dislikes, quizzes and mood. Your account, name, picture and password stay. What the other person wrote stays too. This can't be undone." }),
          pw, err, wipe));
    };
    paint();
    if (!X.shell) {
      const on = () => { document.removeEventListener("tpx:summary", on); if (el.isConnected) paint(); };
      document.addEventListener("tpx:summary", on);
      X.poll();
    }
    return el;
  };

  // ------------------------------------------------------------ owner route
  async function ownerView(_, token) {
    if (!document.getElementById("x-base-css")) document.head.append(h("link", { id: "x-base-css", rel: "stylesheet", href: "/activities.css" }));
    TP.loadingView();
    await X.loadAsset("owner");
    if (token !== TP.token()) return;
    await X.mods.owner.view(token);
  }
  TP.routes.push([/^\/x\/owner$/, ownerView, true]);
})();
