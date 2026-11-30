require('dotenv').config();
const express = require('express'), Database = require('better-sqlite3'), bcrypt = require('bcryptjs'),
  jwt = require('jsonwebtoken'), cookieParser = require('cookie-parser'), rateLimit = require('express-rate-limit'),
  crypto = require('crypto');
const { SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SMTP_URL,
  CONTACT_EMAIL = 'admin@example.com', MAIL_FROM = 'Album Awards <no-reply@localhost>', PORT = 3000 } = process.env;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
if (!SESSION_SECRET || SESSION_SECRET.length < 24) { console.error('Imposta SESSION_SECRET (min. 24 caratteri) nel file .env'); process.exit(1); }

/* ---------- DATABASE ---------- */
const db = new Database(process.env.DB_PATH || 'aoty.db');
db.pragma('journal_mode = WAL'); db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user' CHECK(role IN('user','admin')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS albums(id INTEGER PRIMARY KEY, title TEXT NOT NULL, artist TEXT NOT NULL, cover TEXT NOT NULL,
  release_date TEXT NOT NULL CHECK(release_date BETWEEN '2026-01-01' AND '2026-12-31'), genre TEXT, tracklist TEXT, description TEXT,
  label TEXT, links TEXT, source TEXT, verification_status TEXT NOT NULL DEFAULT 'verified', norm_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS votes(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE, voted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN('draft','open','closed')),
  opens_at TEXT, closes_at TEXT, winner_album_id INTEGER REFERENCES albums(id) ON DELETE SET NULL, proclaimed_at TEXT, tiebreak_rule TEXT);
