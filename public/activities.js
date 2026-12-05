"use strict";
// Two Perspectives — the three optional activities: shared glue.
// Home tiles, Settings switches, the "new letter" pop-up and the page loader live here.
// Each activity's own screens are in x-letters.js / x-likes.js / x-quiz.js and are loaded
// only when opened. If anything here fails, the original site carries on unchanged.
(function () {
  const TP = window.TP;
  if (!TP) return;
  const { S, api, h, toast } = TP;

  const META = {
    letters: { name: "Letters I Never Sent", emoji: "💌", blurb: "Words you kept inside — sealed until the other opens them.", cls: "tile-letters" },
    likes: { name: "Likes & Dislikes", emoji: "⚖️", blurb: "Things you like and dislike about each other, side by side.", cls: "tile-likes" },
    quiz: { name: "How Well Do You Know Me?", emoji: "🎯", blurb: "Make a quiz for the other person — then see how they did.", cls: "tile-quiz" },
  };
  const KEYS = Object.keys(META);
  const X = (window.TPX = { slots: {}, mods: {}, META });

  X.flags = null; // { letters: bool, ... } — null until known
  X.master = {};
  X.failsafe = false;
  X.summary = null;

  const off = () => Object.fromEntries(KEYS.map((k) => [k, false]));
  const nameOf = (id) => {
    const p = S.boot && S.boot.profiles.find((x) => x.id === id);
    return p ? p.name : "Someone";
  };
  X.nameOf = nameOf;
  X.otherProfile = () => (S.boot ? S.boot.profiles.find((p) => p.id !== (S.me && S.me.id)) : null);

  // ------------------------------------------------------------ switches
  X.loadFlags = async function () {
    try {
      const d = await api("GET", "/api/x/flags");
      X.flags = d.flags;
      X.master = d.master || {};
      X.failsafe = !!d.failsafe;
    } catch (e) {
      if (e.status === 401) throw e;
      X.flags = off(); // can't tell => treat as OFF
      X.failsafe = true;
    }
    return X.flags;
  };

  // ------------------------------------------------------- summary poller
  const popped = new Set();
  let polling = false;
  X.poll = async function () {
    if (polling || !S.me || document.hidden) return;
    polling = true;
    try {
      const d = await api("GET", "/api/x/summary");
      X.flags = d.flags;
      X.failsafe = !!d.failsafe;
      X.summary = d;
      if (d.shell) X.shell = d.shell;
      document.dispatchEvent(new CustomEvent("tpx:summary"));
      if (d.flags.letters && d.letters && d.letters.fresh.length) popup(d.letters.fresh);
    } catch (e) {
      /* quiet: the activities are optional, the site must never complain about them */
    } finally {
      polling = false;
    }
  };
  setInterval(X.poll, 4500);
  document.addEventListener("visibilitychange", () => !document.hidden && X.poll());
  window.addEventListener("focus", () => X.poll());
  setTimeout(X.poll, 600);

  // --------------------------------------------- new-letter pop-up animation
  function popupBox() {
    let box = document.getElementById("x-popups");
    if (!box) {
      box = h("div", { id: "x-popups", class: "x-popups", "aria-live": "polite" });
      document.body.append(box);
    }
    return box;
  }
  function popup(fresh) {
    const items = fresh.filter((f) => !popped.has(f.id)).slice(0, 3);
    if (!items.length) return;
    items.forEach((f) => popped.add(f.id));
    api("POST", "/api/x/letters/seen", { ids: items.map((f) => f.id) }).catch(() => popped.clear());
    for (const f of items) {
      const card = h("div", { class: `x-pop t-${f.theme}`, role: "status" },
        h("div", { class: "x-pop-env" },
          h("div", { class: "x-pop-flap" }),
          h("div", { class: "x-pop-seal", "aria-hidden": "true", text: f.emoji })),
        h("div", { class: "x-pop-text" },
          h("strong", { text: `A new letter from ${f.fromName}` }),
          h("span", { text: "It's sealed. Open it whenever you're ready." })),
        h("div", { class: "x-pop-actions" },
          h("a", { class: "btn btn-small btn-primary", href: "#/x/letters", text: "Open letters", onclick: () => close() }),
          h("button", { class: "btn btn-small btn-ghost", type: "button", text: "Later", onclick: () => close() })));
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        card.classList.add("out");
        setTimeout(() => card.remove(), 500);
      };
      popupBox().append(card);
      setTimeout(close, 11000);
    }
  }

  // -------------------------------------------------------------- home tiles
  X.slots.hub = function () {
    const el = h("section", { class: "x-hub" });
    const paint = () => {
      const f = X.flags;
      const sum = X.summary || {};
      el.replaceChildren();
      if (!f || !KEYS.some((k) => f[k])) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      const badge = {
        letters: sum.letters ? (sum.letters.sealed ? `${sum.letters.sealed} sealed` : "") : "",
        quiz: sum.quiz ? (sum.quiz.toTake ? `${sum.quiz.toTake} to take` : sum.quiz.resultsOnMine ? `${sum.quiz.resultsOnMine} result${sum.quiz.resultsOnMine > 1 ? "s" : ""}` : "") : "",
      };
      el.append(
        h("h3", { class: "x-hub-title", text: "Little extras" }),
        h("div", { class: "x-tiles" },
          KEYS.filter((k) => f[k]).map((k) =>
            h("a", { class: `x-tile ${META[k].cls}`, href: `#/x/${k}` },
              h("span", { class: "x-tile-emoji", "aria-hidden": "true", text: META[k].emoji }),
              h("span", { class: "x-tile-body" }, h("strong", { text: META[k].name }), h("span", { text: META[k].blurb })),
              badge[k] ? h("span", { class: "x-badge", text: badge[k] }) : null))));
    };
    const onSummary = () => {
      if (!el.isConnected) return document.removeEventListener("tpx:summary", onSummary);
      paint();
    };
    document.addEventListener("tpx:summary", onSummary);
    paint();
    if (!X.flags) X.poll();
    return el;
  };

  // ------------------------------------------------- Settings → switches
  X.slots.settings = function () {
    const el = h("section", { class: "card card-pad stack x-switches" });
    const paint = () => {
      el.replaceChildren(
        h("h3", { text: "Activities" }),
        h("p", { class: "muted", text: "Extra things to do together. Either of you can switch any of them off and on. Turning one off hides it for both of you and changes nothing else — your profiles, scores and reviews are never touched, and what you wrote is kept for when it's back on." }),
        X.failsafe ? h("p", { class: "banner warn", text: "The switches can't be reached right now, so the activities are paused. Everything else works as normal." }) : null,
        ...KEYS.map((k) => {
          const on = !!(X.flags && X.flags[k]);
          const locked = X.master[k] === false || X.failsafe || !X.flags;
          const btn = h("button", {
            type: "button", class: "x-switch" + (on ? " on" : ""), role: "switch", "aria-checked": String(on),
            "aria-label": `${META[k].name}: ${on ? "on" : "off"}`, disabled: locked,
            async onclick() {
              btn.disabled = true;
              try {
                const d = await api("PUT", `/api/x/flags/${k}`, { on: !on });
                X.flags = d.flags;
                X.master = d.master || X.master;
                X.failsafe = !!d.failsafe;
                X.summary = null;
                toast(`${META[k].name} is ${X.flags[k] ? "on" : "off"}.`);
              } catch (e) {
                toast(e.message, "err");
              }
              paint();
            },
          }, h("span", { class: "x-knob" }));
          return h("div", { class: "x-switch-row" },
            h("span", { class: "x-switch-emoji", "aria-hidden": "true", text: META[k].emoji }),
            h("div", { class: "x-switch-text" }, h("strong", { text: META[k].name }),
              h("span", { class: "muted small", text: X.master[k] === false ? "Switched off by the site owner (config.js)" : on ? "On" : "Off" })),
            btn);
        }));
    };
    paint();
    X.loadFlags().then(paint, () => {});
    return el;
  };

  // ----------------------------------------------------------- page loader
  const assets = {};
  function loadAsset(key) {
    if (!assets[key]) {
      assets[key] = new Promise((resolve, reject) => {
        const css = h("link", { rel: "stylesheet", href: `/x-${key}.css` });
        document.head.append(css);
        const js = h("script", { src: `/x-${key}.js` });
        js.onload = () => (X.mods[key] ? resolve() : reject(new Error("missing")));
        js.onerror = () => reject(new Error("load"));
        document.head.append(js);
      }).catch((e) => {
        delete assets[key];
        throw e;
      });
    }
    return assets[key];
  }
  X.loadAsset = loadAsset;

  function note(key, title, text, btn) {
    TP.show(
      h("section", { class: "card card-pad center stack x-note" },
        h("div", { class: "x-note-emoji", "aria-hidden": "true", text: META[key].emoji }),
        h("h2", { text: title }), h("p", { class: "muted", text: text }), btn || h("a", { class: "btn btn-primary", href: "#/dashboard", text: "Back home" })),
      { title: META[key].name }
    );
  }

  async function activityView([key, rest], token) {
    if (!document.getElementById("x-base-css")) document.head.append(h("link", { id: "x-base-css", rel: "stylesheet", href: "/activities.css" }));
    TP.loadingView();
    await X.loadFlags();
    if (token !== TP.token()) return;
    if (!X.flags[key]) {
      return note(key, `${META[key].name} is switched off`, X.failsafe ? "The activities are paused right now. The rest of the site is working as normal." : "Everything you wrote is safe, and it will be here when it's switched back on (Settings → Activities).");
    }
    try {
      await loadAsset(key);
      if (token !== TP.token()) return;
      await X.mods[key].view((rest || "").split("/").filter(Boolean), token);
    } catch (e) {
      if (token !== TP.token()) return;
      if (e.status === 401) return TP.handleAuthLost();
      if (e.code === "activity_off") return note(key, `${META[key].name} is switched off`, "It was just switched off. Your writing is kept for when it's back on.");
      note(key, "This activity hit a snag", `${e.message || "Something went wrong."} The rest of the site is fine.`,
        h("div", { class: "row center-row" }, h("button", { class: "btn", type: "button", text: "Try again", onclick: () => TP.go(location.hash.replace(/^#/, "")) }), h("a", { class: "btn btn-ghost", href: "#/dashboard", text: "Back home" })));
    }
  }
  TP.routes.push([/^\/x\/(letters|likes|quiz)(?:\/(.*))?$/, activityView, true]);

  // ------------------------------------------------ small shared UI helpers
  X.header = (key, title, sub, back) =>
    h("div", { class: "page-head x-head" },
      h("a", { class: "x-back", href: back || "#/dashboard", text: back ? "← Back" : "← Home" }),
      h("h2", {}, h("span", { class: "x-head-emoji", "aria-hidden": "true", text: META[key].emoji }), " ", title),
      sub ? h("p", { class: "muted", text: sub }) : null);

  // Re-runs `fn` every few seconds while `root` is on screen (and when the tab wakes up).
  X.live = function (root, token, fn, ms = 4000) {
    const alive = () => root.isConnected && token === TP.token();
    const tick = async () => {
      if (!alive()) return clearInterval(t);
      if (document.hidden) return;
      try {
        await fn();
      } catch (e) {
        if (e.status === 401) TP.handleAuthLost();
        else if (e.code === "activity_off") TP.go(location.hash.replace(/^#/, ""));
      }
    };
    const t = setInterval(tick, ms);
    TP.setRefresh(tick);
  };

  // Two-tap delete: first tap asks, second confirms.
  X.confirmButton = function (label, confirmLabel, action, cls = "btn btn-danger btn-small") {
    let armed = false;
    let timer;
    const b = h("button", {
      type: "button", class: cls, text: label,
      async onclick() {
        if (!armed) {
          armed = true;
          b.textContent = confirmLabel;
          timer = setTimeout(() => { armed = false; b.textContent = label; }, 4000);
          return;
        }
        clearTimeout(timer);
        b.disabled = true;
        try {
          await action();
        } catch (e) {
          toast(e.message, "err");
          b.disabled = false;
          armed = false;
          b.textContent = label;
        }
      },
    });
    return b;
  };
})();
