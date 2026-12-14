'use strict';
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { Pool } = require('pg');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme';
const CASHIER_USER = process.env.CASHIER_USER || 'monies';
const CASHIER_PASSWORD = process.env.CASHIER_PASSWORD || 'monies';
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://giving:giving@localhost:5432/giving' });

// animSeconds: how long the dashboard's gift celebration runs (2.5s = the original speed); big gifts scale with it
const DEFAULT_SETTINGS = { title: 'Christmas Giving Challenge', bigGift: 500, testMode: true, animSeconds: 2.5, groupScale: 100, santaOn: true, santaAmount: 20, santaSeconds: 22, grinchOn: true, grinchAmount: 13, grinchSeconds: 14, rudolphOn: true, rudolphAmount: 24, rudolphSeconds: 16,
  balloonOn: true, balloonAmount: 80, balloonSeconds: 14, balloonPastor: 0,
  planeOn: true, planeAmount: 11, planeSeconds: 12, strikeOn: true, strikeAmount: 110, strikeSeconds: 14,
  snowOn: true, snowAmount: 25, snowSeconds: 20, hatsOn: true, hatsAmount: 12.25, hatsSeconds: 20, sixSevenOn: true, sixSevenAmount: 67, sixSevenSeconds: 8,
  fightOn: true, fightSeconds: 8,   // snowball fight when the lead changes
  restoredAt: 0,   // when a backup was last restored; dashboards reload when it changes
  menuOn: true,   // list the special amounts in the dashboard footer
  showDonor: true, jokeEvery: 45,
  // dashboard extras: milestone step and goal in dollars (0 = off); showRecap is switched by /api/admin/recap
  milestoneEvery: 1000, goal: 0, sounds: true, showRecap: false,
  // auction timer, ms since epoch: set only through /api/admin/auction (null = no end time / never resumed)
  auctionEndsAt: null, auctionResumedAt: null };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS groups (
  id          serial PRIMARY KEY,
  name        text NOT NULL,
  color       text NOT NULL DEFAULT '#B3122E',
  sort_order  int  NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pastors (
  id          serial PRIMARY KEY,
  name        text NOT NULL,
  group_id    int REFERENCES groups(id) ON DELETE SET NULL,
  color       text NOT NULL DEFAULT '#1F7A4C',
  avatar_seed int  NOT NULL DEFAULT 0,
  photo_ver   int  NOT NULL DEFAULT 0,
  sort_order  int  NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pastor_photos (
  pastor_id   int  NOT NULL REFERENCES pastors(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('photo','reaction','jealous')),
  mime        text NOT NULL,
  data        bytea NOT NULL,
  PRIMARY KEY (pastor_id, kind)
);
CREATE TABLE IF NOT EXISTS donors (
  id          serial PRIMARY KEY,
  name        text NOT NULL,
  name_norm   text NOT NULL UNIQUE,
  is_test     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS donations (
  id           text PRIMARY KEY,
  donor_id     int  NOT NULL REFERENCES donors(id),
  amount_cents int  NOT NULL CHECK (amount_cents > 0),
  notes        text NOT NULL DEFAULT '',
  collector    text NOT NULL DEFAULT '',
  group_id     int  REFERENCES groups(id),
  pastor_id    int  REFERENCES pastors(id),
  paid         boolean NOT NULL DEFAULT false,
  paid_at      timestamptz,
  paid_by      text NOT NULL DEFAULT '',
  paid_notes   text NOT NULL DEFAULT '',
  is_test      boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz,
  edited_by    text NOT NULL DEFAULT '',
  CHECK ((group_id IS NULL) <> (pastor_id IS NULL))
);
CREATE INDEX IF NOT EXISTS donations_donor_idx ON donations(donor_id);
CREATE INDEX IF NOT EXISTS donations_created_idx ON donations(created_at);
-- the donor's choice on Entry: may this gift's name appear on the dashboard?
ALTER TABLE donations ADD COLUMN IF NOT EXISTS show_name boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);
-- dashboard text: big-gift lines (win, shock, jealous, plead, sulk, faint) and idle jokes & sayings (joke)
CREATE TABLE IF NOT EXISTS phrases (
  id          serial PRIMARY KEY,
  kind        text NOT NULL,
  text        text NOT NULL,
  target      text NOT NULL DEFAULT 'all',   -- jokes only: 'all', 'g:<group id>' or 'p:<pastor id>'
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS phrases_kind_idx ON phrases(kind, id);
-- multi-line jokes: parts = [{who: 'teller'|'replier', text}], replier = 'other' (a random other team), 'g:<id>' or 'p:<id>'
ALTER TABLE phrases ADD COLUMN IF NOT EXISTS parts jsonb;
ALTER TABLE phrases ADD COLUMN IF NOT EXISTS replier text NOT NULL DEFAULT 'other';
-- how often the dashboard has shown each line, and Admin's off switch
ALTER TABLE phrases ADD COLUMN IF NOT EXISTS shown int NOT NULL DEFAULT 0;
ALTER TABLE phrases ADD COLUMN IF NOT EXISTS disabled boolean NOT NULL DEFAULT false;
-- joke reactions: the face the team pulls, 'surprised' or 'sideeye'
ALTER TABLE phrases ADD COLUMN IF NOT EXISTS look text NOT NULL DEFAULT 'surprised';
`;

const PHRASE_KINDS = ['win', 'shock', 'jealous', 'plead', 'sulk', 'faint', 'joke', 'jokeReact'];
const STARTER_PHRASES = {
  win:     ['Thank you!!', 'Merry Christmas to US!', 'Ho ho HO!', 'Keep it coming!', 'Best. Christmas. Ever.', 'You’re on the nice list!'],
  shock:   ['WHAT?!', 'No way!', 'Did they just…?!', 'Whoa!', 'Hold on…'],
  jealous: ['Must be nice…', 'Show-offs.', 'We see you…', 'Not jealous. At all.', 'Hmph.'],
  plead:   ['Hey! Over here!', 'We take checks too!', 'Pick us! Pick us!', 'Our turn next?', 'Match that for us?'],
  sulk:    ['Not fair…', '*sniff*', 'We were THIS close.', 'It’s fine. We’re fine.'],
  faint:   ['Somebody catch him!', 'I need to sit down.', 'Is that even legal?!'],
  joke:    ['Why was the Christmas tree bad at knitting? It kept dropping its needles!',
            'What do you call an elf who sings? A wrapper!',
            'What do snowmen eat for breakfast? Frosted Flakes.',
            'It is more blessed to give than to receive. — Acts 20:35',
            'God loves a cheerful giver! 2 Corinthians 9:7',
            'Our offering plate is feeling a little lonely…',
            'Generosity looks good on you!',
            'Seconds on spaghetti? Seconds on giving!',
            'Every gift counts — even yours!'],
};
// first run only: fill the lists so the dashboard has something to say (admins edit them from then on)
async function seedPhrases() {
  const done = await pool.query("SELECT 1 FROM settings WHERE key = 'phrasesSeeded'");
  if (done.rowCount) return;
  for (const [kind, list] of Object.entries(STARTER_PHRASES))
    for (const text of list) await pool.query('INSERT INTO phrases (kind, text) VALUES ($1, $2)', [kind, text]);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('phrasesSeeded', 'true') ON CONFLICT DO NOTHING`);
}
// second batch (added with multi-line jokes): joke reactions and a few back-and-forth jokes
const T = text => ({ who: 'teller', text }), R = text => ({ who: 'replier', text });
const STARTER_JOKES_V2 = [
  [T('Knock knock!'), R('Who’s there?'), T('Mary.'), R('Mary who?'), T('Mary Christmas!')],
  [T('Knock knock!'), R('Who’s there?'), T('Lettuce.'), R('Lettuce who?'), T('Lettuce give generously tonight!')],
  [T('What does Santa do in his garden?'), R('I don’t know, what?'), T('Hoe, hoe, hoe!')],
  [T('What do you call a pastor who loves spaghetti?'), R('What?'), T('A pasta-r!')],
];
const STARTER_REACTIONS = ['Ba-dum-tss! 🥁', '😂😂😂', 'Groan…', 'Good one!', 'I don’t get it.', '*crickets*', 'Don’t quit your day job!', 'Heard that one at youth group.'];
async function seedPhrasesV2() {
  const done = await pool.query("SELECT 1 FROM settings WHERE key = 'phrasesSeededV2'");
  if (done.rowCount) return;
  for (const parts of STARTER_JOKES_V2)
    await pool.query("INSERT INTO phrases (kind, text, parts) VALUES ('joke', $1, $2)", [parts[0].text, JSON.stringify(parts)]);
  for (const text of STARTER_REACTIONS) await pool.query("INSERT INTO phrases (kind, text) VALUES ('jokeReact', $1)", [text]);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('phrasesSeededV2', 'true') ON CONFLICT DO NOTHING`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function initDb() {
  for (let i = 0; ; i++) {
    try { await pool.query(SCHEMA); await seedPhrases(); await seedPhrasesV2(); return; }
    catch (e) {
      if (i >= 30) throw e;
      console.log('Waiting for database…', e.message);
      await sleep(2000);
    }
  }
}

/* ── helpers ── */
const clean = (s, max = 200) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ').slice(0, max);
const cleanNotes = (s, max = 1000) => String(s == null ? '' : s).trim().slice(0, max);
const normKey = s => clean(s).toLowerCase();
function bad(msg, status = 400) { const e = new Error(msg); e.status = status; return e; }
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
function toCents(v) {
  const n = Math.round(Number(String(v == null ? '' : v).replace(/[$,\s]/g, '')) * 100);
  if (!Number.isFinite(n) || n <= 0) throw bad('Enter an amount greater than $0');
  if (n > 100000000) throw bad('That amount looks too large');
  return n;
}
function parseTarget(t) {
  const m = /^([gp]):(\d+)$/.exec(String(t || ''));
  if (!m) throw bad('Choose who the gift is for');
  return m[1] === 'g' ? { group_id: +m[2], pastor_id: null } : { group_id: null, pastor_id: +m[2] };
}
// pledges go to the group when the pastor is in one (an out-of-date page may still send p:<id>)
async function creditTo(db, target) {
  const t = parseTarget(target);
  if (!t.pastor_id) return t;
  const { rows } = await db.query('SELECT group_id FROM pastors WHERE id = $1', [t.pastor_id]);
  return rows[0] && rows[0].group_id ? { group_id: rows[0].group_id, pastor_id: null } : t;
}
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

async function getSettings() {
  const { rows } = await pool.query('SELECT key, value FROM settings');
  const s = { ...DEFAULT_SETTINGS };
  rows.forEach(r => { if (r.key in DEFAULT_SETTINGS) s[r.key] = r.value; });
  return s;
}

const isClosed = s => !!s.auctionEndsAt && Date.now() >= s.auctionEndsAt;
const closedError = () => { const e = bad('Time is up — no more entries can be made', 403); e.extra = { closed: true }; return e; };
// once time is up, only a logged-in cashier or admin can still change or remove a gift
async function requireOpenOrStaff(req) { if (!isCashier(req) && isClosed(await getSettings())) throw closedError(); }

async function upsertDonor(client, name, isTest = false) {
  const { rows } = await client.query(
    `INSERT INTO donors (name, name_norm, is_test) VALUES ($1, $2, $3)
     ON CONFLICT (name_norm) DO UPDATE SET name_norm = EXCLUDED.name_norm RETURNING id`,
    [name, normKey(name), isTest]);
  return rows[0].id;
}

/* ── live updates (server-sent events) ── */
const clients = new Set(), dashboards = new Set();
function broadcast(what, extra) {
  const msg = `event: change\ndata: ${JSON.stringify({ ...extra, what, at: Date.now() })}\n\n`;
  for (const res of clients) res.write(msg);
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 20000).unref();

/* ── roster: groups + pastors → dashboard recipients ── */
async function loadRoster() {
  const [g, p] = await Promise.all([
    pool.query('SELECT id, name, color, sort_order FROM groups ORDER BY sort_order, id'),
    pool.query(`SELECT p.id, p.name, p.group_id, p.color, p.avatar_seed, p.photo_ver, p.sort_order,
                       coalesce(array_agg(ph.kind) FILTER (WHERE ph.kind IS NOT NULL), '{}') AS kinds
                FROM pastors p LEFT JOIN pastor_photos ph ON ph.pastor_id = p.id
                GROUP BY p.id ORDER BY p.sort_order, p.id`)
  ]);
  const pastors = p.rows.map(r => {
    const url = k => r.kinds.includes(k) ? `/api/pastors/${r.id}/photo/${k}?v=${r.photo_ver}` : null;
    return { id: r.id, name: r.name, groupId: r.group_id, color: r.color, avatarSeed: r.avatar_seed,
      photo: url('photo'), reaction: url('reaction'), jealous: url('jealous') };
  });
  const groups = g.rows.map(r => ({ id: r.id, name: r.name, color: r.color }));
  const recipients = [];
  for (const gr of groups) {
    recipients.push({ key: 'g:' + gr.id, type: 'group', id: gr.id, name: gr.name, color: gr.color,
      members: pastors.filter(x => x.groupId === gr.id) });
  }
  for (const ps of pastors.filter(x => !x.groupId)) {
    recipients.push({ key: 'p:' + ps.id, type: 'pastor', id: ps.id, name: ps.name, color: ps.color, members: [ps] });
  }
  return { groups, pastors, recipients };
}

const DONATION_SELECT = `
  SELECT d.*, dn.name AS donor,
         g.name AS group_name, p.name AS pastor_name, p.group_id AS pastor_group_id, pg.name AS pastor_group_name
  FROM donations d
  JOIN donors dn ON dn.id = d.donor_id
  LEFT JOIN groups g ON g.id = d.group_id
  LEFT JOIN pastors p ON p.id = d.pastor_id
  LEFT JOIN groups pg ON pg.id = p.group_id`;
function mapDonation(r) {
  const target = r.group_id ? 'g:' + r.group_id : 'p:' + r.pastor_id;
  const recipientKey = r.group_id ? 'g:' + r.group_id : (r.pastor_group_id ? 'g:' + r.pastor_group_id : 'p:' + r.pastor_id);
  const targetName = r.group_id ? r.group_name : r.pastor_name;
  return {
    id: r.id, donor: r.donor, donorId: r.donor_id, amount: r.amount_cents / 100, notes: r.notes, collector: r.collector,
    target, targetName, targetGroup: r.pastor_id ? r.pastor_group_name : null, recipientKey,
    paid: r.paid, paidAt: r.paid_at ? r.paid_at.getTime() : null, paidBy: r.paid_by, paidNotes: r.paid_notes,
    isTest: r.is_test, showName: r.show_name, ts: r.created_at.getTime(), editedAt: r.updated_at ? r.updated_at.getTime() : null, editedBy: r.edited_by
  };
}

/* ── admin session ── */
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
// role cookies: "<role>=<expiry>.<hmac>" — admin unlocks everything, cashier unlocks the cashier page
function hasSession(req, role) {
  const c = parseCookies(req)[role];
  if (!c) return false;
  const [exp, sig] = c.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const want = Buffer.from(sign(role + '.' + exp)), got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const isAdmin = req => hasSession(req, 'admin');
const isCashier = req => isAdmin(req) || hasSession(req, 'cashier');
const sessionCookie = role => { const exp = Date.now() + 12 * 3600 * 1000; return `${role}=${exp}.${sign(role + '.' + exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${12 * 3600}`; };
const sameSecret = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
const requireAdmin = (req, res, next) => isAdmin(req) ? next() : res.status(401).json({ error: 'Please log in' });
const requireCashier = (req, res, next) => isCashier(req) ? next() : res.status(401).json({ error: 'Please log in as cashier' });
// shared brute-force guard: 8 wrong tries from one address locks logins for 5 minutes
function loginGuard(req, res) {
  const f = failures.get(req.ip || 'x');
  if (f && f.until > Date.now()) { res.status(429).json({ error: 'Too many attempts — try again in a few minutes' }); return false; }
  return true;
}
function loginFailed(req) {
  const ip = req.ip || 'x', f = failures.get(ip);
  const n = (f && f.until <= Date.now() && f.n >= 8 ? 0 : (f ? f.n : 0)) + 1;
  failures.set(ip, { n, until: n >= 8 ? Date.now() + 5 * 60000 : 0 });
}
const failures = new Map();   // ip -> { n, until }

/* ── app ── */
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '12mb' }));
app.use((req, res, next) => { if (req.path.startsWith('/api/') && !req.path.includes('/photo/')) res.set('Cache-Control', 'no-store'); next(); });

app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  clients.add(res);
  if (req.query.dashboard) dashboards.add(res);   // counted so Admin's "Play now" can say whether anyone will see it
  req.on('close', () => { clients.delete(res); dashboards.delete(res); });
});

app.get('/api/health', wrap(async (req, res) => { await pool.query('SELECT 1'); res.json({ ok: true }); }));

app.get('/api/state', wrap(async (req, res) => {
  const [roster, settings] = await Promise.all([loadRoster(), getSettings()]);
  res.json({ settings, recipients: roster.recipients, now: Date.now() });
}));

app.get('/api/totals', wrap(async (req, res) => {
  const [roster, settings, sums] = await Promise.all([loadRoster(), getSettings(), pool.query(`
    SELECT CASE WHEN d.group_id IS NOT NULL THEN 'g:' || d.group_id
                WHEN p.group_id IS NOT NULL THEN 'g:' || p.group_id
                ELSE 'p:' || d.pastor_id END AS key,
           sum(d.amount_cents)::bigint AS cents, count(*)::int AS n
    FROM donations d LEFT JOIN pastors p ON p.id = d.pastor_id GROUP BY 1`)]);
  const byKey = new Map(sums.rows.map(r => [r.key, r]));
  const recipients = roster.recipients.map(r => {
    const s = byKey.get(r.key);
    return { ...r, total: s ? Number(s.cents) / 100 : 0, count: s ? s.n : 0 };
  });
  // The latest gifts one by one, so the dashboard can celebrate each (and queue them). Donor names go to this
  // public endpoint only for gifts
  // whose donor chose to show it on Entry, and only while Admin allows names.
  const { rows } = await pool.query(`
    SELECT d.id, d.amount_cents, d.show_name, dn.name AS donor,
           CASE WHEN d.group_id IS NOT NULL THEN 'g:' || d.group_id
                WHEN p.group_id IS NOT NULL THEN 'g:' || p.group_id
                ELSE 'p:' || d.pastor_id END AS key
    FROM donations d JOIN donors dn ON dn.id = d.donor_id LEFT JOIN pastors p ON p.id = d.pastor_id
    ORDER BY d.created_at DESC, d.id DESC LIMIT 50`);
  const recent = rows.reverse().map(r => ({ id: r.id, key: r.key, amount: Number(r.amount_cents) / 100, ...(settings.showDonor && r.show_name && { donor: r.donor }) }));
  // which special amounts have been given at least once (6-7 counts any amount containing its digits)
  const { rows: given } = await pool.query('SELECT DISTINCT amount_cents::text AS c FROM donations');
  const specialsGiven = SPECIALS.map(s => s[0]).filter(k => {
    const amount = Number(settings[k + 'Amount']);
    return amount > 0 && given.some(g => k === 'sixSeven' ? g.c.includes(String(amount).replace('.', '')) : g.c === String(Math.round(amount * 100)));
  });
  res.json({ settings, recipients, specialsGiven, grand: recipients.reduce((a, r) => a + r.total, 0),
    count: recipients.reduce((a, r) => a + r.count, 0), updated: Date.now(), recent });
}));

// the dashboard reports the lines it has just shown (public, like the rest of the dashboard); an id listed twice counts twice
app.post('/api/phrases/shown', wrap(async (req, res) => {
  const ids = (Array.isArray((req.body || {}).ids) ? req.body.ids : []).slice(0, 50).map(Number).filter(n => Number.isInteger(n) && n > 0 && n < 2147483647);
  await pool.query(`UPDATE phrases p SET shown = p.shown + x.n
    FROM (SELECT id, count(*)::int AS n FROM unnest($1::int[]) AS u(id) GROUP BY id) x WHERE p.id = x.id`, [ids]);
  res.json({ ok: true });
}));

// the night in numbers, for the recap screen (standings come from /api/totals)
app.get('/api/recap', wrap(async (req, res) => {
  const [settings, givers, biggest, busiest] = await Promise.all([getSettings(),
    pool.query('SELECT count(DISTINCT donor_id)::int AS n FROM donations'),
    pool.query(DONATION_SELECT + ' ORDER BY d.amount_cents DESC, d.created_at LIMIT 1'),
    pool.query(`SELECT a.created_at AS start, count(*)::int AS n, sum(b.amount_cents)::bigint AS cents
      FROM donations a JOIN donations b ON b.created_at >= a.created_at AND b.created_at < a.created_at + interval '5 minutes'
      GROUP BY a.id, a.created_at ORDER BY n DESC, cents DESC, a.created_at LIMIT 1`)]);
  const big = biggest.rows[0] && mapDonation(biggest.rows[0]), busy = busiest.rows[0];
  res.json({ givers: givers.rows[0].n,
    biggest: big ? { amount: big.amount, targetName: big.targetName, ...(settings.showDonor && big.showName && { donor: big.donor.replace(/ \(test\)$/i, '') }) } : null,
    busiest: busy ? { start: busy.start.getTime(), count: busy.n, total: Number(busy.cents) / 100 } : null });
}));

// dashboard text (public: the dashboard reads it); edited from Admin
app.get('/api/phrases', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT id, kind, text, target, parts, replier, shown, disabled, look FROM phrases ORDER BY kind, id');
  res.json(rows.map(phraseOut));
}));

app.get('/api/pastors/:id/photo/:kind', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT mime, data FROM pastor_photos WHERE pastor_id = $1 AND kind = $2',
    [Number(req.params.id) || 0, req.params.kind]);
  if (!rows.length) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=31536000, immutable').type(rows[0].mime).send(rows[0].data);
}));

app.get('/api/donors', wrap(async (req, res) => {
  const q = normKey(req.query.q).replace(/[\\%_]/g, m => '\\' + m);
  if (!q) return res.json([]);
  const { rows } = await pool.query(`
    SELECT dn.id, dn.name, count(d.id)::int AS count, coalesce(sum(d.amount_cents), 0)::bigint AS cents
    FROM donors dn LEFT JOIN donations d ON d.donor_id = dn.id
    WHERE NOT dn.is_test AND dn.name_norm LIKE $1
    GROUP BY dn.id
    ORDER BY (dn.name_norm LIKE $2) DESC, dn.name
    LIMIT 8`, ['%' + q + '%', q + '%']);
  res.json(rows.map(r => ({ id: r.id, name: r.name, count: r.count, total: Number(r.cents) / 100 })));
}));

app.get('/api/donations', wrap(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 5000, 1), 5000);
  const { rows } = await pool.query(DONATION_SELECT + ' ORDER BY d.created_at DESC LIMIT $1', [limit]);
  res.json(rows.map(mapDonation));
}));

// A pledge with the same donor and amount saved in the last DUP_MINUTES is probably the same pledge entered twice
// (two volunteers, or a double tap after a slow save). The Entry page asks before saving it again.
const DUP_MINUTES = 15;
async function findDuplicate(client, { id, donorName, cents, isTest }) {
  const { rows } = await client.query(
    `SELECT d.collector, COALESCE(g.name, p.name) AS target_name, d.paid,
            EXTRACT(EPOCH FROM now() - d.created_at)::int AS secs
       FROM donations d JOIN donors dn ON dn.id = d.donor_id
       LEFT JOIN groups g ON g.id = d.group_id LEFT JOIN pastors p ON p.id = d.pastor_id
      WHERE dn.name_norm = $1 AND d.amount_cents = $2 AND d.id <> $3 AND d.is_test = $4
        AND d.created_at > now() - make_interval(mins => $5)
      ORDER BY d.created_at DESC LIMIT 1`,
    [normKey(donorName), cents, id, isTest, DUP_MINUTES]);
  return rows[0] || null;
}

async function insertDonation({ id, donor, amount, notes, collector, target, showName, isTest = false, allowDuplicate = false }) {
  const donorName = clean(donor, 120);
  if (!donorName) throw bad('Donor name is required');
  const cents = toCents(amount);
  const t = await creditTo(pool, target);
  const who = clean(collector, 80);
  if (!who) throw bad('Enter your name first');
  const gid = /^[A-Za-z0-9_-]{6,64}$/.test(String(id || '')) ? String(id) : crypto.randomUUID();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // a retry of a pledge that already saved is fine as it is (the insert below does nothing)
    const again = await client.query('SELECT 1 FROM donations WHERE id = $1', [gid]);
    if (!again.rows.length && isClosed(await getSettings())) throw closedError();
    if (!again.rows.length && !allowDuplicate) {
      const dup = await findDuplicate(client, { id: gid, donorName, cents, isTest });
      if (dup) {
        const e = bad('This looks like a pledge that was already entered', 409);
        e.extra = { duplicate: { collector: dup.collector, targetName: dup.target_name, paid: dup.paid, minutesAgo: Math.floor(dup.secs / 60) } };
        throw e;
      }
    }
    const donorId = await upsertDonor(client, donorName, isTest);
    const r = await client.query(
      `INSERT INTO donations (id, donor_id, amount_cents, notes, collector, group_id, pastor_id, is_test, show_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [gid, donorId, cents, cleanNotes(notes), who, t.group_id, t.pastor_id, isTest, showName === true]);
    await client.query('COMMIT');
    return { id: gid, duplicate: !r.rows.length };
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
  finally { client.release(); }
}

app.post('/api/donations', wrap(async (req, res) => {
  const b = req.body || {};
  const out = await insertDonation({ ...b, allowDuplicate: b.allowDuplicate === true });
  broadcast('donations');
  res.json({ ok: true, ...out });
}));

app.patch('/api/donations/:id', wrap(async (req, res) => {
  await requireOpenOrStaff(req);
  const b = req.body || {};
  const donorName = clean(b.donor, 120);
  if (!donorName) throw bad('Donor name is required');
  const cents = toCents(b.amount);
  const t = await creditTo(pool, b.target);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const donorId = await upsertDonor(client, donorName);
    const r = await client.query(
      `UPDATE donations SET donor_id=$2, amount_cents=$3, notes=$4, group_id=$5, pastor_id=$6, updated_at=now(), edited_by=$7, show_name=COALESCE($8, show_name)
       WHERE id=$1 RETURNING id`,
      [req.params.id, donorId, cents, cleanNotes(b.notes), t.group_id, t.pastor_id, clean(b.editedBy, 80),
       b.showName === undefined ? null : b.showName === true]);
    if (!r.rows.length) throw bad('That gift no longer exists', 404);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
  finally { client.release(); }
  broadcast('donations');
  res.json({ ok: true });
}));

app.delete('/api/donations/:id', wrap(async (req, res) => {
  await requireOpenOrStaff(req);
  await pool.query('DELETE FROM donations WHERE id = $1', [req.params.id]);
  broadcast('donations');
  res.json({ ok: true });
}));

app.post('/api/donations/pay', requireCashier, wrap(async (req, res) => {
  const b = req.body || {};
  const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 500) : [];
  if (!ids.length) throw bad('No gifts selected');
  const paid = !!b.paid;
  const by = clean(b.by, 80);
  if (paid && !by) throw bad('Enter the cashier name');
  const { rows } = await pool.query(
    `UPDATE donations SET paid=$2,
       paid_at   = CASE WHEN $2 THEN now() ELSE NULL END,
       paid_by   = CASE WHEN $2 THEN $3 ELSE '' END,
       paid_notes= CASE WHEN $2 THEN $4 ELSE '' END
     WHERE id = ANY($1) AND paid <> $2 RETURNING id`,
    [ids, paid, by, cleanNotes(b.notes, 500)]);
  const existing = await pool.query('SELECT id FROM donations WHERE id = ANY($1)', [ids]);
  const have = new Set(existing.rows.map(r => r.id));
  broadcast('donations');
  res.json({ ok: true, updated: rows.length, missing: ids.filter(id => !have.has(id)) });
}));

app.get('/api/export.csv', requireCashier, wrap(async (req, res) => {
  const { rows } = await pool.query(DONATION_SELECT + ' ORDER BY lower(dn.name), d.created_at');
  const q = v => { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const fmt = d => d ? d.toLocaleString('en-US') : '';
  const lines = [['Donor', 'Credited To', 'Group', 'Amount', 'Paid', 'Paid At', 'Paid By', 'Payment Notes', 'Entered At', 'Entered By', 'Notes', 'Test'].join(',')];
  rows.forEach(r => {
    const d = mapDonation(r);
    lines.push([d.donor, d.targetName, r.group_id ? r.group_name : (r.pastor_group_name || ''), d.amount.toFixed(2),
      d.paid ? 'Yes' : 'No', fmt(r.paid_at), d.paidBy, d.paidNotes, fmt(r.created_at), d.collector, d.notes, d.isTest ? 'Yes' : ''].map(q).join(','));
  });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
  res.set('Content-Disposition', `attachment; filename="donations-${stamp}.csv"`).type('text/csv').send('﻿' + lines.join('\r\n'));
}));

/* ── test / demo helpers (only while test mode is on, or for admins) ── */
const TEST_DONORS = ['Nguyen', 'Patel', 'Thompson', 'Rivera', 'Carter Family', 'Wilson', 'Martinez', 'Hall', 'Young', 'King', 'Wright', 'Scott'];
// amount-triggered animations and effects: [settings prefix, name, shortest seconds, plays alone as its own act]
const SPECIALS = [['santa', 'Santa heist', 6, true], ['grinch', 'Grinch', 6, true], ['rudolph', 'Rudolph', 6, true], ['plane', 'Money plane', 6, true],
  ['strike', 'A-10 strike', 6, true], ['balloon', 'Balloon pop', 6, true], ['snow', 'Snow harder', 2, false], ['hats', 'Santa hats', 2, false], ['sixSeven', '6-7 dance', 2, false]];
const TEST_AMOUNTS = [25, 50, 50, 100, 100, 100, 150, 200, 250, 300];
async function requireTestMode(req) {
  if (isAdmin(req)) return;
  const s = await getSettings();
  if (!s.testMode) throw bad('Test mode is turned off in Admin', 403);
}
app.post('/api/test/donation', wrap(async (req, res) => {
  await requireTestMode(req);
  const { recipients } = await loadRoster();
  if (!recipients.length) throw bad('Add pastors in Admin first');
  const settings = await getSettings();
  const r = recipients[Math.floor(Math.random() * recipients.length)];
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const big = !!(req.body && req.body.big);
  const act = SPECIALS.map(s => s[0]).find(k => req.body && req.body.act === k);
  const special = act && settings[act + 'On'] ? Number(settings[act + 'Amount']) : 0;
  const amount = special > 0 ? special : big ? Math.max(1000, Math.ceil(Number(settings.bigGift) || 500)) : pick(TEST_AMOUNTS);
  const out = await insertDonation({ donor: (big ? 'Big Gift Demo' : pick(TEST_DONORS)) + ' (test)', amount,
    collector: 'Test', target: r.key, notes: 'Test gift', showName: true, isTest: true, allowDuplicate: true });
  broadcast('donations');
  res.json({ ok: true, ...out });
}));
app.post('/api/test/clear', wrap(async (req, res) => {
  await requireTestMode(req);
  const r = await pool.query('DELETE FROM donations WHERE is_test');
  await pool.query('DELETE FROM donors dn WHERE is_test AND NOT EXISTS (SELECT 1 FROM donations d WHERE d.donor_id = dn.id)');
  broadcast('donations');
  res.json({ ok: true, deleted: r.rowCount });
}));

/* ── admin ── */
app.post('/api/admin/login', (req, res) => {
  if (!loginGuard(req, res)) return;
  if (!sameSecret((req.body || {}).password || '', ADMIN_PASSWORD)) { loginFailed(req); return res.status(401).json({ error: 'Wrong password' }); }
  failures.delete(req.ip || 'x');
  res.set('Set-Cookie', sessionCookie('admin')).json({ ok: true });
});

/* ── cashier ── */
app.post('/api/cashier/login', (req, res) => {
  if (!loginGuard(req, res)) return;
  const b = req.body || {};
  const userOk = sameSecret(String(b.username || '').trim().toLowerCase(), CASHIER_USER.toLowerCase());
  const passOk = sameSecret(b.password || '', CASHIER_PASSWORD);
  if (!(userOk && passOk)) { loginFailed(req); return res.status(401).json({ error: 'Wrong username or password' }); }
  failures.delete(req.ip || 'x');
  res.set('Set-Cookie', sessionCookie('cashier')).json({ ok: true });
});
app.post('/api/cashier/logout', (req, res) => {
  res.set('Set-Cookie', 'cashier=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0').json({ ok: true });
});
app.get('/api/cashier/me', (req, res) => res.json({ cashier: isCashier(req), admin: isAdmin(req) }));
/* ── backups: the `backup` service writes giving-<date>_<time>.sql.gz into BACKUP_DIR; the app only lists and serves them ── */
const BACKUP_DIR = process.env.BACKUP_DIR || '/backups';
const BACKUP_NAME = /^giving-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.sql\.gz$/;
async function listBackups() {
  let names = [];
  try { names = (await fs.promises.readdir(BACKUP_DIR)).filter(n => BACKUP_NAME.test(n)); } catch (e) { return null; }
  const files = await Promise.all(names.map(async n => {
    const st = await fs.promises.stat(path.join(BACKUP_DIR, n)).catch(() => null);
    return st && { name: n, size: st.size, at: st.mtimeMs };
  }));
  return files.filter(Boolean).sort((a, b) => b.at - a.at);
}
async function backupServiceAlive() {
  const st = await fs.promises.stat(path.join(BACKUP_DIR, '.alive')).catch(() => null);
  return !!st && Date.now() - st.mtimeMs < 30000;
}
app.get('/api/admin/backups', requireAdmin, wrap(async (req, res) => {
  const files = await listBackups();
  res.json({ folder: files !== null, running: await backupServiceAlive(), everyMinutes: Number(process.env.BACKUP_MINUTES) || 5,
    count: files ? files.length : 0, totalBytes: files ? files.reduce((a, f) => a + f.size, 0) : 0, files: files || [] });
}));
// Ask the backup service for a copy now and wait for it (it checks every 2 seconds)
app.post('/api/admin/backups/now', requireAdmin, wrap(async (req, res) => {
  if (!(await backupServiceAlive())) throw bad('The backup service isn’t running — see README → Backups', 503);
  const token = crypto.randomUUID();
  await fs.promises.writeFile(path.join(BACKUP_DIR, '.now'), token);
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 500));
    const done = await fs.promises.readFile(path.join(BACKUP_DIR, '.done'), 'utf8').catch(() => '');
    if (done.trim() === token) { const files = await listBackups(); return res.json({ ok: true, latest: files && files[0] || null }); }
  }
  throw bad('The backup is taking too long — check the backup service', 504);
}));
// Put the database back to one of the copies. The backup service does the work (it saves the current data first).
let restoring = false;
app.post('/api/admin/backups/:name/restore', requireAdmin, wrap(async (req, res) => {
  const name = req.params.name;
  if (!BACKUP_NAME.test(name) || !(await fs.promises.stat(path.join(BACKUP_DIR, name)).catch(() => null))) throw bad('No such backup', 404);
  if (!(await backupServiceAlive())) throw bad('The backup service isn’t running — see README → Backups', 503);
  if (restoring) throw bad('A restore is already running', 409);
  restoring = true;
  try {
    const token = crypto.randomUUID();
    await fs.promises.writeFile(path.join(BACKUP_DIR, '.restore'), `${token} ${name}\n`);
    for (let i = 0; i < 180; i++) {
      await new Promise(r => setTimeout(r, 500));
      const [done, result] = (await fs.promises.readFile(path.join(BACKUP_DIR, '.restored'), 'utf8').catch(() => '')).trim().split(' ');
      if (done !== token) continue;
      if (result !== 'ok') throw bad('The restore failed, so nothing was changed — check the backup service’s log', 502);
      await initDb();   // an older copy may lack newer columns
      // open dashboards reload on this, so restored gifts aren't celebrated again
      await pool.query(`INSERT INTO settings (key, value) VALUES ('restoredAt', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(Date.now())]);
      for (const what of ['settings', 'donations', 'phrases']) broadcast(what);
      return res.json({ ok: true });
    }
    throw bad('The restore is taking too long — check the backup service', 504);
  } finally { restoring = false; }
}));
app.get('/api/admin/backups/:name', requireAdmin, (req, res) => {
  if (!BACKUP_NAME.test(req.params.name)) return res.status(404).json({ error: 'No such backup' });
  res.download(path.join(BACKUP_DIR, req.params.name), req.params.name, err => {
    if (err && !res.headersSent) res.status(404).json({ error: 'No such backup' });
  });
});

app.post('/api/admin/logout', (req, res) => {
  res.set('Set-Cookie', 'admin=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0').json({ ok: true });
});
app.get('/api/admin/me', (req, res) => res.json({ admin: isAdmin(req), defaultPassword: ADMIN_PASSWORD === 'changeme' }));

const admin = express.Router();
admin.use(requireAdmin);

admin.get('/data', wrap(async (req, res) => {
  const [roster, settings, stats] = await Promise.all([loadRoster(), getSettings(), pool.query(`
    SELECT count(*)::int AS n, coalesce(sum(amount_cents),0)::bigint AS cents,
           count(*) FILTER (WHERE is_test)::int AS tests,
           count(*) FILTER (WHERE paid)::int AS paid,
           (SELECT count(*)::int FROM donors WHERE NOT is_test) AS donors
    FROM donations`)]);
  const counts = await pool.query(`SELECT 'g:' || group_id AS k, count(*)::int AS n FROM donations WHERE group_id IS NOT NULL GROUP BY 1
                                   UNION ALL SELECT 'p:' || pastor_id, count(*)::int FROM donations WHERE pastor_id IS NOT NULL GROUP BY 1`);
  const s = stats.rows[0];
  res.json({ groups: roster.groups, pastors: roster.pastors, settings, now: Date.now(),
    giftCounts: Object.fromEntries(counts.rows.map(r => [r.k, r.n])),
    stats: { gifts: s.n, total: Number(s.cents) / 100, tests: s.tests, paid: s.paid, donors: s.donors } });
}));

admin.post('/groups', wrap(async (req, res) => {
  const name = clean(req.body.name, 80);
  if (!name) throw bad('Group name is required');
  const color = COLOR_RE.test(req.body.color) ? req.body.color : '#B3122E';
  const { rows } = await pool.query(
    'INSERT INTO groups (name, color, sort_order) VALUES ($1, $2, (SELECT coalesce(max(sort_order),0)+1 FROM groups)) RETURNING id', [name, color]);
  broadcast('roster');
  res.json({ ok: true, id: rows[0].id });
}));
admin.patch('/groups/:id', wrap(async (req, res) => {
  const name = clean(req.body.name, 80);
  if (!name) throw bad('Group name is required');
  if (!COLOR_RE.test(req.body.color)) throw bad('Pick a colour');
  await pool.query('UPDATE groups SET name=$2, color=$3 WHERE id=$1', [req.params.id, name, req.body.color]);
  broadcast('roster');
  res.json({ ok: true });
}));
admin.delete('/groups/:id', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM donations WHERE group_id=$1', [req.params.id]);
  if (rows[0].n) throw bad(`This group has ${rows[0].n} gift(s) credited to it. Move or delete those gifts first.`, 409);
  await pool.query('DELETE FROM groups WHERE id=$1', [req.params.id]);
  broadcast('roster');
  res.json({ ok: true });
}));

admin.post('/pastors', wrap(async (req, res) => {
  const name = clean(req.body.name, 80);
  if (!name) throw bad('Pastor name is required');
  const color = COLOR_RE.test(req.body.color) ? req.body.color : '#1F7A4C';
  const groupId = Number(req.body.groupId) || null;
  const { rows } = await pool.query(
    `INSERT INTO pastors (name, group_id, color, avatar_seed, sort_order)
     VALUES ($1, $2, $3, $4, (SELECT coalesce(max(sort_order),0)+1 FROM pastors)) RETURNING id`,
    [name, groupId, color, Math.floor(Math.random() * 100000)]);
  broadcast('roster');
  res.json({ ok: true, id: rows[0].id });
}));
admin.patch('/pastors/:id', wrap(async (req, res) => {
  const b = req.body || {};
  const name = clean(b.name, 80);
  if (!name) throw bad('Pastor name is required');
  if (!COLOR_RE.test(b.color)) throw bad('Pick a colour');
  const r = await pool.query('UPDATE pastors SET name=$2, group_id=$3, color=$4, avatar_seed=coalesce($5, avatar_seed) WHERE id=$1 RETURNING id',
    [req.params.id, name, Number(b.groupId) || null, b.color, Number.isInteger(b.avatarSeed) ? b.avatarSeed : null]);
  if (!r.rows.length) throw bad('Pastor not found', 404);
  broadcast('roster');
  res.json({ ok: true });
}));
admin.delete('/pastors/:id', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM donations WHERE pastor_id=$1', [req.params.id]);
  if (rows[0].n) throw bad(`This pastor has ${rows[0].n} gift(s) credited to them. Move or delete those gifts first.`, 409);
  await pool.query('DELETE FROM pastors WHERE id=$1', [req.params.id]);
  broadcast('roster');
  res.json({ ok: true });
}));
admin.put('/pastors/:id/photo/:kind', wrap(async (req, res) => {
  const kind = req.params.kind;
  if (!['photo', 'reaction', 'jealous'].includes(kind)) throw bad('Unknown photo type');
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String((req.body || {}).data || ''));
  if (!m) throw bad('Upload a JPEG, PNG, WebP or GIF image');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 8 * 1024 * 1024) throw bad('That image is too large (8 MB max)');
  await pool.query(`INSERT INTO pastor_photos (pastor_id, kind, mime, data) VALUES ($1,$2,$3,$4)
                    ON CONFLICT (pastor_id, kind) DO UPDATE SET mime=EXCLUDED.mime, data=EXCLUDED.data`, [req.params.id, kind, m[1], buf]);
  await pool.query('UPDATE pastors SET photo_ver = photo_ver + 1 WHERE id=$1', [req.params.id]);
  broadcast('roster');
  res.json({ ok: true });
}));
admin.delete('/pastors/:id/photo/:kind', wrap(async (req, res) => {
  await pool.query('DELETE FROM pastor_photos WHERE pastor_id=$1 AND kind=$2', [req.params.id, req.params.kind]);
  await pool.query('UPDATE pastors SET photo_ver = photo_ver + 1 WHERE id=$1', [req.params.id]);
  broadcast('roster');
  res.json({ ok: true });
}));

admin.post('/reorder', wrap(async (req, res) => {
  const table = { groups: 'groups', pastors: 'pastors' }[req.body.type];
  if (!table) throw bad('Unknown list');
  const ids = (req.body.ids || []).map(Number).filter(Boolean);
  await pool.query(`UPDATE ${table} t SET sort_order = x.ord FROM unnest($1::int[]) WITH ORDINALITY AS x(id, ord) WHERE t.id = x.id`, [ids]);
  broadcast('roster');
  res.json({ ok: true });
}));

// dashboard group size in percent; its own route so the slider can apply without saving the rest of the form
admin.post('/group-scale', wrap(async (req, res) => {
  const n = Math.round(Number((req.body || {}).groupScale));
  if (!Number.isFinite(n) || n < 70 || n > 150) throw bad('Group size must be between 70% and 150%');
  await pool.query(`INSERT INTO settings (key, value) VALUES ('groupScale', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(n)]);
  broadcast('settings');
  res.json({ ok: true, groupScale: n });
}));

admin.put('/settings', wrap(async (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 80) || DEFAULT_SETTINGS.title;
  const bigGift = Math.round(Number(b.bigGift) * 100) / 100;
  if (!Number.isFinite(bigGift) || bigGift < 1) throw bad('Big-gift amount must be at least $1');
  const animSeconds = b.animSeconds === undefined ? undefined : Math.round(Number(b.animSeconds) * 10) / 10;
  if (animSeconds !== undefined && (!Number.isFinite(animSeconds) || animSeconds < 0.5 || animSeconds > 20)) throw bad('Animation duration must be between 0.5 and 20 seconds');
  const jokeEvery = b.jokeEvery === undefined ? undefined : Math.round(Number(b.jokeEvery));
  if (jokeEvery !== undefined && (!Number.isFinite(jokeEvery) || (jokeEvery !== 0 && (jokeEvery < 10 || jokeEvery > 3600)))) throw bad('Joke timing must be 0 (off) or between 10 and 3600 seconds');
  const vals = { title, bigGift, testMode: !!b.testMode, ...(jokeEvery !== undefined && { jokeEvery }), ...(animSeconds !== undefined && { animSeconds }), ...(b.showDonor !== undefined && { showDonor: !!b.showDonor }) };
  // special gift animations: on/off, the amount that triggers it and a length in seconds
  for (const [k, label, shortest] of SPECIALS) {
    if (b[k + 'On'] !== undefined) vals[k + 'On'] = !!b[k + 'On'];
    if (b[k + 'Amount'] !== undefined) {
      const n = Math.round(Number(b[k + 'Amount']) * 100) / 100;
      if (!Number.isFinite(n) || n < 0 || n > 100000) throw bad(label + ' amount must be a dollar amount');
      if (vals[k + 'On'] && !n) throw bad(label + ' needs an amount, or untick it');
      vals[k + 'Amount'] = n;
    }
    if (b[k + 'Seconds'] !== undefined) {
      const n = Math.round(Number(b[k + 'Seconds']));
      if (!Number.isFinite(n) || n < shortest || n > 60) throw bad(`${label} duration must be between ${shortest} and 60 seconds`);
      vals[k + 'Seconds'] = n;
    }
  }
  const taken = SPECIALS.filter(([k, , , alone]) => alone && vals[k + 'On'] !== false && vals[k + 'Amount']).map(([k]) => vals[k + 'Amount']);
  if (new Set(taken).size !== taken.length) throw bad('Animations that play one at a time need different amounts');
  if (b.balloonPastor !== undefined) vals.balloonPastor = Math.max(0, Math.round(Number(b.balloonPastor)) || 0);
  if (b.menuOn !== undefined) vals.menuOn = !!b.menuOn;
  if (b.fightOn !== undefined) vals.fightOn = !!b.fightOn;
  if (b.fightSeconds !== undefined) {
    const n = Math.round(Number(b.fightSeconds));
    if (!Number.isFinite(n) || n < 4 || n > 30) throw bad('Snowball fight duration must be between 4 and 30 seconds');
    vals.fightSeconds = n;
  }
  if (b.sounds !== undefined) vals.sounds = !!b.sounds;
  for (const [k, label] of [['milestoneEvery', 'Milestone amount'], ['goal', 'Goal']]) {
    if (b[k] === undefined) continue;
    const n = Math.round(Number(b[k]));
    if (!Number.isFinite(n) || n < 0 || n > 10000000) throw bad(label + ' must be 0 (off) or a dollar amount');
    vals[k] = n;
  }
  for (const [k, v] of Object.entries(vals)) {
    await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, JSON.stringify(v)]);
  }
  broadcast('settings');
  res.json({ ok: true, settings: vals });
}));

