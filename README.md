# Two Perspectives

> Two People. Two Perspectives. One Shared Story.

A small, private website for exactly **two people**. Each person describes the other with
personality adjectives, writes a personal comment, and the adjectives become a **score out of 10**.
You can read everything written about you — but only the person who wrote it can change it.

## What's inside

| Part | What it does |
| --- | --- |
| `public/` | The website (HTML, CSS, JavaScript — no build step) |
| `src/worker.js` | The server code (login, reviews, scores) running on Cloudflare |
| `config.js` | **The one file you edit:** the two access codes, the adjective lists and the activity master switches |
| `src/activities/`, `public/x-*.js` | The three optional activities (Letters, Likes & Dislikes, Quiz) |
| `wrangler.jsonc` | Tells Cloudflare how to run the site (nothing to edit) |
| `test/` | Automated tests (`npm test`) |

**How the rules work**

- Registration: person 1 uses the **initial access code**, person 2 uses the **invitation code**. After both have joined, registration is closed for good.
- No email. Each person gets a one-time **recovery code** at signup to reset a forgotten password.
- Nobody can review themselves, and nobody can edit a review written *about* them. This is enforced by the server, not just hidden in the page.
- Score = `10 × Positive / (Positive + 1.5 × Negative)`. No adjectives = "Not Rated". The comment never changes the score.
- Changes appear on the other person's device within a few seconds (no refresh needed).

---

## The three activities (optional extras)

Three extra things to do together, on the home page under **Little extras**:

- **Letters I Never Sent** – write sealed letters (pick a colour and a seal emoji). The other person gets a pop-up, and the words stay hidden until they break the seal. You can delete a letter any time, even after it's been read.
- **Likes & Dislikes** – free-text lists of what you like and dislike about each other, with a see-saw, ratio and a message. These **never** change the score out of 10.
- **How Well Do You Know Me?** – make a multiple-choice quiz for the other person; the server scores it. Only the latest result is kept.


### Owner panel, sidebar and themes
- The **owner** is person 1 (the one who joined with the initial access code). Only the owner sees **Owner panel**: the activity switches, site default theme and layout, **Remove the second person**, and **Fresh start for everyone**. The server checks this too, so hiding the link isn't the only protection. Risky actions ask for the owner's password again.
- **Remove the second person** deletes their account and everything connected to them. Registration reopens for the invitation code, so change the invitation code in `config.js` afterwards so the old one can't be reused.
- Everyone can choose a **theme** (Midnight, Rose, Ocean, Forest, Sunset) and a **layout** (Classic or Sidebar) in Settings, set a **mood**, and use the **notification bell**. **Start fresh** in Settings clears everything *you* wrote (account, name, picture and password stay).
- The Classic layout is the default and always available as a fallback.

### Emergency OFF switches
Each activity has its own switch, and turning one off never touches the others or the original site (profiles, reviews and scores work exactly as before, even with all three off).

1. **Quick switch:** Owner panel → **Activities** (owner only; works instantly for both).
2. **Master switch:** in `config.js`, set e.g. `letters: false` inside `ACTIVITIES` and commit. That activity is off for everyone and can't be turned on from Settings until you set it back to `true`.

What you wrote is kept while an activity is off and returns when it's switched back on. If the switches can't be read for any reason, all three stay off (the safe default). The activities use their own database tables (names start with `x_`), created automatically the first time they're used.

---

## Setup on Cloudflare (free, about 10 minutes)

You need: this GitHub repository, and a free Cloudflare account. No credit card, no command line.

### Step 1 — Make the repository private
1. On GitHub, open this repository → **Settings**.
2. Scroll to the bottom, **Danger Zone** → **Change visibility** → **Make private**.

### Step 2 — Choose your two secret codes
1. In the repository, click `config.js` → the **pencil icon** (Edit).
2. Change the two lines:
   ```js
   export const INITIAL_ACCESS_CODE = "your-first-secret";
   export const INVITATION_CODE = "your-second-secret";
   ```
3. Click **Commit changes**.

> Until both codes are changed from the `CHANGE-ME…` placeholders, the site refuses all registrations. This protects you if you deploy before setting them.

