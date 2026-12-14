# Christmas Giving Challenge

A live fundraising app for a church dinner. Volunteers record pledges for pastors (or groups of pastors), cashiers mark them paid, and a big-screen dashboard animates the team totals. See `README.md` for what each page does.

## Before you commit

- This is a **public** repository (Apache 2.0). Never commit `.env`, anything in `backups/` (real donor names and amounts), database dumps, or photos of people.
- Keep real names, passwords and server addresses out of code, docs and test data.
- Commit and push only when asked.

## The event setup

- The big screen is three 1080p projectors blended with 415px overlaps: **4930×1080**. Keep important things out of the overlaps (x 1505–1920 and 3010–3425).
- It is shown through an OBS Browser source (ProPresenter's own web element locked up the machine). The OBS page cache must be refreshed after a deploy.

## Layout

- `docker-compose.yml` defines two services:
  - `db`: postgres:16, with data kept in the `dbdata` volume.
  - `app`: node:22, built from `app/`. Host port `${APP_PORT:-8737}` maps to container port 3000.
- `app/server.js` holds the whole backend: Express and pg.
  - The schema is created at startup with `CREATE TABLE IF NOT EXISTS`. There is no migration tool.
  - A new column on an existing table needs an `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` added to the startup SQL. Otherwise databases that already exist won't get it.
- `app/public/` holds plain HTML pages with no build step and no framework:
  - Pages: `index` (home), `entry`, `cashier`, `dashboard`, `admin`.
  - `common.css` and `common.js` are shared. `common.js` provides `$`, `esc`, `money`, `api()`, `live()` (SSE), `toast`, `store` (localStorage with a `gc_` prefix), and the cartoon-face and reaction helpers.
- `backup` service: postgres:16-alpine running `backup/backup.sh`, which dumps to `./backups` (mounted into `app` too).
  - It saves `giving-<date>_<time>.sql.gz` every `BACKUP_MINUTES` only when the dump changed (the random `\restrict` key lines are ignored when comparing), and keeps `BACKUP_KEEP`.
  - Admin's "Back up now" writes a token to `backups/.now`; the script writes it to `.done` when finished. `.alive` is touched every 2s so Admin can tell whether the service is running.
  - Admin's Restore writes `backups/.restore`; the script saves the current data, runs the copy with psql in one transaction and writes `.restored`. The app then reruns `initDb()` and sets `restoredAt`, which makes dashboards reload.
  - After editing `backup.sh`, run `docker compose restart backup`.
  - `./backups` must be writable by uid 1000 (both `node` and the backup service's `user`). It is gitignored.
- `.env` holds real secrets and is gitignored. `.env.example` is the template.

## Running and checking changes

- **`public/` is copied into the image**, so any change to front-end or server code needs a rebuild:
  `docker compose up -d --build app`, then wait for `curl -sf localhost:8737/api/health`.
- `node` is not installed on the host. To syntax-check, run:
  `docker run --rm -v $PWD/app:/a -w /a node:22-alpine node --check server.js`
- Browser checks run Playwright in a container against the live app:
  `docker run --rm --network host -v <dir>:/w -w /w mcr.microsoft.com/playwright:v1.49.1-noble node script.js`
  - Take screenshots at several widths: 1920, 1366 and 390 at least. The dashboard also needs 4930×1080.
- For anything that writes data, use a throwaway stack with its own project name, port and backups folder:
  `APP_PORT=8799 ADMIN_PASSWORD=verify-only docker compose -p gcverify -f docker-compose.yml -f <override.yml> up -d --build`,
  where the override mounts a temporary folder at `/backups` for both `app` and `backup`. Remove it with `... down -v`.
  Without the override it would write into the real `./backups`.
- To check the live app without writing, override `/api/totals` with Playwright's `page.route`.
- Test data should be test gifts (`is_test`). Use the dashboard's test buttons or `POST /api/test/donation`. Remove them with **Clear test gifts** or `POST /api/test/clear`.
  - Don't clear test gifts or reset data the user may be using for a live trial without saying so.

## Conventions and gotchas

- **Recipients.**
  - A group is keyed `g:<id>`. A pastor not in a group is keyed `p:<id>`.
  - New and edited pledges for a pastor who is in a group are saved to the group (`creditTo()`). Older `pastor_id` gifts still roll up into the group's total.
- **Money** is stored as `amount_cents`.
- **Donation ids** are created by the client, and inserts are idempotent (`ON CONFLICT DO NOTHING`), so a retry can't double-count.
- **Duplicate pledges.** `POST /api/donations` returns 409 with `duplicate: {collector, targetName, paid, minutesAgo}` when the same donor (`name_norm`) and amount were saved in the last `DUP_MINUTES` (15). The client resends with `allowDuplicate: true` once the volunteer confirms. A retry of an id that already exists skips the check. Test gift helpers pass `allowDuplicate`.
- **Payment method** isn't a column: the Cashier's Money count reads it from the quick tag at the start of `paid_notes` (falling back to a method word anywhere in the note), in `payMethod()` in `cashier.html`.
- **Donors** are matched by `name_norm` (lowercase, whitespace collapsed). Test donors are excluded from lookup.
- **Live updates.** Every write calls `broadcast(what)` → SSE `change` event; pages refetch. Pages also poll as a fallback.
- **Auth** uses HMAC-signed cookies:
  - `admin` (password `ADMIN_PASSWORD`).
  - `cashier` (`CASHIER_USER` / `CASHIER_PASSWORD`, default `monies` / `monies`). An admin session also passes cashier checks.
  - Both logins share the brute-force lockout: 8 failures locks logins for 5 minutes.
  - Cashier-only endpoints are `POST /api/donations/pay` and `GET /api/export.csv`.
  - Entry endpoints and `GET /api/donations` are open on purpose, since volunteers don't log in.
- **Who did what.**
  - Entry stores the collector's name (`collector`, required) and `edited_by`.
  - Cashier stores `paid_by` and `paid_notes`.
  - The names come from per-device prompts kept in localStorage (`gc_staff`, `gc_cashier`) and shown in the floating `.whoami` pill in the bottom-right corner.
- **Shared header** (all pages except the dashboard):
  - Markup: `<header class="bar">` with `.brand` on the left, an optional `.stats` in the center, and `nav.nav` on the right.
  - The nav always lists Home, Entry, Cashier, Dashboard and Admin in that order. The current page gets `class="chip on" aria-current="page"`.
  - The layout CSS lives in `common.css`. Keep the markup identical across pages.
- **Pastor faces** (`.duo` in `common.css`): the two-pastor layout uses 54% faces that overlap only at the edge, so the front photo never covers the face behind. A crescent cut-out was tried and rejected because it looked bitten.
- **Dashboard.**
  - Setting `groupScale` (percent, 70–150, Admin slider, `POST /api/admin/group-scale`) multiplies ornament, name, total and count sizes through `--gs`. `fitGroups()` caps values above 100% so no panel overflows.
  - Each panel is a CSS size container (`container-type: size`), so face, name and total sizes use `cqh`/`cqw` and `--orn` (ornament size) rather than viewport units.
  - The test bar shows whenever test mode is on and cannot be dismissed; turning test mode off in Admin is the only way to hide it.
  - The big-gift threshold (`bigGift`) and the title are settings changed in Admin.
  - `animSeconds` (default 2.5) sets the speed factor `ANIM_K` = animSeconds ÷ 2.5. It scales the CSS durations through `--k` and every gift/comedy JS timer (`later()`, `react()`, the count-up). New gift animations must use `calc(Xs * var(--k, 1))` and `* ANIM_K`.
  - Dashboard text lives in the `phrases` table.
    - `kind` is one of `win`, `shock`, `jealous`, `plead`, `sulk`, `faint` (the big-gift lines), `joke` (jokes & sayings) or `jokeReact` (reactions said after a joke).
    - Lines are drawn from shuffle bags (no repeats until all are used). `shown` counts what dashboards report to the public `POST /api/phrases/shown`; `disabled` lines are skipped (Play now still plays one). A list whose lines are all disabled says nothing, while an empty list uses the built-ins.
    - A joke's `parts` is `[{who: 'teller'|'replier', text}]`. Old one-liners come back from the API as a single teller part. `replier` is `other` (a random other team), `g:<id>` or `p:<id>`.
    - The dashboard plays the parts in order (reading time isn't scaled by `ANIM_K`), then a random number of other teams say a `jokeReact` line.
    - Admin's **▶ Play now** calls `POST /api/admin/phrases/:id/play`. That broadcasts `playJoke` (delivered without coalescing) to dashboards, which subscribe with `/api/events?dashboard=1`, and the joke joins the queue.
  - **Celebration queue** (`queue`, `pump()` in `dashboard.html`):
    - `/api/totals` always returns `recent`: the latest 50 gifts with id, key and amount. Each unseen gift becomes one queue item.
    - Normal gifts for different teams play together. A team's next gift waits for its current one.
    - A big gift (amount ≥ `bigGift`) and a joke each play alone and in order. Gifts that arrive meanwhile wait.
    - Displayed totals, the leader and the grand total change only when a gift is shown. Other total changes (edits, deletions) show immediately.
    - A queued gift that has since been deleted is dropped.
  - Amount-triggered extras each have `<k>On`, `<k>Amount`, `<k>Seconds` (server `SPECIALS`, admin `SPECIALS`, dashboard `ACTS`/`FX`; durations ignore `ANIM_K`). Effects (`snow`, `hats`, `sixSeven`) play with a normal celebration via `effects()`. 6-7 matches any amount whose cents contain the digits of `sixSevenAmount` (default 67: $67, $1.67, $6.70); its flash is clamped to 2.5 per second.
  - The leading team gets gold laser streaks (`.rays i`, `@keyframes zap`) shot out from its ornament's edge. Each streak gets a new random angle on every `animationiteration`. They sit at z-index -1, so `.pic` must have no transform (that would make it a stacking context). Streaks on non-leaders are paused.
  - When testing, donation ids must be 6–64 characters of `[A-Za-z0-9_-]`. Otherwise the server assigns a UUID and deleting by your id silently does nothing.
    - The starter jokes and reactions are seeded once, guarded by `phrasesSeededV2`.
    - `target` is `all`, `g:<id>` or `p:<id>`, and is used for jokes only.
    - The table is seeded once, guarded by the `phrasesSeeded` setting. Admin edits it, and edits broadcast `phrases`.
    - An empty big-gift list falls back to the dashboard's built-in `LINES`.
    - Jokes pop up after `jokeEvery` seconds with no gift (0 turns them off) and only when no other bubble is showing.
  - Donor names on the dashboard are per gift: Entry's checkbox sets `donations.show_name` (default off), and `/api/totals` `recent` / `/api/recap` include `donor` only for those gifts while the `showDonor` setting (Admin's master switch) is on. Test gifts set it. The name shows alone under the +$ pop-up.
  - **Santa heist** (settings `santaOn`, `santaAmount`, default 20; needs 3+ teams; `santaSeconds`, default 22, sets its length instead of `ANIM_K`). A gift of exactly that amount plays alone: `santaHeist()` shows it on a wrong team (`loan`, display only), a third team's pastor delivers it as Santa, and `deliver()` adds it to the real total. `stopSanta()` finishes it early (rebuild, finale). Test with the dashboard's **+ Santa gift** or `POST /api/test/donation {act: 'santa'}`.
  - **Grinch and Rudolph** (`grinchOn`/`Amount`/`Seconds`, default on/13/14; `rudolph…` on/24/16) work the same way (`ACTS`, `PLAY`, `startAct()`) but go straight to the right team. `plane` (11/12) and `strike` (A-10, 110/14) work the same way. **Balloon pop** (`balloon…` on/80/14, `balloonAct()`): a foil balloon lands on the ornament and the pastor in `balloonPastor` (0 = another team's take turns) pops it. Amounts of all the acts must differ.
  - **Snowball fight** (`fightOn`, `fightSeconds` 8): `marks(true)` calls `queueFight()` on a lead change, at most every 30s. It waits in the celebration queue (items with `fight`) and plays alone. Test with the dashboard's **❄ Snowball fight** button.
  - **Footer menu** (`menuOn`): `paintMenu()` lists the enabled special amounts in the Grand Total bar: 3:1 or wider shows the whole list in two even rows (the top one gets the extra when odd) in both outer thirds; other screens 1000px or wider split it in two rows of pairs either side of the total (halves `.a`/`.b`). `/api/totals` returns `specialsGiven`; an amount shows `?` until it has been given and its animation has played.
- **Auction timer.** Settings `auctionEndsAt` / `auctionResumedAt` (ms, null when unset), changed only by `POST /api/admin/auction` (`set`, `end`, `resume`, `clear`).
  - Once time is up, the server refuses new gifts (test gifts too; retries of saved ids still succeed). Edits and deletes need a cashier or admin session. Marking paid is unaffected.
  - Clients count down against server time (`now` / `updated`). A changed `auctionResumedAt` makes the dashboard cheer and throw confetti.
- **Dashboard extras** (settings `milestoneEvery`, `goal`, `sounds`, `showRecap`).
  - Lead and milestone banners come from `marks(true)`, called only when a gift is shown; quiet changes just move the marks. Banners go through `banner()`, one at a time.
  - The finale (`finale()` / `stopFinale()`) plays when `tickClock()` sees the timer close, not on a reload. It runs in real seconds, flushes the queue first, and a resume cancels it.
  - Sounds are synthesized with WebAudio (no files) and only play once the page's audio is unlocked.
  - The recap is an overlay on the dashboard, toggled by `POST /api/admin/recap`, with figures from the public `GET /api/recap`. Resume hides it.
- **Admin layout.** Cards are `.card[data-card]` on a 12-column grid, with 2px rows so short cards pack under each other. Order, width and collapsed state are in localStorage `gc_admin_layout`. A new card needs a `data-card` id and a `DEFAULT_WIDTHS` entry.
- **Sounds** can't be judged without ears. Send the user WAV samples to pick from. The A-10 gun (`gau8()` in `dashboard.html`) was tuned to measurements of a recording and chosen by the user: don't change it unasked.
- **UI style.** Festive pine, gold and red. Touch targets are at least 42px. Every page must work on a phone except the dashboard.
