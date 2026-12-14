# Christmas Giving Challenge

A live fundraising app with four screens, a Postgres database, and instant updates between devices.

| Page | URL | Who uses it |
|---|---|---|
| Home | `/` | Links to everything |
| Donation entry | `/entry` | Volunteers walking around with an iPad or phone |
| Cashier | `/cashier` | The collections desk: mark gifts paid, with payment notes. Login: `CASHIER_USER` / `CASHIER_PASSWORD` (default `monies` / `monies`); admins get in automatically |
| Live dashboard | `/dashboard` | The big screen: team totals and reaction animations |
| Admin | `/admin` | Password protected: pastors, groups, photos, settings, data |

## Quickstart

You need a computer with [Docker](https://docs.docker.com/get-docker/) and the Compose plugin. Nothing else.

```bash
git clone https://github.com/paintballrefjosh/dinner_auction.git && cd dinner_auction
```

```bash
cp .env.example .env
```

Edit `.env`: set `ADMIN_PASSWORD`, `CASHIER_PASSWORD`, `DB_PASSWORD` and `SESSION_SECRET` (`openssl rand -hex 32` makes one).

```bash
docker compose up -d --build
```

Open http://localhost:8737, or `http://<server-ip>:8737` from phones and other computers on the same network.

Then, in **Admin** (`/admin`):

1. Add the pastors, put them in groups, and upload their photos.
2. Turn on **Test mode** and try some gifts on the **Dashboard**.
3. Before the event: **Clear test gifts** and turn test mode off.

**If backups don't start:** the `backups/` folder must be writable by user 1000, which the app runs as.
If your user has a different id, run `sudo chown -R 1000:1000 backups`.

**Network:** meant for a trusted local network. Pledge entry has no login on purpose and there is no HTTPS,
so don't expose it to the internet as it is.

**Updating:** `git pull`, then `docker compose up -d --build`, then `docker compose restart backup`.
Data lives in the `dbdata` Docker volume and survives this. `docker compose down -v` **deletes it**.

## Big screen

Open `/dashboard` full screen. It adapts to the window, including very wide ones: at 3:1 or wider
(for example 4930×1080, three blended 1080p projectors) the footer repeats the special amounts in the outer thirds.

For a very wide screen, [OBS](https://obsproject.com/) works well: add a **Browser** source pointing at
`/dashboard` with the screen's exact width and height, set the video resolution to match, and send it out with a
fullscreen projector or NDI (DistroAV plugin). After updating the app, use **Refresh cache of current page**.

## How it works

- **Groups and pastors.** Each group shows as one team on the dashboard. A pastor with no group shows on their own.
  A gift for a pastor who is in a group is always credited to the whole group.
- **Photos.** Each pastor can have up to three photos: Normal, Reaction and Jealous. Until photos are uploaded,
  a cartoon is drawn instead (🎲 picks a new look).
- **Big-gift amount.** Set it in Admin. Every gift makes the team's faces react. A gift at or above this amount
  also starts the big celebration on the dashboard.
- **Auction timer.** In Admin → **Auction timer**, start a countdown in minutes or set an end time. The dashboard shows
  the clock. When time is up no more gifts can be entered (cashiers can still mark gifts paid). **End auction now**
  closes early; **Resume** reopens with more minutes, a later time or no time limit, and the dashboard cheers with confetti.
- **Dashboard extras.** A banner when the lead changes; a celebration each time the grand total passes a step you set
  (default $1,000), with an optional goal meter; and when the auction timer runs out, a winner finale (drumroll, crown,
  grand total). **📊 Show night recap** (Admin → Auction timer) puts the final standings, givers, biggest gift and busiest
  five minutes on the screen.
- **Sound.** Gift chimes, big-gift fanfare, ticking in the last 10 seconds and the finale play from the computer showing
  the dashboard, so run its audio to the sound booth. Click the dashboard once (**Click to turn on sound**) after opening
  it, or start Chrome with `--autoplay-policy=no-user-gesture-required`. There's an off switch in Admin.
- **Special gift amounts.** Certain amounts start their own animation: Santa heist, Grinch, Rudolph, a money paper
  airplane, an A-10 strike, a foil balloon that a
  pastor pops (Admin picks who), harder snow, Santa hats and the 6-7 dance. Admin sets each one's on/off switch, amount and
  duration. The dashboard footer can list the amounts, adding each picture once someone has given it.
  A lead change can also start a snowball fight.
- **Admin layout.** Drag ⠿ to move a card, drag its right edge to change its width, and click its title to collapse it.
  The layout is remembered in that browser.
- **Test mode.** Turn it on in Admin to show buttons for simulated gifts, big gifts, each animation and **Clear test gifts** at the top of the dashboard.
  Test gifts are flagged, show a TEST tag at the cashier, are left out of donor lookup, and can be deleted all at once.
  Turn test mode off before the event.
- **Donors.** Entry looks up existing donors as you type. A name with no match creates a new donor
  (matching ignores case and extra spaces).
  Tick **Show the donor’s name on the big screen** if they want their name under the +$ pop-up; it's off unless ticked,
  and Admin can turn names off altogether.
- **Live updates.** Pages get changes instantly over server-sent events, and also poll every so often as a backup.
- **Double entries.** If a pledge with the same donor and amount was saved in the last 15 minutes, Entry asks
  "Already entered?" and shows who entered it. The volunteer picks **Already in · don't add** or **It's a new gift · add it**.
- **Money count.** On the Cashier page, **🧮 Money count** shows what was collected by payment method (cash, check, card,
  online), by cashier, and a list of checks with their numbers, for counting the cash box. It can be printed.
  The method comes from the quick tag at the start of the payment note (💵 Cash, 🧾 Check #, 💳 Card, 🌐 Online);
  paid gifts with no method in the note are listed as "Not noted". Test gifts are left out.
- **Export.** Cashier and Admin can download every gift as CSV, which opens in Excel.

## Backups

The `backup` service saves a copy of the whole database into the `backups/` folder next to this file
every 5 minutes, but only when something has changed. It keeps the newest 200 copies.
Change these with `BACKUP_MINUTES` and `BACKUP_KEEP` in `.env`.

- Admin → **Backups** lists every copy, newest first, 8 to a page, each with **Download** and **Restore**, and **Back up now & download**.
  Restore replaces everything with that copy, after saving the current data as a new copy.
  To restore a copy kept elsewhere, put the file (same name) back into `backups/`.
- The folder sits on the same disk as the database. It protects against mistakes and a damaged database,
  not a lost computer, so copy `backups/` to a USB stick or another computer after the event.

If Admin isn't available, restore a copy by hand (this **replaces everything** in the database with the copy):

```bash
docker compose stop app
```

```bash
gunzip -c backups/giving-2026-12-12_20-15-00.sql.gz | docker compose exec -T db psql -q -U giving -d giving
```

```bash
docker compose start app
```

The "does not exist, skipping" notices during a restore are normal.

## Stack

`app/` is Node 22, Express and pg. The pages are plain HTML and JS in `app/public/`, with no build step.
`db` is Postgres 16. The schema is created automatically on first start.

## License

[Apache License 2.0](LICENSE). Free to use and adapt for your own event.