### Step 3 — Create a Cloudflare account
Go to <https://dash.cloudflare.com/sign-up>, sign up, and confirm your email.

### Step 4 — Connect this repository
1. In the Cloudflare dashboard, open **Workers & Pages**.
2. Click **Create application** → choose **Import a repository** (sometimes shown as *Connect to Git*).
3. Choose **GitHub**, authorize Cloudflare, and select this repository. For a private repo, make sure the Cloudflare GitHub app is allowed to access it.
4. On the settings screen:
   - **Project name:** `two-perspectives` (or anything you like)
   - **Build command:** leave empty
   - **Deploy command:** `npx wrangler deploy` (usually pre-filled)
5. Click **Save and Deploy**.

Cloudflare builds the site. If it can't find the database, see Troubleshooting ("database isn't connected"). After a minute or two you'll get an address like `https://two-perspectives.YOUR-NAME.workers.dev`.

### Step 5 — Start using it
1. Open your address. Click **Continue**.
2. **Person 1** enters the *initial access code*, a name, and a password. **Save the recovery code** shown (it appears only once).
3. Send the address and the *invitation code* to **person 2**. They choose **Join as second person**, enter the code, and finish. Registration then closes.

From now on, every change you push to GitHub redeploys the site automatically.

---

## Troubleshooting

**"The database isn't connected yet"**
Automatic database creation sometimes needs a manual nudge. Do this once:
1. Cloudflare dashboard → **Storage & Databases** → **D1 SQL Database** → **Create database** → name it `two-perspectives-db`.
2. Open it and copy its **Database ID**.
3. On GitHub, edit `wrangler.jsonc` and change the database line to:
   ```jsonc
   "d1_databases": [
     { "binding": "DB", "database_name": "two-perspectives-db", "database_id": "PASTE-THE-ID-HERE" }
   ]
   ```
4. Commit. Cloudflare redeploys by itself. The tables are created on first use.

**"This site isn't set up yet"** — you haven't changed both codes in `config.js` (Step 2).

**Errors while logging in or registering (e.g. "Exceeded CPU limit")** — on Cloudflare's free plan each request has a very small CPU budget, and password hashing is the heaviest step. Before anyone registers, open `src/worker.js` and change `PBKDF2_ITERATIONS` from `100000` to `50000`. Passwords already created keep working.

**Forgot password** — use **Forgot password?** on the log in page with the recovery code. Make a fresh code any time in **Settings → Recovery code**.

**Lost both the password and the recovery code** — there is no email, so it can't be reset from the site. As the owner you can wipe everything and start over: Cloudflare → **D1** → your database → **Console**, then run:
```sql
DELETE FROM sessions; DELETE FROM adjectives; DELETE FROM reviews; DELETE FROM activity; DELETE FROM users; DELETE FROM throttle;
DELETE FROM x_letters; DELETE FROM x_likes; DELETE FROM x_quiz_results; DELETE FROM x_quiz_questions; DELETE FROM x_quizzes; DELETE FROM x_flags; DELETE FROM x_mood; DELETE FROM x_notes; DELETE FROM x_prefs; DELETE FROM x_site;
```
Both people can then register again (this erases all reviews and activities). If you never used an activity, its `x_` table may not exist yet and that line just shows an error you can ignore.

**Change the access codes or adjective lists later** — edit `config.js` and commit. (Changing codes does not affect people who have already registered.)

---

## Privacy & security notes

- Passwords are stored hashed (PBKDF2). Recovery codes are stored hashed. Nobody, including the owner, can read them.
- Logins use secure, HttpOnly cookies. Wrong passwords, codes and recovery codes are rate-limited.
- Reviews are visible only to the two logged-in people. The log in page shows the two **names and pictures** (so you can pick your profile), so keep the web address to yourselves.
- Profile pictures are shrunk to a small square in the browser and stored in the database.
- Keep the repository **private** — it contains your access codes.

## Run it on your own computer (optional)

```bash
npm install
npx wrangler dev      # opens a local copy with a local database
npm test              # runs the automated tests (needs Node 22.5 or newer)
node test/activities.mjs   # tests for the three activities and their switches
```