// the new end time from {minutes} (from now) or {endsAt} (ms since epoch)
function auctionEnd(b) {
  const now = Date.now(), max = 7 * 24 * 3600 * 1000;
  const end = b.minutes !== undefined ? now + Math.round(Number(b.minutes) * 60000) : Math.round(Number(b.endsAt));
  if (!Number.isFinite(end) || end <= now) throw bad(b.minutes !== undefined ? 'Enter how many minutes' : 'Pick a time in the future');
  if (end > now + max) throw bad('That is more than a week away');
  return end;
}
admin.post('/auction', wrap(async (req, res) => {
  const b = req.body || {}, s = await getSettings(), closed = isClosed(s);
  let vals;
  if (b.action === 'set') {
    if (closed) throw bad('Time is up — use Resume to reopen', 409);
    vals = { auctionEndsAt: auctionEnd(b), auctionResumedAt: s.auctionResumedAt };
  } else if (b.action === 'resume') {
    if (!closed) throw bad('The auction is not closed', 409);
    // with neither minutes nor a time, it stays open until Admin ends it or sets a timer
    const timed = b.minutes !== undefined || b.endsAt !== undefined;
    vals = { auctionEndsAt: timed ? auctionEnd(b) : null, auctionResumedAt: Date.now(), showRecap: false };
  } else if (b.action === 'end') {
    if (closed) throw bad('The auction has already ended', 409);
    vals = { auctionEndsAt: Date.now(), auctionResumedAt: null };
  } else if (b.action === 'clear') {
    if (closed) throw bad('Resume the auction before removing the timer', 409);
    vals = { auctionEndsAt: null, auctionResumedAt: null };
  } else throw bad('Unknown action');
  for (const [k, v] of Object.entries(vals)) {
    await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, JSON.stringify(v)]);
  }
  broadcast('settings');
  res.json({ ok: true, ...vals });
}));

