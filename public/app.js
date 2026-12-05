"use strict";
// Two Perspectives — the website. No build step: this file runs as-is in the browser.
(function () {
  const app = document.getElementById("app");
  const toastBox = document.getElementById("toasts");

  const S = { boot: null, me: null, recovery: null };
  let current = {}; // what the open page can do: refresh(), leave(), flush()
  let routeToken = 0; // bumps on every navigation so slow loads can't paint the wrong page
  let pollTimer = null;
  let listenersAdded = false;
  let idCounter = 0;
  const uid = () => "f" + ++idCounter;

  // ------------------------------------------------------------- tiny DOM kit
  function append(el, kids) {
    for (const k of kids) {
      if (k === null || k === undefined || k === false) continue;
      if (Array.isArray(k)) append(el, k);
      else el.append(k.nodeType ? k : document.createTextNode(String(k)));
    }
  }
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "value" || k === "checked" || k === "disabled") el[k] = v;
        else el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    append(el, kids);
    return el;
  }
  function svg(tag, attrs, ...kids) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    append(el, kids);
    return el;
  }

  // -------------------------------------------------------------------- utils
  async function api(method, path, body) {
    let res;
    try {
      res = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: body !== undefined ? { "Content-Type": "application/json" } : {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      const err = new Error("Can't reach the server. Check your internet connection and try again.");
      err.status = 0;
      throw err;
    }
    let data = null;
    try {
      data = await res.json();
    } catch {}
    if (!res.ok) {
      const err = new Error((data && data.message) || "Something went wrong. Please try again.");
      err.status = res.status;
      err.code = data && data.error;
      throw err;
    }
    return data;
  }

  function timeAgo(ms) {
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 45) return "just now";
    const m = Math.round(s / 60);
    if (m < 60) return m + " min ago";
    const hr = Math.round(m / 60);
    if (hr < 24) return hr + (hr === 1 ? " hour ago" : " hours ago");
    const d = Math.round(hr / 24);
    if (d < 30) return d + (d === 1 ? " day ago" : " days ago");
    return new Date(ms).toLocaleDateString();
  }

  const scoreOf = (p, n) => (p + n === 0 ? null : Math.round(((10 * p) / (p + 1.5 * n)) * 10) / 10);
  const firstLetter = (name) => [...String(name || "?").trim()][0].toUpperCase();

  function toast(message, kind) {
    const t = h("div", { class: "toast" + (kind === "err" ? " err" : ""), role: "status", text: message });
    toastBox.append(t);
    setTimeout(() => t.classList.add("out"), 3200);
    setTimeout(() => t.remove(), 3700);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = h("textarea", { class: "offscreen", readonly: true, value: text });
      document.body.append(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {}
      ta.remove();
      return ok;
    }
  }

  // Shrinks a chosen photo to a small square so it saves fast and stays private.
  function fileToAvatar(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) return reject(new Error("Please choose an image file."));
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const side = Math.min(img.width, img.height);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#1a2036";
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("That picture couldn't be opened. Try a JPG or PNG."));
      };
      img.src = url;
    });
  }

  // ---------------------------------------------------------- shared widgets
  function slotOf(id) {
    const i = S.boot ? S.boot.profiles.findIndex((p) => p.id === id) : -1;
    return i === 1 ? 2 : 1;
  }

  function avatar(p, size) {
    const cls = "avatar avatar-" + size;
    if (p.avatar) return h("img", { class: cls, src: p.avatar, alt: p.name + "'s picture" });
    const slot = p.slot || slotOf(p.id);
    return h("div", { class: `${cls} avatar-fallback hue-${slot}`, "aria-hidden": "true", text: firstLetter(p.name) });
  }

  function scoreRing(score, size) {
    const r = 44;
    const c = 2 * Math.PI * r;
    const prog = svg("circle", {
      class: "ring-prog", cx: 50, cy: 50, r, fill: "none", "stroke-width": 8,
      "stroke-linecap": "round", "stroke-dasharray": c.toFixed(2), transform: "rotate(-90 50 50)",
    });
    prog.style.strokeDashoffset = c;
    const center = h("div", { class: "ring-center" });
    const el = h(
      "div",
      { class: "ring", role: "img" },
      svg("svg", { viewBox: "0 0 100 100", class: "ring-svg", "aria-hidden": "true" },
        svg("circle", { class: "ring-track", cx: 50, cy: 50, r, fill: "none", "stroke-width": 8 }), prog),
      center
    );
    if (size) el.style.setProperty("--ring-size", size + "px");
    el.update = function (value) {
      center.replaceChildren();
      if (value === null || value === undefined) {
        center.append(h("div", { class: "ring-na", text: "Not Rated" }));
        el.setAttribute("aria-label", "Not rated yet");
        prog.style.strokeDashoffset = c;
      } else {
        center.append(h("div", { class: "ring-num", text: value.toFixed(1) }), h("div", { class: "ring-of", text: "out of 10" }));
        el.setAttribute("aria-label", `Score ${value.toFixed(1)} out of 10`);
        prog.style.stroke = `hsl(${Math.round(value * 12)} 80% 62%)`;
        prog.style.strokeDashoffset = c * (1 - value / 10);
      }
    };
    el.update(null);
    if (score !== null && score !== undefined) requestAnimationFrame(() => requestAnimationFrame(() => el.update(score)));
    return el;
  }

  function textField(label, opts = {}) {
    const id = uid();
    const input = h("input", {
      class: "input", id, type: opts.type || "text", autocomplete: opts.autocomplete || "off",
      maxlength: opts.maxlength, placeholder: opts.placeholder, required: opts.required === false ? null : true,
      autocapitalize: opts.autocapitalize || "off", spellcheck: "false", value: opts.value || "",
    });
    const el = h("div", { class: "field" }, h("label", { class: "field-label", for: id, text: label }), input, opts.hint && h("div", { class: "hint", text: opts.hint }));
    return { el, input };
  }

  function passwordField(label, opts = {}) {
    const id = uid();
    const input = h("input", {
      class: "input", id, type: "password", autocomplete: opts.autocomplete || "current-password",
      required: true, autocapitalize: "off", spellcheck: "false",
    });
    const toggle = h("button", {
      type: "button", class: "toggle-pw", "aria-pressed": "false", "aria-label": "Show password", text: "Show",
      onclick() {
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        toggle.textContent = show ? "Hide" : "Show";
        toggle.setAttribute("aria-pressed", String(show));
        toggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
      },
    });
    const el = h("div", { class: "field" },
      h("label", { class: "field-label", for: id, text: label }),
      h("div", { class: "input-wrap" }, input, toggle),
      opts.hint && h("div", { class: "hint", text: opts.hint }));
    return { el, input };
  }

  function formError() {
    const el = h("p", { class: "form-error", role: "alert", hidden: true });
    el.set = (msg) => {
      el.textContent = msg || "";
      el.hidden = !msg;
    };
    return el;
  }

  // Runs an async action while a button shows "working…"; shows errors under the form.
  async function busy(button, errorEl, label, action) {
    const original = button.textContent;
    button.disabled = true;
    button.textContent = label;
    errorEl.set("");
    try {
      await action();
    } catch (e) {
      if (e.status === 401 && S.me) return handleAuthLost();
      errorEl.set(e.message);
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  function avatarPicker(initial, nameHint) {
    let value; // undefined = unchanged, null = remove, string = new picture
    let shown = initial || null;
    const preview = h("div");
    const err = h("div", { class: "hint", role: "alert" });
    const paint = () =>
      preview.replaceChildren(
        shown
          ? h("img", { class: "avatar avatar-lg", src: shown, alt: "Profile picture preview" })
          : h("div", { class: "avatar avatar-lg avatar-fallback hue-1", "aria-hidden": "true", text: firstLetter(nameHint ? nameHint() : "?") })
      );
    const file = h("input", {
      type: "file", accept: "image/*",
      async onchange() {
        err.textContent = "";
        const f = file.files && file.files[0];
        if (!f) return;
        try {
          shown = await fileToAvatar(f);
          value = shown;
          paint();
        } catch (e) {
          err.textContent = e.message;
        }
        file.value = "";
      },
    });
    const remove = h("button", {
      type: "button", class: "btn btn-ghost btn-small", text: "Remove",
      onclick() {
        shown = null;
        value = null;
        paint();
      },
    });
    paint();
    const el = h("div", { class: "field" },
      h("span", { class: "field-label", text: "Profile picture (optional)" }),
      h("div", { class: "picker" }, preview,
        h("div", { class: "picker-actions" },
          h("button", { type: "button", class: "btn btn-small", text: "Choose picture", onclick: () => file.click() }), remove, file)),
      err);
    return { el, get value() { return value; }, refresh: paint };
  }

  function recoveryBox(code) {
    const copy = h("button", {
      type: "button", class: "btn btn-ghost btn-small", text: "Copy code",
      async onclick() {
        copy.textContent = (await copyText(code)) ? "Copied ✓" : "Press and hold the code to copy it";
      },
    });
    return h("div", { class: "recovery-box" }, h("div", { class: "recovery-code", text: code }), copy);
  }

  function chip(word, kind, extra) {
    return h("span", { class: `chip ${kind} static`, "data-custom": extra ? "1" : null }, word, extra ? h("span", { class: "tag-custom", text: "custom" }) : null);
  }

  // Optional extras (public/activities.js) can fill named slots. If they're missing or
  // throw, the slot is simply empty and nothing else is affected.
  function slot(name) {
    try {
      const fn = window.TPX && window.TPX.slots && window.TPX.slots[name];
      return fn ? fn() : null;
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------- page chrome
  function nav() {
    const link = (href, text) => h("a", { href, class: location.hash.startsWith(href) ? "active" : null, text });
    return h("nav", { class: "nav", "aria-label": "Main" },
      link("#/dashboard", "Home"), link("#/settings", "Settings"),
      h("button", { class: "nav-btn", type: "button", text: "Log out", onclick: logout }),
      avatar({ id: S.me.id, name: S.me.name, avatar: S.me.avatar }, "sm"));
  }

  function show(node, opts = {}) {
    const chrome = opts.chrome || "auth";
    const bar = h("header", { class: "topbar" },
      h("a", { class: "brand", href: S.me ? "#/dashboard" : "#/" },
        svg("svg", { viewBox: "0 0 32 32", class: "brand-mark", "aria-hidden": "true" },
          svg("circle", { cx: 12, cy: 16, r: 9, fill: "#8b7bff", "fill-opacity": ".85" }),
          svg("circle", { cx: 20, cy: 16, r: 9, fill: "#35d4e8", "fill-opacity": ".75" })),
        h("span", { text: "Two Perspectives" })),
      chrome === "auth" && S.me ? nav() : null);
    const main = h("main", { id: "main", class: "view", tabindex: "-1" }, node);
    let kids = [bar, main];
    try {
      // optional sidebar layout (public/x-shell.js); falls back to the classic layout on any problem
      const wrap = chrome === "auth" && S.me && window.TPX && window.TPX.wrapChrome ? window.TPX.wrapChrome(bar, main, opts) : null;
      if (wrap) kids = wrap;
    } catch {
      kids = [bar, main];
    }
    app.replaceChildren(...kids);
    document.title = opts.title ? `${opts.title} · Two Perspectives` : "Two Perspectives";
  }

  function swap(node) {
    const main = document.getElementById("main");
    if (!main) return;
    node.classList.add("noanim");
    main.replaceChildren(node);
  }

  function loadingView(chrome) {
    show(h("div", {}, h("div", { class: "skeleton sk-title" }), h("div", { class: "skeleton sk-card" })), { chrome });
  }

  function errorView(message, retry) {
    show(
      h("section", { class: "card card-pad center stack" },
        h("h2", { text: "Something went wrong" }),
        h("p", { class: "muted", text: message }),
        retry ? h("button", { class: "btn btn-primary", type: "button", text: "Try again", onclick: retry }) : null),
      { chrome: S.me ? "auth" : "plain" }
    );
  }

  // --------------------------------------------------------------- routing
  function go(path) {
    const target = "#" + path;
    if (location.hash === target) route();
    else location.hash = target;
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  function startPolling(refresh) {
    current.refresh = refresh;
    stopPolling();
    pollTimer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 8000); // the other person's changes show up within seconds
  }

  async function loadBoot() {
    S.boot = await api("GET", "/api/state");
    S.me = S.boot.me;
  }

  function handleAuthLost() {
    S.me = null;
    toast("Please log in again.", "err");
    go("/login");
  }

  async function logout() {
    try {
      await api("POST", "/api/logout", {});
    } catch {}
    S.me = null;
    S.recovery = null;
    try {
      await loadBoot();
    } catch {}
    go("/");
    toast("You're logged out.");
  }

  const routes = [
    [/^\/?$/, welcomeView, false],
    [/^\/login$/, loginView, false],
    [/^\/join$/, joinView, false],
    [/^\/forgot(?:\/(\d+))?$/, forgotView, false],
    [/^\/recovery$/, recoveryView, true],
    [/^\/dashboard$/, dashboardView, true],
    [/^\/profile\/(\d+)$/, profileView, true],
    [/^\/review\/(\d+)$/, reviewView, true],
    [/^\/settings$/, settingsView, true],
  ];

  async function route() {
    stopPolling();
    if (current.leave) {
      try {
        current.leave();
      } catch {}
    }
    current = {};
    const token = ++routeToken;
    const path = location.hash.replace(/^#/, "") || "/";
    for (const [re, view, needsLogin] of routes) {
      const m = path.match(re);
      if (!m) continue;
      if (needsLogin && !S.me) return go("/login");
      try {
        await view(m.slice(1), token);
      } catch (e) {
        if (token !== routeToken) return;
        if (e.status === 401) return handleAuthLost();
        errorView(e.message, route);
      }
      window.scrollTo(0, 0);
      return;
    }
    go("/");
  }

  // ===================================================== 1. WELCOME
  function welcomeView() {
    const b = S.boot;
    const next = S.me ? "/dashboard" : b.phase === "first" ? "/join" : "/login";
    show(
      h("section", { class: "welcome" },
        h("div", { class: "orbs", "aria-hidden": "true" }, h("span", { class: "orb orb-a" }), h("span", { class: "orb orb-b" })),
        h("p", { class: "eyebrow", text: "A private space for two" }),
        h("h1", { class: "hero-title" }, "Two ", h("span", { class: "grad", text: "Perspectives" })),
        h("p", { class: "hero-tag", text: "Two People. Two Perspectives. One Shared Story." }),
        h("p", { class: "hero-text", text: "Welcome. This is a small, private place where two people describe each other in their own words, share how they feel, and see themselves through each other's eyes." }),
        b.setupNeeded
          ? h("p", { class: "banner warn", text: "Owner note: this site isn't set up yet. Change the two access codes in config.js (see the README), then reload." })
          : null,
        h("button", { class: "btn btn-primary btn-lg", type: "button", text: S.me ? "Continue to your dashboard" : "Continue", onclick: () => go(next) })
      ),
      { chrome: "plain" }
    );
  }

  // ===================================================== 2. REGISTRATION
  function joinView() {
    const b = S.boot;
    if (S.me) return go("/dashboard");
    if (b.phase === "closed") {
      show(
        h("section", { class: "card card-pad form-card center stack" },
          h("h2", { text: "Registration is closed" }),
          h("p", { class: "muted", text: "Both people have already joined this site." }),
          h("a", { class: "btn btn-primary", href: "#/login", text: "Go to log in" })),
        { chrome: "plain", title: "Registration closed" }
      );
      return;
    }
    const first = b.phase === "first";
    const code = textField(first ? "Initial access code" : "Invitation code", {
      hint: first ? "The secret code set by the owner of this site." : "The invitation code your partner shared with you.",
    });
    const name = textField("Your name", { maxlength: b.limits.name, autocomplete: "nickname", autocapitalize: "words" });
    const pw = passwordField("Password", { autocomplete: "new-password", hint: `At least ${b.limits.minPassword} characters.` });
    const pw2 = passwordField("Repeat password", { autocomplete: "new-password" });
    const picker = avatarPicker(null, () => name.input.value);
    name.input.addEventListener("input", () => picker.refresh());
    const err = formError();
    const submit = h("button", { class: "btn btn-primary btn-block", type: "submit", text: first ? "Create my profile" : "Join" });
    const form = h("form", {
      class: "form", novalidate: true,
      onsubmit(e) {
        e.preventDefault();
        busy(submit, err, "Creating…", async () => {
          if (pw.input.value !== pw2.input.value) throw new Error("The two passwords don't match.");
          const res = await api("POST", "/api/register", {
            code: code.input.value, name: name.input.value, password: pw.input.value, avatar: picker.value,
          });
          S.me = res.me;
          S.recovery = { code: res.recoveryCode, note: "Welcome! Your profile is ready." };
          await loadBoot();
          go("/recovery");
        });
      },
    }, code.el, name.el, pw.el, pw2.el, picker.el, err, submit);

    show(
      h("section", { class: "card card-pad form-card" },
        h("h2", { text: first ? "Create the first profile" : "Join with your invitation" }),
        h("p", { class: "muted", text: first ? "Only two people can ever join. You go first." : "You're the second person. After you join, registration closes for good." }),
        b.setupNeeded ? h("p", { class: "banner warn", text: "This site isn't set up yet — the owner must change the access codes in config.js first." }) : null,
        form,
        h("div", { class: "form-links", style: null }, h("a", { href: "#/", text: "← Back" }), b.profiles.length ? h("a", { href: "#/login", text: "I already have a profile" }) : null)),
      { chrome: "plain", title: "Join" }
    );
  }

  function recoveryView() {
    if (!S.recovery) return go("/dashboard");
    const { code, note } = S.recovery;
    const confirm = h("input", { type: "checkbox", id: "saved" });
    const cont = h("button", {
      class: "btn btn-primary btn-block", type: "button", text: "Continue", disabled: true,
      onclick() {
        S.recovery = null;
        go("/dashboard");
      },
    });
    confirm.addEventListener("change", () => (cont.disabled = !confirm.checked));
    const waiting = S.boot.phase === "second";
    show(
      h("section", { class: "card card-pad form-card stack" },
        h("h2", { text: "Save your recovery code" }),
        h("p", { class: "muted", text: note }),
        recoveryBox(code),
        h("p", { class: "banner warn", text: "This code is shown only once. It's the only way to reset your password if you forget it — there is no email. Write it down or save it somewhere safe." }),
        waiting ? h("p", { class: "muted small", text: "Next: give your partner the invitation code so they can join." }) : null,
        h("label", { class: "check", for: "saved" }, confirm, h("span", { text: "I've saved my recovery code." })),
        cont),
      { title: "Recovery code" }
    );
  }

  // ===================================================== 3. LOGIN
  function loginView() {
    const b = S.boot;
    if (S.me) return go("/dashboard");
    if (b.profiles.length === 0) return go("/join");
    let selected = b.profiles.length === 1 && b.phase === "closed" ? b.profiles[0].id : null;
    const formBox = h("div");
    const picks = h("div", { class: "pick-list" });

    const paint = () => {
      picks.replaceChildren(
        ...b.profiles.map((p, i) =>
          h("button", {
            type: "button", class: "pick", "aria-pressed": String(selected === p.id),
            onclick() { selected = p.id; paint(); },
          }, avatar({ ...p, slot: i + 1 }, "md"), h("span", { class: "name", text: p.name }))),
        b.phase !== "closed"
          ? h("a", { class: "pick add", href: "#/join" }, h("span", { class: "placeholder-mark", text: "+" }), h("span", { text: b.phase === "first" ? "Create profile" : "Join as second person" }))
          : null
      );
      formBox.replaceChildren(selected ? buildForm() : h("p", { class: "muted center", style: null, text: "Tap your profile to log in." }));
    };

    function buildForm() {
      const profile = b.profiles.find((p) => p.id === selected);
      const pw = passwordField("Password");
      const err = formError();
      const submit = h("button", { class: "btn btn-primary btn-block", type: "submit", text: "Log in" });
      const user = h("input", { type: "text", class: "offscreen", autocomplete: "username", value: profile.name, tabindex: "-1", "aria-hidden": "true", readonly: true });
      const form = h("form", {
        class: "form reveal",
        onsubmit(e) {
          e.preventDefault();
          busy(submit, err, "Logging in…", async () => {
            const res = await api("POST", "/api/login", { userId: selected, password: pw.input.value });
            S.me = res.me;
            await loadBoot();
            go("/dashboard");
          });
        },
      }, user, h("p", { class: "muted", text: `Logging in as ${profile.name}` }), pw.el, err, submit,
      h("div", { class: "form-links" }, h("a", { href: `#/forgot/${selected}`, text: "Forgot password?" })));
      setTimeout(() => pw.input.focus(), 50);
      return form;
    }

    show(
      h("section", { class: "card card-pad form-card" }, h("h2", { text: "Welcome back" }), h("p", { class: "muted", text: "Who's logging in?" }), picks, formBox,
        h("div", { class: "form-links", style: null }, h("a", { href: "#/", text: "← Back" }))),
      { chrome: "plain", title: "Log in" }
    );
    paint();
  }

  function forgotView(args) {
    const b = S.boot;
    let selected = args[0] ? Number(args[0]) : b.profiles.length === 1 ? b.profiles[0].id : null;
    if (selected && !b.profiles.some((p) => p.id === selected)) selected = null;
    if (b.profiles.length === 0) return go("/join");
    const picks = h("div", { class: "pick-list" });
    const code = textField("Recovery code", { placeholder: "XXXX-XXXX-XXXX-XXXX", autocapitalize: "characters" });
    const pw = passwordField("New password", { autocomplete: "new-password", hint: `At least ${b.limits.minPassword} characters.` });
    const pw2 = passwordField("Repeat new password", { autocomplete: "new-password" });
    const err = formError();
    const submit = h("button", { class: "btn btn-primary btn-block", type: "submit", text: "Reset my password" });
    const form = h("form", {
      class: "form", novalidate: true,
      onsubmit(e) {
        e.preventDefault();
        busy(submit, err, "Resetting…", async () => {
          if (!selected) throw new Error("Please choose your profile first.");
          if (pw.input.value !== pw2.input.value) throw new Error("The two passwords don't match.");
          const res = await api("POST", "/api/recover", { userId: selected, recoveryCode: code.input.value, newPassword: pw.input.value });
          S.me = res.me;
          S.recovery = { code: res.recoveryCode, note: "Your password was reset and you're logged in. Your old recovery code no longer works — please save this new one." };
          await loadBoot();
          go("/recovery");
        });
      },
    }, code.el, pw.el, pw2.el, err, submit);
    const paint = () =>
      picks.replaceChildren(...b.profiles.map((p, i) =>
        h("button", { type: "button", class: "pick", "aria-pressed": String(selected === p.id), onclick() { selected = p.id; paint(); } },
          avatar({ ...p, slot: i + 1 }, "md"), h("span", { class: "name", text: p.name }))));
    show(
      h("section", { class: "card card-pad form-card" },
        h("h2", { text: "Reset your password" }),
        h("p", { class: "muted", text: "Enter the recovery code you saved when you joined, then choose a new password." }),
        picks, form,
        h("div", { class: "form-links" }, h("a", { href: S.me ? "#/settings" : "#/login", text: "← Back" }))),
      { chrome: S.me ? "auth" : "plain", title: "Reset password" }
    );
    paint();
  }

  // ===================================================== 4. DASHBOARD
  function activityText(a, data) {
    const mine = a.actorId === data.me.id;
    const actor = data.profiles.find((p) => p.id === a.actorId);
    const other = data.profiles.find((p) => p.id !== a.actorId);
    const who = mine ? "You" : actor ? actor.name : "Someone";
    const their = mine ? "your" : "their";
    switch (a.kind) {
      case "joined": return `${who} joined Two Perspectives`;
      case "review": return mine ? `You updated your review of ${other ? other.name : "your partner"}` : `${who} updated their review of you`;
      case "name": return `${who} changed ${their} name`;
      case "avatar": return `${who} changed ${their} profile picture`;
      default: return `${who} made an update`;
    }
  }

  function buildDashboard(data) {
    const me = data.profiles.find((p) => p.isMe);
    const other = data.profiles.find((p) => !p.isMe);
    const card = (p) => {
      const actions = p.isMe
        ? other
          ? [h("a", { class: "btn btn-primary btn-small", href: `#/profile/${p.id}`, text: `What ${other.name} wrote` })]
          : []
        : [
            h("a", { class: "btn btn-primary btn-small", href: `#/review/${p.id}`, text: `Review ${p.name}` }),
            h("a", { class: "btn btn-ghost btn-small", href: `#/profile/${p.id}`, text: "View profile" }),
          ];
      return h("article", { class: `card profile-card hover-lift slot-${p.slot}` },
        p.isMe ? h("span", { class: "badge", text: "You" }) : null,
        avatar(p, "lg"), h("h3", { text: p.name }), scoreRing(p.score),
        h("p", { class: "muted small", text: p.score === null ? "Not rated yet" : `${p.pos} positive · ${p.neg} negative` }),
        h("div", { class: "actions" }, actions));
    };
    const cards = data.profiles.map(card);
    if (data.profiles.length < 2) {
      cards.push(h("article", { class: "card profile-card placeholder center" },
        h("div", { class: "placeholder-mark", text: "?" }), h("h3", { text: "Waiting for the second person" }),
        h("p", { class: "small", text: "They can join from the log in page using the invitation code." })));
    }
    const feed = data.activity.length
      ? h("ul", { class: "feed" }, data.activity.map((a) => h("li", {}, h("span", { class: "dot" }), h("span", { text: activityText(a, data) }), h("span", { class: "when", text: timeAgo(a.at) }))))
      : h("p", { class: "muted", text: "Nothing yet." });
    return h("div", {},
      h("div", { class: "page-head" }, h("h2", { text: `Hi, ${me.name}` }), h("p", { class: "muted", text: "Here's how you each see one another." })),
      h("section", { class: "card card-pad explain" }, h("h3", { text: "How it works" }),
        h("p", { text: "Each of you describes the other with adjectives and a personal comment. The adjectives become a score out of 10 (the comment never changes it). You can read everything written about you, but only the person who wrote it can change it." })),
      h("section", { class: "profiles" }, cards),
      slot("hub"),
      h("section", { class: "card card-pad" }, h("h3", { text: "Latest updates" }), feed));
  }

  async function dashboardView(_, token) {
    loadingView();
    let data = await api("GET", "/api/dashboard");
    if (token !== routeToken) return;
    let sig = JSON.stringify(data);
    let painted = Date.now();
    show(buildDashboard(data), { title: "Home" });
    startPolling(async () => {
      try {
        const d = await api("GET", "/api/dashboard");
        if (token !== routeToken) return;
        const s = JSON.stringify(d);
        if (s !== sig || Date.now() - painted > 60000) {
          sig = s;
          painted = Date.now();
          swap(buildDashboard(d));
        }
      } catch (e) {
        if (e.status === 401) handleAuthLost();
      }
    });
  }

  // ===================================================== 8. PROFILE DETAILS
  function buildProfile(p) {
    const reviewer = p.reviewerName || "your partner";
    const intro = p.isMe
      ? h("p", { class: "banner", text: p.reviewerId ? `This is what ${reviewer} wrote about you. You can read everything, but only ${reviewer} can edit it.` : "Your partner hasn't joined yet. Once they do, what they write about you will show up here." })
      : h("p", { class: "banner", text: `This is your review of ${p.name}. Only you can edit it, and ${p.name} can read everything you write.` });
    const actions = p.canEdit
      ? h("a", { class: "btn btn-primary", href: `#/review/${p.id}`, text: p.hasReview ? `Edit my review of ${p.name}` : `Write my review of ${p.name}` })
      : null;
    const list = (items, kind, empty) =>
      items.length ? h("div", { class: "chips" }, items.map((a) => chip(a.word, kind, a.custom))) : h("p", { class: "empty", text: empty });
    return h("div", {},
      h("a", { class: "back", href: "#/dashboard", text: "← Home" }),
      h("section", { class: "card card-pad hero-card" },
        avatar({ ...p, slot: slotOf(p.id) }, "xl"),
        h("div", { class: "who stack" }, h("h2", { text: p.name }), p.isMe ? h("span", { class: "badge", text: "Your profile" }) : null, actions),
        scoreRing(p.score, 130)),
      intro,
      h("div", { class: "grid-2" },
        h("section", { class: "card card-pad" },
          h("h3", { class: "section-title pos" }, "Positive adjectives", h("span", { class: "count", text: String(p.pos) })),
          list(p.positive, "pos", "No positive adjectives selected.")),
        h("section", { class: "card card-pad" },
          h("h3", { class: "section-title neg" }, "Negative adjectives", h("span", { class: "count", text: String(p.neg) })),
          list(p.negative, "neg", "No negative adjectives selected."))),
      h("section", { class: "card card-pad", style: null },
        h("h3", { class: "section-title" }, "Personal comment"),
        p.comment ? h("div", { class: "comment-box", text: p.comment }) : h("p", { class: "empty", text: "No comment written yet." }),
        p.updatedAt ? h("p", { class: "comment-meta", text: `${p.reviewerName ? "Written by " + p.reviewerName + " · " : ""}updated ${timeAgo(p.updatedAt)}` }) : null));
  }

  async function profileView(args, token) {
    loadingView();
    const id = Number(args[0]);
    const data = await api("GET", `/api/profile/${id}`);
    if (token !== routeToken) return;
    let sig = JSON.stringify(data);
    let painted = Date.now();
    show(buildProfile(data), { title: data.name });
    startPolling(async () => {
      try {
        const d = await api("GET", `/api/profile/${id}`);
        if (token !== routeToken) return;
        const s = JSON.stringify(d);
        if (s !== sig || Date.now() - painted > 60000) {
          sig = s;
          painted = Date.now();
          swap(buildProfile(d));
        }
      } catch (e) {
        if (e.status === 401) handleAuthLost();
      }
    });
  }

  // ===================================================== 5, 6, 7. REVIEW EDITOR
  async function reviewView(args, token) {
    loadingView();
    const id = Number(args[0]);
    const data = await api("GET", `/api/profile/${id}`);
    if (token !== routeToken) return;
    if (!data.canEdit) return go(`/profile/${id}`); // nobody edits their own incoming review

    const { presets, limits } = S.boot;
    const presetMap = new Map();
    presets.positive.forEach((w) => presetMap.set(w.toLowerCase(), { word: w, kind: "pos" }));
    presets.negative.forEach((w) => presetMap.set(w.toLowerCase(), { word: w, kind: "neg" }));

    const sel = new Map(); // lower-case word -> { word, kind, custom }
    data.positive.forEach((a) => sel.set(a.word.toLowerCase(), { word: a.word, kind: "pos", custom: a.custom }));
    data.negative.forEach((a) => sel.set(a.word.toLowerCase(), { word: a.word, kind: "neg", custom: a.custom }));
    let comment = data.comment;

    // ---- saving (automatic, so selections always stay saved)
    let dirty = false;
    let saving = false;
    let queued = false;
    let timer = null;
    const status = h("p", { class: "status", role: "status" });
    const setStatus = (text, kind) => {
      status.textContent = text;
      status.className = "status" + (kind ? " " + kind : "");
    };
    const payload = () => ({
      adjectives: [...sel.values()].map((a) => ({ word: a.word, kind: a.kind })),
      comment,
    });
    const counts = () => {
      let pos = 0, neg = 0;
      sel.forEach((a) => (a.kind === "pos" ? pos++ : neg++));
      return { pos, neg };
    };
    const ring = scoreRing(null, 110);
    const countText = h("p", { class: "muted small" });
    const preview = () => {
      const { pos, neg } = counts();
      ring.update(scoreOf(pos, neg));
      countText.textContent = pos + neg === 0 ? "No adjectives selected yet" : `${pos} positive · ${neg} negative`;
    };
    async function save() {
      clearTimeout(timer);
      if (saving) {
        queued = true;
        return;
      }
      saving = true;
      queued = false;
      const body = payload();
      const snapshot = JSON.stringify(body);
      setStatus("Saving…");
      try {
        const res = await api("PUT", `/api/review/${id}`, body);
        if (JSON.stringify(payload()) === snapshot) dirty = false;
        if (token === routeToken) {
          ring.update(res.score);
          setStatus(dirty ? "Saving…" : "All changes saved ✓", dirty ? "" : "ok");
        }
      } catch (e) {
        dirty = true;
        if (e.status === 401) handleAuthLost();
        else setStatus(`Couldn't save: ${e.message} Tap here to retry.`, "err");
      } finally {
        saving = false;
        if (queued) save();
      }
    }
    status.addEventListener("click", () => status.classList.contains("err") && save());
    const touch = () => {
      dirty = true;
      setStatus("Saving…");
      clearTimeout(timer);
      timer = setTimeout(save, 700);
      preview();
    };
    current.leave = () => {
      if (dirty) save();
    };
    current.flush = () => {
      if (!dirty) return;
      try {
        fetch(`/api/review/${id}`, { method: "PUT", keepalive: true, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload()) });
      } catch {}
    };

    // ---- adjective picking
    const presetButtons = new Map();
    const popOnce = (el) => {
      el.classList.remove("pop");
      void el.offsetWidth;
      el.classList.add("pop");
    };
    const syncPreset = (key) => {
      const b = presetButtons.get(key);
      if (!b) return;
      const on = sel.has(key);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
      if (on) popOnce(b);
    };
    const presetChip = (word, kind) => {
      const key = word.toLowerCase();
      const b = h("button", {
        type: "button", class: `chip ${kind}${sel.has(key) ? " on" : ""}`, "aria-pressed": String(sel.has(key)), text: word,
        onclick() {
          if (sel.has(key)) sel.delete(key);
          else sel.set(key, { word, kind, custom: false });
          syncPreset(key);
          touch();
        },
      });
      presetButtons.set(key, b);
      return b;
    };
    const customBoxes = { pos: h("div", { class: "chips custom-row" }), neg: h("div", { class: "chips custom-row" }) };
    const renderCustom = () => {
      for (const kind of ["pos", "neg"]) {
        customBoxes[kind].replaceChildren(
          ...[...sel.entries()].filter(([, a]) => a.kind === kind && a.custom).map(([key, a]) =>
            h("span", { class: `chip ${kind} on custom pop` },
              a.word, h("span", { class: "tag-custom", text: "custom" }),
              h("button", {
                type: "button", class: "x", "aria-label": `Remove ${a.word}`, text: "×",
                onclick() { sel.delete(key); renderCustom(); touch(); },
              })))
        );
      }
    };
    function addCustom(kind, raw) {
      const word = raw.replace(/\s+/g, " ").trim();
      if (!word) return false;
      if ([...word].length > limits.word) {
        toast(`Keep it under ${limits.word} characters.`, "err");
        return false;
      }
      const key = word.toLowerCase();
      const preset = presetMap.get(key);
      if (preset) {
        if (sel.has(key)) toast(`“${preset.word}” is already selected.`);
        else {
          sel.set(key, { word: preset.word, kind: preset.kind, custom: false });
          syncPreset(key);
          touch();
          toast(preset.kind === kind ? `“${preset.word}” selected.` : `“${preset.word}” is in the ${preset.kind === "pos" ? "positive" : "negative"} list, so it was selected there.`);
        }
        return true;
      }
      if (sel.has(key)) {
        toast(`“${sel.get(key).word}” is already added.`);
        return true;
      }
      if (sel.size >= limits.adjectives) {
        toast(`You can pick up to ${limits.adjectives} adjectives.`, "err");
        return false;
      }
      sel.set(key, { word, kind, custom: true });
      renderCustom();
      touch();
      return true;
    }
    const adder = (kind) => {
      const input = h("input", {
        class: "input", type: "text", maxlength: limits.word, autocomplete: "off",
        placeholder: kind === "pos" ? "Add your own positive word…" : "Add your own negative word…",
        "aria-label": kind === "pos" ? "Custom positive adjective" : "Custom negative adjective",
      });
      const add = () => {
        if (addCustom(kind, input.value)) input.value = "";
      };
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          add();
        }
      });
      return h("div", { class: "adder" }, input, h("button", { class: `btn btn-small ${kind}`, type: "button", text: "Add", onclick: add }));
    };

    // ---- comment
    const area = h("textarea", {
      class: "input", maxlength: limits.comment, id: "comment", value: comment,
      placeholder: `Write whatever you want ${data.name} to know — your thoughts, opinions, feelings…`,
    });
    const counter = h("div", { class: "counter" });
    const paintCounter = () => (counter.textContent = `${area.value.length} / ${limits.comment}`);
    area.addEventListener("input", () => {
      comment = area.value;
      paintCounter();
      touch();
    });
    paintCounter();

    const finish = async () => {
      if (dirty || saving) {
        clearTimeout(timer);
        if (saving) queued = true;
        else await save();
        // wait for any in-flight save to settle
        for (let i = 0; i < 40 && (saving || queued); i++) await new Promise((r) => setTimeout(r, 100));
      }
      go(`/profile/${id}`);
    };
    const clearAll = () => {
      if (!sel.size) return;
      sel.clear();
      presetButtons.forEach((_, key) => syncPreset(key));
      renderCustom();
      touch();
    };

    const doneBtn = () => h("button", { class: "btn btn-primary btn-block", type: "button", text: "Done", onclick: finish });
    const main = h("div", { class: "review-main" },
      h("section", { class: "card card-pad" },
        h("h3", { class: "section-title pos" }, "Positive adjectives"),
        h("div", { class: "chips" }, presets.positive.map((w) => presetChip(w, "pos"))),
        customBoxes.pos, adder("pos")),
      h("section", { class: "card card-pad" },
        h("h3", { class: "section-title neg" }, "Negative adjectives"),
        h("div", { class: "chips" }, presets.negative.map((w) => presetChip(w, "neg"))),
        customBoxes.neg, adder("neg")),
      h("section", { class: "card card-pad" },
        h("h3", { class: "section-title" }, "Personal comment"),
        h("p", { class: "muted small", style: null, text: "This is just for you to express yourself — it does not change the score." }),
        h("div", { style: null }, area), counter),
      h("div", { class: "only-mobile stack" }, doneBtn(), h("button", { class: "btn btn-ghost btn-small btn-block", type: "button", text: "Clear all selections", onclick: clearAll })));
    const summary = h("aside", { class: "summary-col" },
      h("div", { class: "card card-pad summary" },
        avatar({ ...data, slot: slotOf(id) }, "lg"),
        h("h3", { text: `${data.name}'s score` }),
        ring,
        h("div", { class: "summary-text" }, countText, h("p", { class: "muted small live-note", text: "Updates live as you pick." }), status),
        doneBtn(),
        h("button", { class: "btn btn-ghost btn-small btn-block", type: "button", text: "Clear all selections", onclick: clearAll })));

    renderCustom();
    preview();
    setStatus(data.hasReview ? "Your review is saved. Changes save automatically." : "Changes save automatically.");

    show(
      h("div", {},
        h("a", { class: "back", href: `#/profile/${id}`, text: `← ${data.name}'s profile` }),
        h("div", { class: "page-head" }, h("h2", { text: `Your review of ${data.name}` }),
          h("p", { class: "muted", text: `Only you can edit this. ${data.name} can read it, but can't change it.` })),
        h("div", { class: "review-layout" }, main, summary)),
      { title: `Review ${data.name}` }
    );
    requestAnimationFrame(() => requestAnimationFrame(preview)); // animate the ring in
  }

  // ===================================================== 11. SETTINGS
  function settingsView() {
    const b = S.boot;
    const me = S.me;

    // -- name + picture
    const name = textField("Name", { maxlength: b.limits.name, value: me.name, autocomplete: "nickname", autocapitalize: "words" });
    const picker = avatarPicker(me.avatar, () => name.input.value);
    name.input.addEventListener("input", () => picker.refresh());
    const profErr = formError();
    const profBtn = h("button", { class: "btn btn-primary", type: "submit", text: "Save profile" });
    const profileForm = h("form", {
      class: "form", novalidate: true,
      onsubmit(e) {
        e.preventDefault();
        busy(profBtn, profErr, "Saving…", async () => {
          const body = {};
          if (name.input.value.trim() !== me.name) body.name = name.input.value;
          if (picker.value !== undefined) body.avatar = picker.value;
          if (!Object.keys(body).length) return toast("Nothing to change.");
          const res = await api("PATCH", "/api/me", body);
          S.me = res.me;
          await loadBoot();
          toast("Profile saved ✓");
          settingsView();
        });
      },
    }, name.el, picker.el, profErr, profBtn);

    // -- password
    const cur = passwordField("Current password");
    const np = passwordField("New password", { autocomplete: "new-password", hint: `At least ${b.limits.minPassword} characters.` });
    const np2 = passwordField("Repeat new password", { autocomplete: "new-password" });
    const pwErr = formError();
    const pwBtn = h("button", { class: "btn btn-primary", type: "submit", text: "Change password" });
    const pwForm = h("form", {
      class: "form", novalidate: true,
      onsubmit(e) {
        e.preventDefault();
        busy(pwBtn, pwErr, "Changing…", async () => {
          if (np.input.value !== np2.input.value) throw new Error("The two new passwords don't match.");
          await api("POST", "/api/me/password", { currentPassword: cur.input.value, newPassword: np.input.value });
          cur.input.value = np.input.value = np2.input.value = "";
          toast("Password changed ✓");
        });
      },
    }, cur.el, np.el, np2.el, pwErr, pwBtn);

    // -- recovery code
    const rp = passwordField("Your password", { hint: "Needed to confirm it's you." });
    const rcErr = formError();
    const rcOut = h("div");
    const rcBtn = h("button", { class: "btn", type: "submit", text: "Create a new recovery code" });
    const rcForm = h("form", {
      class: "form", novalidate: true,
      onsubmit(e) {
        e.preventDefault();
        busy(rcBtn, rcErr, "Creating…", async () => {
          const res = await api("POST", "/api/me/recovery", { password: rp.input.value });
          rp.input.value = "";
          rcOut.replaceChildren(
            recoveryBox(res.recoveryCode),
            h("p", { class: "banner warn", style: null, text: "Save this now — it's shown only once, and your previous recovery code no longer works." }));
        });
      },
    }, rp.el, rcErr, rcBtn, rcOut);

    show(
      h("div", { class: "stack" },
        h("div", { class: "page-head" }, h("h2", { text: "Settings" }), h("p", { class: "muted", text: "Your profile, password and recovery code." })),
        h("section", { class: "card card-pad" }, h("h3", { text: "Name & picture" }), profileForm),
        slot("settings"),
        h("section", { class: "card card-pad" }, h("h3", { text: "Change password" }), pwForm),
        h("section", { class: "card card-pad" }, h("h3", { text: "Recovery code" }),
          h("p", { class: "muted", text: "Your recovery code is the only way back in if you forget your password. Lost it? Make a new one here." }), rcForm),
        h("section", { class: "card card-pad stack" }, h("h3", { text: "Recover password" }),
          h("p", { class: "muted", text: "Forgot your password? Reset it with your recovery code." }),
          h("a", { class: "btn", href: `#/forgot/${me.id}`, text: "Reset with recovery code" })),
        h("section", { class: "card card-pad stack" }, h("h3", { text: "Log out" }),
          h("p", { class: "muted", text: "You'll need your password to get back in on this device." }),
          h("button", { class: "btn btn-danger", type: "button", text: "Log out", onclick: logout }))),
      { title: "Settings" }
    );
  }

  // ---------------------------------------------------------------- start up
  async function start() {
    try {
      await loadBoot();
    } catch (e) {
      errorView(e.message, start);
      return;
    }
    if (!listenersAdded) {
      listenersAdded = true;
      window.addEventListener("hashchange", route);
      const wake = () => {
        if (!document.hidden && current.refresh) current.refresh();
      };
      document.addEventListener("visibilitychange", wake);
      window.addEventListener("focus", wake);
      window.addEventListener("pagehide", () => current.flush && current.flush());
    }
    route();
  }

  // Lets the optional activities (public/activities.js) plug in. Nothing here changes how the site works.
  window.TP = {
    S, api, h, svg, toast, avatar, busy, textField, formError, timeAgo, show, swap, loadingView, errorView,
    go, routes, handleAuthLost, token: () => routeToken, setRefresh: (fn) => { current.refresh = fn; },
  };

  start();
})();