INSERT OR IGNORE INTO settings(id) VALUES(1);
CREATE TABLE IF NOT EXISTS resets(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
`);
if (ADMIN_EMAIL && ADMIN_PASSWORD && !db.prepare("SELECT 1 FROM users WHERE role='admin'").get()) {
  db.prepare("INSERT OR IGNORE INTO users(name,email,password_hash,role) VALUES('Admin',?,?,'admin')").run(ADMIN_EMAIL.toLowerCase(), bcrypt.hashSync(ADMIN_PASSWORD, 12));
  console.log('Account amministratore creato:', ADMIN_EMAIL);
}

/* ---------- LOGICA VOTAZIONI ---------- */
const S = () => db.prepare('SELECT * FROM settings WHERE id=1').get();
const isOpen = s => s.status === 'open' && !(s.closes_at && Date.now() >= Date.parse(s.closes_at));
const pub = s => ({ status: s.status, open: isOpen(s), opensAt: s.opens_at, closesAt: s.closes_at, proclaimedAt: s.proclaimed_at });
const ALB = `SELECT a.id,a.title,a.artist,a.cover,a.release_date,a.genre,COUNT(v.id) votes FROM albums a LEFT JOIN votes v ON v.album_id=a.id GROUP BY a.id`;
function ranking() {
  const total = db.prepare('SELECT COUNT(*) c FROM votes').get().c;
  const rows = db.prepare(`${ALB} ORDER BY votes DESC, a.artist COLLATE NOCASE, a.title COLLATE NOCASE`).all();
  let pos = 0, prev = null;
  rows.forEach((r, i) => { if (r.votes !== prev) { pos = i + 1; prev = r.votes; } r.position = pos; r.pct = total ? +(r.votes * 100 / total).toFixed(1) : 0; });
  return { total, rows };
}
// Chiude automaticamente alla scadenza e proclama il vincitore (mai in caso di parità)
function settle() {
  let s = S();
  if (s.status === 'open' && s.closes_at && Date.now() >= Date.parse(s.closes_at)) { db.prepare("UPDATE settings SET status='closed' WHERE id=1").run(); s = S(); }
  if (s.status === 'closed' && !s.proclaimed_at) {
    const top = ranking().rows.filter(r => r.votes > 0 && r.position === 1);
    if (top.length === 1) { db.prepare('UPDATE settings SET winner_album_id=?, proclaimed_at=? WHERE id=1').run(top[0].id, new Date().toISOString()); s = S(); }
  }
  return s;
}
const tied = () => ranking().rows.filter(r => r.votes > 0 && r.position === 1);

/* ---------- VERIFICA ALBUM (MusicBrainz + iTunes + Spotify) ---------- */
const UA = `AlbumAwards2026/1.0 ( ${CONTACT_EMAIL} )`;
const jget = async (url, o = {}) => {
  const r = await fetch(url, { ...o, headers: { 'User-Agent': UA, ...o.headers }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
};
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\(.*?\)|\[.*?\]/g, ' ')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
async function itunes(artist, title) {
  const j = await jget('https://itunes.apple.com/search?' + new URLSearchParams({ term: `${artist} ${title}`, entity: 'album', limit: 25 }));
  return j.results.filter(r => r.collectionType === 'Album' && !/ - (single|ep)$/i.test(r.collectionName)).map(r => ({
    source: 'iTunes', id: r.collectionId, title: r.collectionName.replace(/ - (single|ep)$/i, ''), artist: r.artistName,
    date: (r.releaseDate || '').slice(0, 10), cover: (r.artworkUrl100 || '').replace(/\d+x\d+bb/, '1200x1200bb'),
    genre: r.primaryGenreName, link: r.collectionViewUrl }));
}
async function itunesDetails(id) {
  const j = await jget(`https://itunes.apple.com/lookup?id=${id}&entity=song`);
  const tracks = j.results.filter(r => r.wrapperType === 'track').sort((a, b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber).map(r => r.trackName);
  const label = (j.results[0]?.copyright || '').replace(/^[℗©\s\d]+/, '').trim();
  return { tracks, label };
}
async function musicbrainz(artist, title) {
  const q = `releasegroup:"${title.replace(/"/g, '')}" AND artist:"${artist.replace(/"/g, '')}" AND primarytype:album`;
  const j = await jget('https://musicbrainz.org/ws/2/release-group?' + new URLSearchParams({ query: q, fmt: 'json', limit: 10 }));
  return (j['release-groups'] || []).filter(r => !(r['secondary-types'] || []).length).map(r => ({
    source: 'MusicBrainz', id: r.id, title: r.title, artist: (r['artist-credit'] || []).map(a => a.name + (a.joinphrase || '')).join(''),
    date: r['first-release-date'] || '', cover: null,
    genre: (r.tags || []).sort((a, b) => b.count - a.count)[0]?.name, link: 'https://musicbrainz.org/release-group/' + r.id }));
}
let sp = { t: null, exp: 0 };
async function spotify(artist, title) {
  if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) return [];
  if (Date.now() > sp.exp) {
    const r = await jget('https://accounts.spotify.com/api/token', { method: 'POST', body: 'grant_type=client_credentials',
      headers: { Authorization: 'Basic ' + Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' } });
    sp = { t: r.access_token, exp: Date.now() + (r.expires_in - 60) * 1000 };
  }
  const j = await jget('https://api.spotify.com/v1/search?' + new URLSearchParams({ q: `album:${title} artist:${artist}`, type: 'album', limit: 10 }), { headers: { Authorization: 'Bearer ' + sp.t } });
  return j.albums.items.filter(a => a.album_type === 'album').map(a => ({ source: 'Spotify', id: a.id, title: a.name, artist: a.artists.map(x => x.name).join(', '),
    date: a.release_date_precision === 'day' ? a.release_date : '', cover: a.images[0]?.url, link: a.external_urls.spotify }));
}
async function verify(artist, title) {
  const out = { ok: false, problems: [], warnings: [], sources: {} };
  const jobs = { iTunes: itunes, MusicBrainz: musicbrainz, Spotify: spotify };
  const results = await Promise.all(Object.entries(jobs).map(async ([k, f]) => {
    try { return [k, await f(artist, title)]; } catch (e) { out.warnings.push(`${k} non raggiungibile (${e.message}).`); return [k, null]; }
  }));
  const nt = norm(title), na = norm(artist), today = new Date().toISOString().slice(0, 10), matches = [];
  for (const [k, list] of results) {
    if (!list) { out.sources[k] = 'errore'; continue; }
    if (k === 'Spotify' && !SPOTIFY_CLIENT_ID) { out.sources[k] = 'non configurato'; continue; }
    const c = list.filter(r => norm(r.title) === nt && norm(r.artist) && (norm(r.artist).includes(na) || na.includes(norm(r.artist))));
    const m = c.find(r => /^2026-/.test(r.date)) || c[0];
    out.sources[k] = m ? 'trovato' : 'non trovato';
    if (m) matches.push(m);
  }
  if (!matches.length) { out.problems.push('Nessuna banca dati contiene un album con questo titolo e questo artista: controlla l\'ortografia.'); return out; }
  if (matches.length === 1) out.warnings.push('Album confermato da una sola fonte.');
  const dates = matches.map(m => m.date).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!dates.length) out.problems.push('La data di pubblicazione non è verificabile (le fonti non indicano un giorno preciso).');
  else if (dates.some(d => d < '2026-01-01' || d > '2026-12-31')) out.problems.push(`Pubblicazione fuori dal 2026 (date trovate: ${[...new Set(dates)].join(', ')}).`);
  else if (dates[0] > today) out.problems.push(`L'album non è ancora uscito (data: ${dates[0]}).`);
  const by = s => matches.find(m => m.source === s);
  const main = by('iTunes') || by('Spotify') || matches[0];
  let cover = (by('iTunes') || by('Spotify') || {}).cover;
  if (!cover && by('MusicBrainz')) {
    const u = `https://coverartarchive.org/release-group/${by('MusicBrainz').id}/front-500`;
    try { if ((await fetch(u, { method: 'HEAD', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) })).ok) cover = u; } catch {}
  }
  if (!cover) out.problems.push('Copertina ufficiale non trovata nelle banche dati: l\'album non può essere pubblicato.');
  let tracks = [], label = '';
  if (by('iTunes')) { try { ({ tracks, label } = await itunesDetails(by('iTunes').id)); } catch { out.warnings.push('Tracklist non recuperata.'); } }
  out.album = { title: main.title, artist: main.artist, cover, release_date: dates[0] || null,
    genre: (by('iTunes') || by('MusicBrainz') || {}).genre || null, tracklist: tracks, label,
    links: { apple: by('iTunes')?.link, spotify: by('Spotify')?.link, musicbrainz: by('MusicBrainz')?.link },
    source: matches.map(m => m.source).join(',') };
  out.key = norm(main.artist) + '|' + norm(main.title);
  if (db.prepare('SELECT 1 FROM albums WHERE norm_key=?').get(out.key)) out.problems.push('Questo album è già stato pubblicato.');
  out.ok = !out.problems.length;
  return out;
}

/* ---------- APP ---------- */
const app = express();
app.set('trust proxy', 1);
app.use((q, r, n) => { r.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'" }); n(); });
app.use(express.json({ limit: '100kb' }), cookieParser());
const ah = f => (q, r, n) => Promise.resolve(f(q, r, n)).catch(n);
const err = (res, c, m) => res.status(c).json({ error: m });
const setCookie = (res, u) => res.cookie('t', jwt.sign({ id: u.id }, SESSION_SECRET, { expiresIn: '7d' }), { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', maxAge: 6048e5 });
app.use((req, res, next) => {
  req.user = null;
  try { req.user = db.prepare('SELECT id,name,email,role,created_at FROM users WHERE id=?').get(jwt.verify(req.cookies.t, SESSION_SECRET).id) || null; } catch {}
  next();
});
const need = (q, r, n) => q.user ? n() : err(r, 401, 'Accedi per continuare.');
const admin = (q, r, n) => q.user?.role === 'admin' ? n() : err(r, 403, 'Accesso riservato agli amministratori.');
const lim = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false, message: { error: 'Troppi tentativi, riprova tra qualche minuto.' } });
const hash = t => crypto.createHash('sha256').update(t).digest('hex');
const myVote = id => db.prepare('SELECT a.id,a.title,a.artist,a.cover FROM votes v JOIN albums a ON a.id=v.album_id WHERE v.user_id=?').get(id) || null;
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const validEmail = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 120;

// --- Autenticazione
app.post('/api/register', lim, (req, res) => {
  const name = str(req.body.name, 40), email = str(req.body.email, 120).toLowerCase(), pw = String(req.body.password || '');
  if (name.length < 2) return err(res, 400, 'Il nome utente deve avere almeno 2 caratteri.');
  if (!validEmail(email)) return err(res, 400, 'Email non valida.');
  if (pw.length < 8 || pw.length > 100) return err(res, 400, 'La password deve avere da 8 a 100 caratteri.');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return err(res, 409, 'Esiste già un account con questa email.');
  const id = db.prepare("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)").run(name, email, bcrypt.hashSync(pw, 12)).lastInsertRowid;
  setCookie(res, { id }); res.json({ ok: true });
});
app.post('/api/login', lim, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(str(req.body.email, 120));
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) return err(res, 401, 'Email o password errati.');
  setCookie(res, u); res.json({ ok: true });
});
app.post('/api/logout', (q, r) => { r.clearCookie('t'); r.json({ ok: true }); });
app.post('/api/forgot', lim, ah(async (req, res) => {
  const email = str(req.body.email, 120), u = db.prepare('SELECT id,email FROM users WHERE email=?').get(email);
  if (u) {
    const t = crypto.randomBytes(32).toString('hex');
    db.prepare('INSERT INTO resets VALUES(?,?,?)').run(hash(t), u.id, Date.now() + 36e5);
    const link = `${BASE_URL}/#/reset/${t}`;
    if (SMTP_URL) await require('nodemailer').createTransport(SMTP_URL).sendMail({ from: MAIL_FROM, to: u.email, subject: 'Recupero password – Album Awards 2026', text: `Imposta una nuova password (valido 1 ora):\n${link}` }).catch(e => console.error('Invio email fallito:', e.message));
    else console.log(`[RESET PASSWORD] ${u.email}: ${link}`);
  }
  res.json({ ok: true }); // risposta identica anche se l'email non esiste
}));
app.post('/api/reset', lim, (req, res) => {
  const pw = String(req.body.password || ''), row = db.prepare('SELECT * FROM resets WHERE token_hash=?').get(hash(String(req.body.token || '')));
  if (pw.length < 8) return err(res, 400, 'La password deve avere almeno 8 caratteri.');
  if (!row || row.expires < Date.now()) return err(res, 400, 'Link non valido o scaduto: richiedine uno nuovo.');
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(pw, 12), row.user_id);
  db.prepare('DELETE FROM resets WHERE user_id=?').run(row.user_id); res.json({ ok: true });
});
app.get('/api/me', (req, res) => res.json({ user: req.user, vote: req.user ? myVote(req.user.id) : null, voting: pub(settle()) }));
app.patch('/api/me', need, (req, res) => {
  const name = str(req.body.name, 40), email = str(req.body.email, 120).toLowerCase();
  if (name.length < 2) return err(res, 400, 'Il nome utente deve avere almeno 2 caratteri.');
  if (!validEmail(email)) return err(res, 400, 'Email non valida.');
  if (db.prepare('SELECT 1 FROM users WHERE email=? AND id<>?').get(email, req.user.id)) return err(res, 409, 'Email già in uso.');
  db.prepare('UPDATE users SET name=?, email=? WHERE id=?').run(name, email, req.user.id); res.json({ ok: true });
});
app.post('/api/me/password', need, lim, (req, res) => {
  const u = db.prepare('SELECT password_hash FROM users WHERE id=?').get(req.user.id), np = String(req.body.newPassword || '');
  if (!bcrypt.compareSync(String(req.body.currentPassword || ''), u.password_hash)) return err(res, 403, 'La password attuale non è corretta.');
  if (np.length < 8 || np.length > 100) return err(res, 400, 'La nuova password deve avere da 8 a 100 caratteri.');
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(np, 12), req.user.id); res.json({ ok: true });
});

