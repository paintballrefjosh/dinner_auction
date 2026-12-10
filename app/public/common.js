/* Shared helpers for every page: API calls, live updates, formatting, pastor faces. */
const PALETTE = ['#B3122E', '#1F7A4C', '#C9971E', '#1B9AAA', '#6A4C93', '#E4572E', '#2A9D8F', '#D1495B'];

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyWhole = n => '$' + Math.round(Number(n || 0)).toLocaleString('en-US');
const normName = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const errMsg = e => (e && e.message) ? e.message : String(e || 'Something went wrong');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const timeStr = ms => ms ? new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';

/** Milliseconds as a countdown: 4:05, 1:02:09 (rounded up, so 0:00 means time is up). */
function countdownStr(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), two = n => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
function parseAmt(v) {
  const n = Number(String(v || '').replace(/[$,\s]/g, ''));
  return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}
function sanitizeAmount(input) {
  let v = input.value.replace(/[^0-9.]/g, '');
  const i = v.indexOf('.');
  if (i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, '').slice(0, 2);
  if (v !== input.value) input.value = v;
}

const store = {
  get(k) { try { return localStorage.getItem('gc_' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('gc_' + k, v); } catch (e) {} }
};

/** fetch wrapper: JSON in, JSON out, throws Error(message) on failure. */
async function api(method, url, body) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(url, opts); } catch (e) { throw new Error('No connection to the server'); }
  let data = null;
  try { data = await r.json(); } catch (e) {}
  if (!r.ok) { const e = new Error((data && data.error) || ('Server error ' + r.status)); e.status = r.status; e.data = data; throw e; }
  return data;
}

/** Live updates via server-sent events. onChange({what}) fires on every change; onStatus(bool) on connect/disconnect. */
function live(onChange, onStatus, url = '/api/events') {
  let es, timer;
  function connect() {
    es = new EventSource(url);
    es.onopen = () => onStatus && onStatus(true);
    es.addEventListener('change', e => {
      let d = {}; try { d = JSON.parse(e.data); } catch (_) {}
      if (d.what === 'playJoke') return onChange(d);   // one-off command: deliver it, never merge it away
      clearTimeout(timer); timer = setTimeout(() => onChange(d), 120);   // coalesce bursts
    });
    es.onerror = () => {
      onStatus && onStatus(false);
      if (es.readyState === EventSource.CLOSED) { setTimeout(connect, 3000); }
    };
  }
  connect();
}

function toast(msg, type = '', ms = 2600) {
  let wrap = $('.toasts');
  if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toasts'; document.body.appendChild(wrap); }
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = msg;
  wrap.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

async function keepAwake() {
  try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) {}
}