admin.post('/recap', wrap(async (req, res) => {
  await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
    ['showRecap', JSON.stringify(!!(req.body || {}).show)]);
  broadcast('settings');
  res.json({ ok: true });
}));

// a joke always has parts; old one-liners become a single teller line
const phraseOut = r => r.kind === 'joke'
  ? { id: r.id, kind: r.kind, text: r.text, target: r.target, replier: r.replier, parts: Array.isArray(r.parts) && r.parts.length ? r.parts : [{ who: 'teller', text: r.text }], shown: r.shown, disabled: r.disabled }
  : { id: r.id, kind: r.kind, text: r.text, target: r.target, shown: r.shown, disabled: r.disabled, ...(r.kind === 'jokeReact' ? { look: r.look } : {}) };
function cleanParts(parts) {
  const out = (Array.isArray(parts) ? parts : []).slice(0, 20)
    .map(p => ({ who: p && p.who === 'replier' ? 'replier' : 'teller', text: clean(p && p.text, 200) }))
    .filter(p => p.text);
  if (!out.length) throw bad('A joke needs at least one line');
  return out;
}
async function phraseFields(kind, b) {
  if (kind !== 'joke') {
    const text = clean(b.text, 200);
    if (!text) throw bad('Type the text first');
    // look only changes when the request names it (a text edit keeps the face)
    const look = b.look === undefined ? null : b.look === 'sideeye' ? 'sideeye' : 'surprised';
    return { text, target: 'all', parts: null, replier: 'other', look };
  }
  const parts = cleanParts(b.parts || [{ who: 'teller', text: b.text }]);
  const replier = b.replier === undefined || b.replier === 'other' ? 'other' : await checkTarget(b.replier);
  return { text: parts[0].text, target: await checkTarget(b.target), parts: JSON.stringify(parts), replier, look: null };
}
async function checkTarget(t) {
  const target = String(t || 'all');
  if (target === 'all') return target;
  const m = /^([gp]):(\d+)$/.exec(target);
  if (!m) throw bad('Pick who says it');
  const { rowCount } = await pool.query(`SELECT 1 FROM ${m[1] === 'g' ? 'groups' : 'pastors'} WHERE id = $1`, [m[2]]);
  if (!rowCount) throw bad('That pastor or group no longer exists');
  return target;
}
admin.post('/phrases', wrap(async (req, res) => {
  const b = req.body || {};
  if (!PHRASE_KINDS.includes(b.kind)) throw bad('Unknown list');
  const f = await phraseFields(b.kind, b);
  const { rows } = await pool.query('INSERT INTO phrases (kind, text, target, parts, replier, look) VALUES ($1,$2,$3,$4,$5,COALESCE($6,\'surprised\')) RETURNING *', [b.kind, f.text, f.target, f.parts, f.replier, f.look]);
  broadcast('phrases'); res.json(phraseOut(rows[0]));
}));
admin.patch('/phrases/:id', wrap(async (req, res) => {
  const b = req.body || {};
  const cur = await pool.query('SELECT kind FROM phrases WHERE id = $1', [req.params.id]);
  if (!cur.rowCount) throw bad('That line was already deleted', 404);
  const f = await phraseFields(cur.rows[0].kind, b);
  const { rows } = await pool.query('UPDATE phrases SET text=$2, target=$3, parts=$4, replier=$5, look=COALESCE($6, look) WHERE id=$1 RETURNING *', [req.params.id, f.text, f.target, f.parts, f.replier, f.look]);
  broadcast('phrases'); res.json(phraseOut(rows[0]));
}));
admin.post('/phrases/:id/enabled', wrap(async (req, res) => {
  const { rows } = await pool.query('UPDATE phrases SET disabled = $2 WHERE id = $1 RETURNING *', [req.params.id, !(req.body || {}).enabled]);
  if (!rows.length) throw bad('That line was already deleted', 404);
  broadcast('phrases'); res.json(phraseOut(rows[0]));
}));
admin.post('/phrases/reset-counts', wrap(async (req, res) => {
  const kinds = (Array.isArray((req.body || {}).kinds) ? req.body.kinds : []).filter(k => PHRASE_KINDS.includes(k));
  await pool.query('UPDATE phrases SET shown = 0 WHERE kind = ANY($1)', [kinds]);
  res.json({ ok: true });
}));
// "Play now" from Admin: every open dashboard queues this joke (after any joke or gift already showing)
admin.post('/phrases/:id/play', wrap(async (req, res) => {
  const { rows } = await pool.query("SELECT id FROM phrases WHERE id = $1 AND kind = 'joke'", [req.params.id]);
  if (!rows.length) throw bad('That joke was deleted', 404);
  broadcast('playJoke', { id: rows[0].id });
  res.json({ ok: true, dashboards: dashboards.size });
}));
admin.delete('/phrases/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM phrases WHERE id = $1', [req.params.id]);
  broadcast('phrases'); res.json({ ok: true });
}));

admin.post('/reset', wrap(async (req, res) => {
  if ((req.body || {}).confirm !== 'RESET') throw bad('Type RESET to confirm');
  const r = await pool.query('DELETE FROM donations');
  await pool.query('DELETE FROM donors');
  broadcast('donations');
  res.json({ ok: true, deleted: r.rowCount });
}));

app.use('/api/admin', admin);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.use((err, req, res, next) => {
  let status = err.status || 500, msg = err.message;
  if (err.code === '23503') { status = 409; msg = 'That pastor or group no longer exists — please reload the page.'; }
  if (err.code === '22P02') { status = 400; msg = 'Invalid value'; }
  if (err.type === 'entity.too.large') { status = 413; msg = 'That upload is too large'; }
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Server error — please try again' : msg, ...(status < 500 && err.extra || {}) });
});

initDb().then(() => {
  app.listen(PORT, () => console.log(`Giving Challenge listening on :${PORT}`));
  if (ADMIN_PASSWORD === 'changeme') console.warn('WARNING: ADMIN_PASSWORD is the default "changeme" — set it in .env');
}).catch(e => { console.error('Database init failed', e); process.exit(1); });