// --- Dati pubblici
app.get('/api/overview', (q, res) => {
  const s = settle(), r = ranking();
  res.json({ voting: pub(s), albums: r.rows.length, votes: r.total, top: r.rows.filter(a => a.votes > 0).slice(0, 10),
    latest: db.prepare(`${ALB} ORDER BY a.id DESC LIMIT 6`).all() });
});
app.get('/api/albums', (q, res) => res.json(db.prepare(`${ALB} ORDER BY a.release_date DESC`).all()));
app.get('/api/albums/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM albums WHERE id=?').get(Number(req.params.id));
  if (!a) return err(res, 404, 'Album non trovato.');
  const r = ranking().rows.find(x => x.id === a.id);
  res.json({ ...a, tracklist: JSON.parse(a.tracklist || '[]'), links: JSON.parse(a.links || '{}'), votes: r.votes, position: r.position, pct: r.pct, norm_key: undefined });
});
app.get('/api/ranking', (q, res) => { settle(); res.json(ranking()); });
app.get('/api/winner', (q, res) => {
  const s = settle();
  if (s.status !== 'closed') return res.json({ phase: 'waiting', voting: pub(s) });
  const r = ranking();
  if (s.winner_album_id) return res.json({ phase: 'done', winner: r.rows.find(x => x.id === s.winner_album_id), total: r.total, proclaimedAt: s.proclaimed_at });
  const top = tied();
  res.json({ phase: top.length > 1 ? 'tie' : 'novotes', tied: top.map(t => ({ title: t.title, artist: t.artist })) });
});