function teamColor(rec, i) { return (rec && rec.color) || PALETTE[(i || 0) % PALETTE.length]; }
function initialsOf(name) {
  return String(name || '?').split(/[\s&+]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
}

/* ── Cartoon pastors: used until real photos are uploaded in Admin ── */
function person(o, mood) {
  const wow = mood === 'wow', envy = mood === 'envy';
  const hair = {
    short: `<path d="M23 47 Q22 17 50 16 Q78 17 77 47 Q72 30 50 29 Q28 30 23 47Z" fill="${o.hair}"/>`,
    side: `<path d="M23 46 Q23 20 50 18 Q77 20 77 46 Q74 33 62 29 Q48 24 30 34 Q25 39 23 46Z" fill="${o.hair}"/>`,
    bald: `<path d="M24 48 Q24 40 27 36 L29 46Z M76 48 Q76 40 73 36 L71 46Z" fill="${o.hair}"/>`,
    long: `<path d="M20 78 Q16 40 26 26 Q38 14 50 15 Q66 14 75 26 Q84 40 80 78 L72 78 Q74 50 70 40 Q60 30 50 31 Q38 31 30 40 Q26 50 28 78Z" fill="${o.hair}"/>`,
    curly: `<g fill="${o.hair}"><circle cx="30" cy="30" r="11"/><circle cx="44" cy="21" r="11"/><circle cx="58" cy="21" r="11"/><circle cx="71" cy="30" r="11"/><circle cx="24" cy="46" r="9"/><circle cx="77" cy="46" r="9"/><circle cx="23" cy="62" r="8"/><circle cx="78" cy="62" r="8"/></g>`
  }[o.style];
  const beard = o.beard ? `<path d="M30 54 Q31 77 50 79 Q69 77 70 54 Q64 66 50 66 Q36 66 30 54Z" fill="${o.hair}"/>` : '';
  const face = envy
    ? `<path d="M34 37 L47 41 M53 41 L66 37" stroke="#3a2a20" stroke-width="2.8" fill="none" stroke-linecap="round"/>
       <ellipse cx="41" cy="46" rx="6" ry="3.6" fill="#fff"/><ellipse cx="59" cy="46" rx="6" ry="3.6" fill="#fff"/>
       <circle cx="45" cy="46.5" r="2.6" fill="#2a1d15"/><circle cx="63" cy="46.5" r="2.6" fill="#2a1d15"/>
       <path d="M34.5 43.5 H47.5 M52.5 43.5 H65.5" stroke="${o.skin}" stroke-width="3"/>
       <path d="M42 ${o.beard ? 61 : 62} Q47 ${o.beard ? 58 : 59} 50 ${o.beard ? 60 : 61} Q54 ${o.beard ? 62 : 63} 59 ${o.beard ? 59 : 60}" stroke="#7a3b2b" stroke-width="2.4" fill="none" stroke-linecap="round"/>
       <circle cx="32" cy="55" r="4.5" fill="#79c96d" opacity=".4"/><circle cx="68" cy="55" r="4.5" fill="#79c96d" opacity=".4"/>`
    : wow
    ? `<path d="M35 34 Q41 29 47 33 M53 33 Q59 29 65 34" stroke="#3a2a20" stroke-width="2.6" fill="none" stroke-linecap="round"/>
       <circle cx="41" cy="44" r="6" fill="#fff"/><circle cx="59" cy="44" r="6" fill="#fff"/>
       <circle cx="41" cy="45" r="3.1" fill="#2a1d15"/><circle cx="59" cy="45" r="3.1" fill="#2a1d15"/>
       <circle cx="42.2" cy="43.6" r="1" fill="#fff"/><circle cx="60.2" cy="43.6" r="1" fill="#fff"/>
       <ellipse cx="50" cy="${o.beard ? 61 : 63}" rx="7" ry="9" fill="#5a1a1a"/><ellipse cx="50" cy="${o.beard ? 66 : 68}" rx="4.5" ry="3" fill="#e0606e"/>
       <circle cx="32" cy="55" r="4.5" fill="#ff7a7a" opacity=".45"/><circle cx="68" cy="55" r="4.5" fill="#ff7a7a" opacity=".45"/>`
    : `<path d="M36 38 Q41 36 46 38 M54 38 Q59 36 64 38" stroke="#3a2a20" stroke-width="2.2" fill="none" stroke-linecap="round"/>
       <circle cx="41" cy="45" r="2.6" fill="#2a1d15"/><circle cx="59" cy="45" r="2.6" fill="#2a1d15"/>
       <path d="M41 ${o.beard ? 57 : 58} Q50 ${o.beard ? 63 : 65} 59 ${o.beard ? 57 : 58}" stroke="#7a3b2b" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
  const glasses = o.glasses ? `<g fill="none" stroke="#222" stroke-width="2"><circle cx="41" cy="45" r="${wow ? 8 : 7}"/><circle cx="59" cy="45" r="${wow ? 8 : 7}"/><path d="M48 45 H52"/></g>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect width="100" height="100" fill="${wow ? '#fff3c4' : envy ? '#dff3d6' : '#f3efe6'}"/>
    ${o.style === 'long' ? hair : ''}
    <path d="M14 100 Q16 76 50 74 Q84 76 86 100Z" fill="${o.shirt}"/>
    <rect x="43" y="66" width="14" height="12" fill="${o.skin}"/>
    <circle cx="23.5" cy="48" r="5" fill="${o.skin}"/><circle cx="76.5" cy="48" r="5" fill="${o.skin}"/>
    <ellipse cx="50" cy="48" rx="26" ry="28" fill="${o.skin}"/>
    ${beard}${o.style === 'long' ? '' : hair}${face}${glasses}</svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SKINS = ['#f1c7a5', '#e8b48f', '#eabf9a', '#c98d62', '#8d5a3b', '#f0c2a0', '#a86b45'];
const HAIRS = ['#3b2416', '#2d2d2d', '#d9a93f', '#1c120c', '#9a9a9a', '#a8401f', '#6b4a2b'];
const STYLES = ['short', 'side', 'bald', 'long', 'curly'];
function cartoonTraits(m, color) {
  const r = seededRandom(((m.id || 1) * 7919 + (m.avatarSeed || 0) * 104729) >>> 0);
  const pick = a => a[Math.floor(r() * a.length)];
  const style = pick(STYLES);
  return { skin: pick(SKINS), hair: pick(HAIRS), style, glasses: r() < .35, beard: style !== 'long' && r() < .3, shirt: color || '#b3122e' };
}
const faceCache = new Map();
/** {photo, reaction, jealous, tint} image sources for one pastor. */
function memberFaces(m, color) {
  // Each slot uses its own upload. An empty slot falls back to the Normal photo, or to the cartoon when there is none.
  const key = [m.id, m.avatarSeed, color].join('|');
  if (!faceCache.has(key)) {
    const t = cartoonTraits(m, color);
    faceCache.set(key, { photo: person(t, 'calm'), reaction: person(t, 'wow'), jealous: person(t, 'envy') });
  }
  const c = faceCache.get(key);
  return {
    photo: m.photo || c.photo,
    reaction: m.reaction || m.photo || c.reaction,
    jealous: m.jealous || m.photo || c.jealous,
    tint: !m.jealous && !!m.photo,   // the Normal photo standing in for Jealous gets a green tint
  };
}

/** Team picture: up to four pastor faces inside the recipient's ornament. */
function facesHtml(rec, i, fontSize) {
  const color = teamColor(rec, i);
  const ms = (rec.members || []).slice(0, 4);
  if (!ms.length) return `<div class="initials" style="background:${color};font-size:${fontSize}">${esc(initialsOf(rec.name))}</div>`;
  const stars = Array.from({ length: 8 }, (_, j) => `<b style="--a:${j * 45 + 22}deg"></b>`).join('');
  return `<div class="duo n${ms.length}" style="--c:${color}">` + ms.map((m, k) => {
    const f = memberFaces(m, color);
    return `<div class="face f${k}" data-pastor="${m.id}">
      <img class="calm" src="${esc(f.photo)}" alt="${esc(m.name)}">
      <img class="wow" src="${esc(f.reaction)}" alt="">
      <img class="envy${f.tint ? ' tint' : ''}" src="${esc(f.jealous)}" alt="">
      <i class="burst">${stars}</i>
    </div>`;
  }).join('') + '</div>';
}

/** Play the reaction on faces inside root (optionally only one pastor). big = larger jump. */
function react(root, big, onlyPastorId) {
  if (!root) return;
  let faces = $$('.face', root);
  if (onlyPastorId) { const one = faces.filter(f => f.dataset.pastor === String(onlyPastorId)); if (one.length) faces = one; }
  faces.forEach((f, k) => {
    clearTimeout(f._on); clearTimeout(f._off);
    f.classList.remove('react', 'big');
    void f.offsetWidth;
    const K = window.ANIM_K || 1;   // the dashboard sets this from the Admin "Animation duration" setting
    f._on = setTimeout(() => f.classList.add('react', ...(big ? ['big'] : [])), k * 140 * K);
    f._off = setTimeout(() => f.classList.remove('react', 'big'), ((big ? 3200 : 2200) + k * 140) * K);
  });
}

/** Every place a gift can be credited: each group, each pastor within a group, each solo pastor. */
function targetsOf(recipients) {
  return recipients.map((r, i) => ({ key: r.key, label: r.name, color: teamColor(r, i) }));
}

function closeOnEscape(overlay, close) {
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !overlay.hidden) close(); });
}
