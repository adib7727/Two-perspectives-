"use strict";
// Owner panel — only the owner (the person who joined with the initial access code) sees this.
// The server checks it too, so hiding the link is not the only protection.
(function () {
  const TP = window.TP;
  const X = window.TPX;
  const { S, h, api, toast } = TP;
  const THEMES = { midnight: "Midnight", rose: "Rose", ocean: "Ocean", forest: "Forest", sunset: "Sunset" };

  const pwInput = () => h("input", { class: "input", type: "password", autocomplete: "current-password", placeholder: "Your password", "aria-label": "Your password" });

  async function view(token) {
    const flags = await api("GET", "/api/x/flags");
    if (token !== TP.token()) return;
    if (!flags.owner) {
      return TP.show(h("section", { class: "card card-pad center stack x-note" },
        h("div", { class: "x-note-emoji", "aria-hidden": "true", text: "🛡️" }), h("h2", { text: "Owner only" }),
        h("p", { class: "muted", text: "This panel is for the person who set the site up." }), h("a", { class: "btn btn-primary", href: "#/dashboard", text: "Back home" })), { title: "Owner panel" });
    }
    const other = X.otherProfile();
    const sh = X.shell;
    const site = (sh && sh.site) || { theme: "midnight", layout: "classic" };
    const body = h("div", { class: "stack ow-stack" });

    function paint(state) {
      const f = state.flags;
      const rows = Object.keys(X.META).map((k) => {
        const on = !!f[k];
        const locked = state.master[k] === false || state.failsafe;
        const btn = h("button", {
          type: "button", class: "x-switch" + (on ? " on" : ""), role: "switch", "aria-checked": String(on), "aria-label": `${X.META[k].name}: ${on ? "on" : "off"}`, disabled: locked,
          async onclick() {
            btn.disabled = true;
            try {
              const d = await api("PUT", `/api/x/flags/${k}`, { on: !on });
              X.flags = d.flags;
              X.summary = null;
              toast(`${X.META[k].name} is ${d.flags[k] ? "on" : "off"}.`);
              X.poll();
              paint({ flags: d.flags, master: d.master, failsafe: d.failsafe });
            } catch (e) {
              toast(e.message, "err");
              btn.disabled = false;
            }
          },
        }, h("span", { class: "x-knob" }));
        return h("div", { class: "x-switch-row" }, h("span", { class: "x-switch-emoji", "aria-hidden": "true", text: X.META[k].emoji }),
          h("div", { class: "x-switch-text" }, h("strong", { text: X.META[k].name }),
            h("span", { class: "muted small", text: state.master[k] === false ? "Switched off in config.js" : on ? "On for both of you" : "Off for both of you" })), btn);
      });

      const pickTheme = async (t) => {
        try { await api("PUT", "/api/x/owner/site", { theme: t }); if (sh) sh.site.theme = t; toast("Default theme saved."); X.poll(); paint(state); } catch (e) { toast(e.message, "err"); }
      };
      const pickLayout = async (l) => {
        try { await api("PUT", "/api/x/owner/site", { layout: l }); if (sh) sh.site.layout = l; toast("Default layout saved."); X.poll(); paint(state); } catch (e) { toast(e.message, "err"); }
      };
      const cur = (sh && sh.site) || site;

      // ---- remove the second person
      let removeCard;
      if (other) {
        const nameIn = h("input", { class: "input", autocomplete: "off", placeholder: `Type ${other.name}`, "aria-label": `Type ${other.name}'s name to confirm` });
        const pw = pwInput();
        const err = TP.formError();
        const btn = h("button", { class: "btn btn-danger", type: "button" }, X.icon("userMinus", 17), ` Remove ${other.name}`);
        btn.addEventListener("click", () => TP.busy(btn, err, "Removing…", async () => {
          if (!nameIn.value.trim() || !pw.value) throw new Error(`Type ${other.name}'s name and your password.`);
          if (!window.confirm(`Remove ${other.name} for good? Their account and everything connected to them will be deleted, including what you wrote about them. This can't be undone.`)) return;
          await api("POST", "/api/x/owner/remove-partner", { password: pw.value, confirmName: nameIn.value });
          toast(`${other.name} was removed.`);
          location.hash = "#/dashboard";
          location.reload();
        }));
        removeCard = h("section", { class: "card card-pad stack x-danger" }, h("h3", { text: `Remove ${other.name}` }),
          h("p", { class: "muted", text: `Deletes ${other.name}'s account and everything connected to them: reviews by and about them, letters, likes and dislikes, quizzes, mood. They're logged out at once and registration opens again. Afterwards, change the invitation code in config.js so the old one can't be used.` }),
          nameIn, pw, err, btn);
      } else {
        removeCard = h("section", { class: "card card-pad stack" }, h("h3", { text: "Second person" }),
          h("p", { class: "muted", text: "Nobody has joined as the second person yet. They can join from the log in page with the invitation code from config.js." }));
      }

      // ---- fresh start for everyone
      const fpw = pwInput();
      const ferr = TP.formError();
      const fbtn = h("button", { class: "btn btn-danger", type: "button" }, X.icon("refresh", 17), " Fresh start for everyone");
      fbtn.addEventListener("click", () => TP.busy(fbtn, ferr, "Clearing…", async () => {
        if (!fpw.value) throw new Error("Enter your password to confirm.");
        if (!window.confirm("Wipe ALL reviews, letters, likes, quizzes, moods and notifications for BOTH of you? Both accounts stay. This can't be undone.")) return;
        await api("POST", "/api/x/owner/fresh", { password: fpw.value });
        fpw.value = "";
        toast("Everything is clean again.");
        X.summary = null;
        X.poll();
        TP.go("/dashboard");
      }));

      body.replaceChildren(
        h("section", { class: "card card-pad stack x-switches" }, h("h3", { text: "Activities" }),
          h("p", { class: "muted", text: "Turn each activity on or off for both of you. Turning one off hides only that one. Your profiles, scores and reviews are never touched, and what was written is kept for when it's back on." }),
          state.failsafe ? h("p", { class: "banner warn", text: "The switches can't be reached right now, so the activities are paused." }) : null, rows),
        h("section", { class: "card card-pad stack" }, h("h3", { text: "Site defaults" }),
          h("p", { class: "muted", text: "What people see until they choose their own look in Settings." }),
          h("span", { class: "field-label", text: "Default theme" }),
          h("div", { class: "x-themes", role: "radiogroup" }, Object.entries(THEMES).map(([k, n]) => h("button", { type: "button", role: "radio", class: "x-theme-sw", "data-theme": k, "aria-checked": String(cur.theme === k), onclick: () => pickTheme(k) }, h("span", { class: "x-theme-dot" }), h("span", { text: n })))),
          h("span", { class: "field-label", text: "Default layout" }),
          h("div", { class: "lt-tabs x-seg", role: "radiogroup" },
            h("button", { type: "button", role: "radio", class: cur.layout === "classic" ? "on" : "", "aria-checked": String(cur.layout === "classic"), text: "Classic", onclick: () => pickLayout("classic") }),
            h("button", { type: "button", role: "radio", class: cur.layout === "side" ? "on" : "", "aria-checked": String(cur.layout === "side"), text: "Sidebar", onclick: () => pickLayout("side") }))),
        removeCard,
        h("section", { class: "card card-pad stack x-danger" }, h("h3", { text: "Fresh start for everyone" }),
          h("p", { class: "muted", text: "Clears everything either of you wrote (reviews, letters, likes, quizzes, moods). Both accounts, names, pictures and passwords stay." }), fpw, ferr, fbtn));
    }
    paint(flags);
    TP.show(h("div", {}, h("div", { class: "page-head x-head" }, h("a", { class: "x-back", href: "#/dashboard", text: "← Home" }), h("h2", {}, X.icon("shield", 26), " Owner panel"), h("p", { class: "muted", text: "Only you can see this." })), body), { title: "Owner panel" });
  }

  X.mods.owner = { view };
})();