// --- Voto (validato interamente lato server; un solo voto per utente grazie al vincolo UNIQUE)
app.post('/api/vote', need, (req, res) => {
  if (!isOpen(settle())) return err(res, 403, 'Le votazioni non sono aperte.');
  const aid = Number(req.body.albumId);
  if (!Number.isInteger(aid) || !db.prepare('SELECT 1 FROM albums WHERE id=?').get(aid)) return err(res, 404, 'Album non trovato.');
  db.prepare('INSERT INTO votes(user_id,album_id) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET album_id=excluded.album_id, voted_at=CURRENT_TIMESTAMP').run(req.user.id, aid);
  res.json({ ok: true, vote: myVote(req.user.id) });
});

// --- Admin
const A = express.Router(); A.use(need, admin); app.use('/api/admin', A);
const inputs = b => { const artist = str(b.artist, 200), title = str(b.title, 200); return artist && title ? { artist, title } : null; };
A.post('/verify', ah(async (req, res) => {
  const i = inputs(req.body); if (!i) return err(res, 400, 'Inserisci artista e titolo.');
  const v = await verify(i.artist, i.title); delete v.key; res.json(v);
}));
A.post('/albums', ah(async (req, res) => {
  const i = inputs(req.body); if (!i) return err(res, 400, 'Inserisci artista e titolo.');
  const v = await verify(i.artist, i.title); // verifica rieseguita lato server: i dati del client non sono mai considerati affidabili
  if (!v.ok) return res.status(422).json({ error: v.problems.join(' ') });
  const a = v.album;
  try {
    const id = db.prepare('INSERT INTO albums(title,artist,cover,release_date,genre,tracklist,description,label,links,source,norm_key) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(a.title, a.artist, a.cover, a.release_date, a.genre, JSON.stringify(a.tracklist), str(req.body.description, 4000), a.label, JSON.stringify(a.links), a.source, v.key).lastInsertRowid;
    res.json({ ok: true, id });
  } catch (e) { if (/UNIQUE/.test(e.message)) return err(res, 409, 'Questo album è già stato pubblicato.'); throw e; }
}));
A.patch('/albums/:id', (req, res) => {
  const tl = Array.isArray(req.body.tracklist) ? req.body.tracklist.map(t => str(t, 200)).filter(Boolean).slice(0, 100) : [];
  const r = db.prepare('UPDATE albums SET genre=?, label=?, description=?, tracklist=? WHERE id=?').run(str(req.body.genre, 60), str(req.body.label, 120), str(req.body.description, 4000), JSON.stringify(tl), Number(req.params.id));
  r.changes ? res.json({ ok: true }) : err(res, 404, 'Album non trovato.');
});
A.delete('/albums/:id', (req, res) => {
  const id = Number(req.params.id);
  if (S().winner_album_id === id) db.prepare('UPDATE settings SET proclaimed_at=NULL WHERE id=1').run();
  db.prepare('DELETE FROM albums WHERE id=?').run(id); res.json({ ok: true });
});
A.get('/dashboard', (q, res) => {
  const s = settle(), r = ranking();
  res.json({ settings: { ...pub(s), tiebreakRule: s.tiebreak_rule, winnerId: s.winner_album_id }, ranking: r,
    tie: s.status === 'closed' && !s.winner_album_id ? tied() : [],
    stats: { albums: r.rows.length, users: db.prepare('SELECT COUNT(*) c FROM users').get().c, votes: r.total, top: r.rows[0]?.votes ? r.rows[0] : null },
    users: db.prepare('SELECT u.id,u.name,u.email,u.role,u.created_at,(SELECT 1 FROM votes WHERE user_id=u.id) voted FROM users u ORDER BY u.id').all() });
});
A.post('/voting', (req, res) => {
  const { action, tiebreakRule } = req.body; let close = S().closes_at;
  if ('closesAt' in req.body) { if (req.body.closesAt) { const t = Date.parse(req.body.closesAt); if (isNaN(t)) return err(res, 400, 'Data non valida.'); close = new Date(t).toISOString(); } else close = null; }
  if (action === 'open') {
    if (close && Date.parse(close) <= Date.now()) return err(res, 400, 'La data di chiusura è già passata.');
    db.prepare("UPDATE settings SET status='open', opens_at=?, closes_at=?, winner_album_id=NULL, proclaimed_at=NULL WHERE id=1").run(new Date().toISOString(), close);
  } else if (action === 'close') db.prepare("UPDATE settings SET status='closed', closes_at=? WHERE id=1").run(close);
  else db.prepare('UPDATE settings SET closes_at=? WHERE id=1').run(close);
  if (tiebreakRule !== undefined) db.prepare('UPDATE settings SET tiebreak_rule=? WHERE id=1').run(str(tiebreakRule, 1000));
  settle(); res.json({ ok: true });
});
A.post('/winner', (req, res) => { // spareggio manuale, solo se esiste davvero una parità al primo posto
  const s = settle(), id = Number(req.body.albumId);
  if (s.status !== 'closed' || s.winner_album_id || !tied().some(t => t.id === id)) return err(res, 400, 'Nessuna parità da risolvere per questo album.');
  db.prepare('UPDATE settings SET winner_album_id=?, proclaimed_at=? WHERE id=1').run(id, new Date().toISOString()); res.json({ ok: true });
});
A.post('/users/:id/role', (req, res) => {
  const id = Number(req.params.id); if (id === req.user.id) return err(res, 400, 'Non puoi modificare il tuo stesso ruolo.');
  if (!['user', 'admin'].includes(req.body.role)) return err(res, 400, 'Ruolo non valido.');
  db.prepare('UPDATE users SET role=? WHERE id=?').run(req.body.role, id); res.json({ ok: true });
});
A.delete('/users/:id', (req, res) => {
  const id = Number(req.params.id); if (id === req.user.id) return err(res, 400, 'Non puoi eliminare il tuo account.');
  db.prepare('DELETE FROM users WHERE id=?').run(id); res.json({ ok: true });
});

app.use('/api', (q, r) => err(r, 404, 'Risorsa non trovata.'));
app.use(express.static(require('path').join(__dirname, 'public')));
app.use((e, q, r, n) => { console.error(e); err(r, 500, 'Errore interno del server.'); });
app.listen(PORT, () => console.log(`Album Awards 2026 su ${BASE_URL}`));
