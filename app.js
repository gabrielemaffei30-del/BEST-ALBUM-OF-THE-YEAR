'use strict';
const $ = (s, r = document) => r.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (p, o = {}) => {
  const r = await fetch('/api' + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: o.body ? { 'Content-Type': 'application/json' } : {}, body: o.body ? JSON.stringify(o.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Errore di rete');
  return j;
};
const fmtD = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
const fmtDT = s => s ? new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z').toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' }) : '';
const show = html => { app.innerHTML = html; app.querySelectorAll('[data-w]').forEach(e => e.style.width = e.dataset.w + '%'); };
const toast = (m, bad) => { const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.setAttribute('role', 'status'); t.textContent = m; document.body.append(t); setTimeout(() => t.remove(), 3800); };
const confirmBox = (html, ok = 'Conferma') => new Promise(res => {
  const d = document.createElement('div'); d.className = 'modal';
  d.innerHTML = `<div class="box" role="dialog" aria-modal="true"><p>${html}</p><div class="row"><button class="btn ghost" data-v="0">Annulla</button><button class="btn" data-v="1">${esc(ok)}</button></div></div>`;
  d.onclick = e => { const v = e.target.dataset.v; if (v !== undefined || e.target === d) { d.remove(); res(v === '1'); } };
  document.body.append(d); $('[data-v="1"]', d).focus();
});
let timers = [], ME = { user: null, vote: null, voting: {} };
const every = (f, ms) => timers.push(setInterval(f, ms));
const isAdmin = () => ME.user?.role === 'admin';
const loadMe = async () => { ME = await api('/me'); drawNav(); };
const drawNav = () => {
  const h = location.hash || '#/', L = [['#/', 'HOME'], ['#/albums', 'ALBUM'], ['#/ranking', 'AOTY RANKING'], ['#/winner', 'THE WINNER']];
  if (isAdmin()) L.push(['#/admin', 'ADMIN']);
  L.push(ME.user ? ['#/profile', 'PROFILE'] : ['#/login', 'LOGIN']);
  $('#links').innerHTML = L.map(([u, t]) => `<a href="${u}"${h === u ? ' aria-current="page"' : ''}>${t}</a>`).join('');
};
// ricarica i dati ogni 15 s e ridisegna solo se qualcosa è cambiato
const live = async (path, render, ms = 15000) => {
  let last; const go = async () => { const d = await api(path), j = JSON.stringify(d); if (j !== last) { last = j; render(d); } };
  await go(); every(() => go().catch(() => {}), ms);
};
setInterval(() => document.querySelectorAll('[data-cd]').forEach(el => {
  const s = Math.max(0, Math.floor((Date.parse(el.dataset.cd) - Date.now()) / 1000));
  el.textContent = `${Math.floor(s / 86400)}g ${Math.floor(s % 86400 / 3600)}h ${Math.floor(s % 3600 / 60)}m ${s % 60}s`;
  if (!s && !el.dataset.done) { el.dataset.done = 1; setTimeout(route, 1500); }
}), 1000);

const card = a => `<a class="card" href="#/album/${a.id}"><div class="cover"><img loading="lazy" src="${esc(a.cover)}" alt="Copertina di ${esc(a.title)}"></div>
<h3>${esc(a.title)}</h3><p>${esc(a.artist)}</p><small>${fmtD(a.release_date)}${a.genre ? ' – ' + esc(a.genre) : ''}</small><small class="v">${a.votes} ${a.votes === 1 ? 'voto' : 'voti'}</small></a>`;
const rrow = (r, big) => `<a class="rrow p${r.position}${big ? ' big' : ''}" href="#/album/${r.id}"><span class="pos">${r.position}</span><img loading="lazy" src="${esc(r.cover)}" alt=""><div><b>${esc(r.title)}</b><small>${esc(r.artist)}</small></div><div class="rv"><b>${r.votes}</b><small>${r.pct}%</small></div><span class="bar" data-w="${r.pct}"></span></a>`;
const cdBlock = v => v.open && v.closesAt ? `<b data-cd="${esc(v.closesAt)}"></b><span>alla chiusura delle votazioni</span>`
  : `<b>${v.status === 'open' ? 'Aperte' : v.status === 'closed' ? 'Chiuse' : 'In arrivo'}</b><span>votazioni</span>`;

/* ---------- PAGINE PUBBLICHE ---------- */
const home = () => live('/overview', o => show(`
<header class="hero"><div class="aoty" aria-hidden="true">AOTY</div><div class="wrap">
<h1>ALBUM OF THE YEAR 2026</h1>
<p class="lead">Tutti gli album usciti nel 2026, verificati sulle banche dati musicali. Ogni utente registrato sceglie un solo album preferito: vince quello con più voti.</p>
<a class="btn" href="#/albums">SCOPRI GLI ALBUM</a>
<div class="stats"><div><b>${o.albums}</b><span>album candidati</span></div><div><b>${o.votes}</b><span>voti espressi</span></div><div>${cdBlock(o.voting)}</div></div></div></header>
<div class="wrap">
<section class="s"><h2>Gli album più votati</h2>${o.top.length ? `<div class="grid">${o.top.slice(0, 6).map(a => card(a)).join('')}</div>` : '<p class="muted">Nessun voto ancora: la classifica parte con il primo voto.</p>'}</section>
<section class="s"><h2>Ultimi album pubblicati</h2>${o.latest.length ? `<div class="grid">${o.latest.map(card).join('')}</div>` : '<p class="muted">L\'amministratore non ha ancora pubblicato album.</p>'}</section>
<section class="s"><h2>Classifica provvisoria AOTY</h2>${o.top.length ? `<div class="rlist">${o.top.map(r => rrow(r)).join('')}</div><p><a class="btn ghost sm" href="#/ranking">Classifica completa</a></p>` : '<p class="muted">In attesa dei primi voti.</p>'}</section>
</div>`));

async function albums() {
  const all = await api('/albums');
  const genres = [...new Set(all.map(a => a.genre).filter(Boolean))].sort(), M = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  show(`<div class="wrap"><section class="s"><h1 style="font-size:clamp(2rem,5vw,3.2rem)">TUTTI GLI ALBUM</h1>
<div class="tools"><input id="q" type="search" placeholder="Cerca artista o titolo" aria-label="Cerca"><select id="g" aria-label="Genere"><option value="">Tutti i generi</option>${genres.map(g => `<option>${esc(g)}</option>`).join('')}</select>
<select id="m" aria-label="Mese"><option value="">Tutti i mesi</option>${M.map((m, i) => `<option value="${String(i + 1).padStart(2, '0')}">${m}</option>`).join('')}</select>
<select id="o" aria-label="Ordina"><option value="date">Più recenti</option><option value="votes">Più votati</option><option value="az">Titolo A–Z</option><option value="artist">Artista A–Z</option></select></div>
<div id="grid" class="grid"></div></section></div>`);
  const draw = () => {
    const q = $('#q').value.toLowerCase().trim(), g = $('#g').value, m = $('#m').value, o = $('#o').value;
    const cmp = { date: (a, b) => b.release_date.localeCompare(a.release_date), votes: (a, b) => b.votes - a.votes, az: (a, b) => a.title.localeCompare(b.title), artist: (a, b) => a.artist.localeCompare(b.artist) }[o];
    const l = all.filter(a => (!q || (a.title + ' ' + a.artist).toLowerCase().includes(q)) && (!g || a.genre === g) && (!m || a.release_date.slice(5, 7) === m)).sort(cmp);
    $('#grid').innerHTML = l.map(card).join('') || '<p class="muted">Nessun album corrisponde ai filtri.</p>';
  };
  ['q', 'g', 'm', 'o'].forEach(i => $('#' + i).addEventListener('input', draw)); draw();
}

function voteBox(a) {
  const v = ME.voting, mine = ME.vote;
  if (v.status === 'draft') return '<div class="votebox"><p class="muted">Le votazioni non sono ancora aperte.</p></div>';
  if (!v.open) return `<div class="votebox"><p class="muted">Votazioni chiuse.</p>${mine ? `<p>Il tuo voto: <b>${esc(mine.title)}</b></p>` : ''}</div>`;
  if (!ME.user) return `<div class="votebox"><button class="btn" data-act="vote-login">VOTA QUESTO ALBUM</button><p class="muted">Accedi o registrati per votare.</p></div>`;
  if (!mine) return `<div class="votebox"><button class="btn" data-act="vote" data-id="${a.id}" data-t="${esc(a.title)}">VOTA QUESTO ALBUM</button></div>`;
  return `<div class="votebox"><button class="btn" disabled>HAI GIÀ VOTATO</button><div class="mine"><img src="${esc(mine.cover)}" alt=""><div><small>Il tuo album</small><br><b>${esc(mine.title)}</b><br>${esc(mine.artist)}</div></div>
${mine.id !== a.id ? `<button class="btn ghost" data-act="vote" data-id="${a.id}" data-t="${esc(a.title)}">MODIFICA IL MIO VOTO</button>` : '<small>Puoi cambiare scelta dalla pagina di un altro album, fino alla chiusura.</small>'}</div>`;
}
async function albumPage(id) {
  const a = await api('/albums/' + id), L = a.links || {};
  const links = [['apple', 'Apple Music'], ['spotify', 'Spotify'], ['musicbrainz', 'MusicBrainz']].filter(([k]) => /^https?:\/\//.test(L[k] || '')).map(([k, n]) => `<a href="${esc(L[k])}" target="_blank" rel="noopener noreferrer">${n}</a>`).join('');
  show(`<div class="wrap"><article class="detail"><img class="big" src="${esc(a.cover)}" alt="Copertina di ${esc(a.title)}"><div>
<h1 style="font-size:clamp(2rem,5vw,3.4rem)">${esc(a.title)}</h1><h2 class="muted">${esc(a.artist)}</h2>
<div class="facts"><div><small>Pubblicazione</small><b>${fmtD(a.release_date)}</b></div><div><small>Genere</small><b>${esc(a.genre || '–')}</b></div><div><small>Etichetta</small><b>${esc(a.label || '–')}</b></div>
<div><small>Voti</small><b>${a.votes} (${a.pct}%)</b></div><div><small>Posizione AOTY</small><b>${a.votes ? a.position + '°' : '–'}</b></div></div>
${voteBox(a)}${a.description ? `<p>${esc(a.description).replace(/\n/g, '<br>')}</p>` : ''}
<h3>Tracklist</h3>${a.tracklist.length ? `<ol class="tracks">${a.tracklist.map(t => `<li>${esc(t)}</li>`).join('')}</ol>` : '<p class="muted">Tracklist non disponibile.</p>'}
<div class="links">${links}</div></div></article></div>`);
}
const ranking = () => live('/ranking', r => show(`<div class="wrap"><section class="s"><h1 style="font-size:clamp(2rem,5vw,3.2rem)">AOTY RANKING</h1>
<p class="muted">${r.total} voti totali. Si aggiorna automaticamente.</p>
${r.rows.length ? `<div class="rlist">${r.rows.map(x => rrow(x, x.position <= 3 && x.votes > 0)).join('')}</div>` : '<p class="muted">Nessun album in classifica.</p>'}</section></div>`));
const winner = () => live('/winner', w => {
  if (w.phase === 'done') {
    const a = w.winner; show(`<section class="win"><p class="kick">AOTY 2026</p><h1>ALBUM OF THE YEAR</h1>
<a href="#/album/${a.id}" class="trophy" style="display:block"><img src="${esc(a.cover)}" alt="Copertina di ${esc(a.title)}"></a>
<h2>THE WINNER</h2><h3>${esc(a.title)}</h3><p class="meta"><b>${esc(a.artist)}</b><br>${a.votes} voti su ${w.total} (${a.pct}%)<br>Proclamato il ${fmtDT(w.proclaimedAt)}</p></section>`);
  } else if (w.phase === 'tie') show(`<div class="wait"><h1>PARITÀ AL PRIMO POSTO</h1><p class="lead">${w.tied.map(t => esc(t.title) + ' – ' + esc(t.artist)).join('<br>')}</p><p class="muted">Il vincitore sarà stabilito dall'amministratore secondo il regolamento di spareggio.</p></div>`);
  else if (w.phase === 'novotes') show('<div class="wait"><h1>Nessun voto espresso</h1><p class="muted">Le votazioni sono chiuse senza preferenze: non c\'è un vincitore.</p></div>');
  else show(`<div class="wait"><h1>THE WINNER</h1><p class="lead">Il vincitore AOTY 2026 sarà annunciato alla chiusura delle votazioni.</p><div class="stats" style="justify-content:center">${`<div>${cdBlock(w.voting)}</div>`}</div></div>`);
});

/* ---------- AUTENTICAZIONE E PROFILO ---------- */
const authForm = (title, name, fields, btn, extra = '') => show(`<form class="form" data-form="${name}" novalidate><h2>${title}</h2>${fields.map(([n, l, t, ac]) => `<label for="${n}">${l}</label><input id="${n}" name="${n}" type="${t}" autocomplete="${ac}" required>`).join('')}<button class="btn" type="submit">${btn}</button>${extra}</form>`);
const loginP = () => authForm('Accedi', 'login', [['email', 'Email', 'email', 'email'], ['password', 'Password', 'password', 'current-password']], 'Accedi', '<p><a href="#/forgot">Password dimenticata?</a> · <a href="#/register">Crea un account</a></p>');
const registerP = () => authForm('Crea il tuo account', 'register', [['name', 'Nome utente', 'text', 'username'], ['email', 'Email', 'email', 'email'], ['password', 'Password (min. 8 caratteri)', 'password', 'new-password']], 'Registrati', '<p>Hai già un account? <a href="#/login">Accedi</a></p>');
const forgotP = () => authForm('Recupera la password', 'forgot', [['email', 'Email', 'email', 'email']], 'Invia il link di recupero');
const resetP = t => { authForm('Nuova password', 'reset', [['password', 'Nuova password', 'password', 'new-password']], 'Salva password'); $('form').dataset.token = t; };
async function profile() {
  if (!ME.user) return location.hash = '#/login';
  const u = ME.user, v = ME.vote, open = ME.voting.open;
  show(`<div class="wrap"><section class="s"><h1 style="font-size:clamp(2rem,5vw,3rem)">${esc(u.name)}</h1>
<p class="muted">${esc(u.email)} – iscritto dal ${fmtDT(u.created_at)}</p>
<div class="panel"><h2>Il mio voto</h2>${v ? `<div class="mine"><img src="${esc(v.cover)}" alt=""><div><b>${esc(v.title)}</b><br>${esc(v.artist)}</div></div>${open ? '<a class="btn ghost sm" href="#/albums">MODIFICA IL MIO VOTO</a>' : '<small>Votazioni chiuse.</small>'}` : `<p class="muted">Non hai ancora votato.</p>${open ? '<a class="btn sm" href="#/albums">Scegli il tuo album</a>' : ''}`}</div>
<form class="panel" data-form="profile"><h2>Dati del profilo</h2><label for="n">Nome utente</label><input id="n" name="name" value="${esc(u.name)}" required><label for="e">Email</label><input id="e" name="email" type="email" value="${esc(u.email)}" required><p><button class="btn sm" type="submit">Salva</button></p></form>
<form class="panel" data-form="password"><h2>Cambia password</h2><label for="c">Password attuale</label><input id="c" name="currentPassword" type="password" autocomplete="current-password" required><label for="p">Nuova password</label><input id="p" name="newPassword" type="password" autocomplete="new-password" required><p><button class="btn sm" type="submit">Aggiorna</button></p></form>
<button class="btn ghost" data-act="logout">Esci</button></section></div>`);
}

/* ---------- DASHBOARD AMMINISTRATORE ---------- */
let pending = null;
const locIso = i => i ? new Date(Date.parse(i) - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : '';
async function adminP() {
  if (!isAdmin()) return show('<div class="wait"><h1>Accesso negato</h1><p class="muted">Area riservata agli amministratori.</p></div>');
  const d = await api('/admin/dashboard'), s = d.settings, st = d.stats; window.__albums = d.ranking.rows;
  show(`<div class="wrap"><section class="s"><h1 style="font-size:clamp(2rem,5vw,3rem)">Dashboard amministratore</h1>
<div class="stats" style="margin:0 0 28px"><div><b>${st.albums}</b><span>album</span></div><div><b>${st.users}</b><span>utenti</span></div><div><b>${st.votes}</b><span>voti</span></div><div><b>${st.top ? esc(st.top.title) : '–'}</b><span>album più votato${st.top ? ' (' + st.top.votes + ')' : ''}</span></div></div>
<form class="panel" data-form="voting"><h2>Votazioni: ${s.status === 'open' ? (s.open ? 'aperte' : 'scadute') : s.status === 'closed' ? 'chiuse' : 'non ancora aperte'}</h2>
<label for="ca">Data e ora di chiusura</label><input id="ca" name="closesAt" type="datetime-local" value="${locIso(s.closesAt)}">
<label for="tb">Regolamento di spareggio</label><textarea id="tb" name="tiebreak" rows="2">${esc(s.tiebreakRule || '')}</textarea>
<p class="row"><button class="btn sm" name="a" value="open">Apri votazioni</button><button class="btn ghost sm" name="a" value="close">Chiudi votazioni</button><button class="btn ghost sm" name="a" value="save">Salva impostazioni</button></p>
${d.tie.length ? `<p class="warn"><b>Parità al primo posto.</b> Applica lo spareggio scegliendo il vincitore:</p><div class="row">${d.tie.map(t => `<button type="button" class="btn sm" data-act="winner" data-id="${t.id}" data-t="${esc(t.title)}">${esc(t.title)}</button>`).join('')}</div>` : ''}</form>
<div class="panel"><h2>Aggiungi un album (verifica automatica)</h2><form data-form="verify"><div class="row"><div style="flex:1 1 200px"><label for="va">Artista</label><input id="va" name="artist" required></div><div style="flex:1 1 200px"><label for="vt">Titolo dell'album</label><input id="vt" name="title" required></div></div>
<label for="vd">Descrizione (facoltativa)</label><textarea id="vd" name="description" rows="2"></textarea><p><button class="btn sm" type="submit">Cerca e verifica</button></p></form><div id="preview"></div></div>
<div class="panel"><h2>Album pubblicati</h2><div class="scroll"><table><tr><th></th><th>Album</th><th>Data</th><th>Voti</th><th></th></tr>${d.ranking.rows.map(a => `<tr><td><img src="${esc(a.cover)}" width="44" height="44" alt=""></td><td><b>${esc(a.title)}</b><br><small>${esc(a.artist)}</small></td><td>${fmtD(a.release_date)}</td><td>${a.votes} (${a.pct}%)</td><td class="row"><button class="btn ghost sm" data-act="edit" data-id="${a.id}">Modifica</button><button class="btn danger sm" data-act="delalbum" data-id="${a.id}" data-t="${esc(a.title)}">Elimina</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nessun album.</td></tr>'}</table></div></div>
<div class="panel"><h2>Utenti</h2><div class="scroll"><table><tr><th>Nome</th><th>Email</th><th>Iscritto</th><th>Voto</th><th>Ruolo</th><th></th></tr>${d.users.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${fmtDT(u.created_at)}</td><td>${u.voted ? 'sì' : 'no'}</td><td>${u.role}</td><td class="row">${u.id === ME.user.id ? '' : `<button class="btn ghost sm" data-act="role" data-id="${u.id}" data-r="${u.role === 'admin' ? 'user' : 'admin'}">${u.role === 'admin' ? 'Rendi utente' : 'Rendi admin'}</button><button class="btn danger sm" data-act="deluser" data-id="${u.id}" data-t="${esc(u.email)}">Elimina</button>`}</td></tr>`).join('')}</table></div></div>
</section></div>`);
}
const previewHtml = v => {
  const a = v.album;
  return `<div class="pv">${a?.cover ? `<img src="${esc(a.cover)}" alt="Copertina recuperata">` : ''}<div>
${a ? `<b>${esc(a.title)}</b> – ${esc(a.artist)}<br>${a.release_date ? fmtD(a.release_date) : 'data non verificabile'} – ${esc(a.genre || 'genere n/d')}<br><small>${a.tracklist.length} tracce – ${esc(a.label || 'etichetta n/d')}</small><br>` : ''}
<small>Fonti: ${Object.entries(v.sources).map(([k, s]) => `${k}: ${s}`).join(' – ')}</small>
${v.problems.map(p => `<p class="bad">✕ ${esc(p)}</p>`).join('')}${v.warnings.map(p => `<p class="warn">! ${esc(p)}</p>`).join('')}
${v.ok ? '<p class="ok">✓ Verifica superata.</p><button class="btn sm" data-act="publish">Pubblica album</button>' : '<p class="bad"><b>Pubblicazione bloccata.</b></p>'}</div></div>`;
};

/* ---------- AZIONI E FORM ---------- */
const refresh = () => route();
const forms = {
  async login(d) { await api('/login', { body: d }); await loadMe(); location.hash = '#/profile'; },
  async register(d) { await api('/register', { body: d }); await loadMe(); location.hash = '#/profile'; },
  async forgot(d) { await api('/forgot', { body: d }); toast('Se l\'email è registrata, riceverai un link di recupero.'); },
  async reset(d, f) { await api('/reset', { body: { password: d.password, token: f.dataset.token } }); toast('Password aggiornata: ora puoi accedere.'); location.hash = '#/login'; },
  async profile(d) { await api('/me', { method: 'PATCH', body: d }); toast('Profilo aggiornato.'); refresh(); },
  async password(d) { await api('/me/password', { body: d }); toast('Password aggiornata.'); refresh(); },
  async verify(d) {
    pending = { artist: d.artist, title: d.title, description: d.description };
    $('#preview').innerHTML = '<p class="muted">Verifica in corso sulle banche dati…</p>';
    $('#preview').innerHTML = previewHtml(await api('/admin/verify', { body: pending }));
  },
  async voting(d, f, a) {
    const body = { action: a, tiebreakRule: d.tiebreak, closesAt: d.closesAt ? new Date(d.closesAt).toISOString() : null };
    await api('/admin/voting', { body }); toast('Impostazioni salvate.'); refresh();
  },
  async edit(d, f) {
    await api('/admin/albums/' + f.dataset.id, { method: 'PATCH', body: { genre: d.genre, label: d.label, description: d.description, tracklist: d.tracklist.split('\n') } });
    f.closest('.modal').remove(); toast('Album aggiornato.'); refresh();
  }
};
const acts = {
  'vote-login': () => { toast('Accedi per votare.'); location.hash = '#/login'; },
  async vote(b) {
    const changing = !!ME.vote;
    if (!await confirmBox(changing ? `Vuoi cambiare il tuo voto da <b>${esc(ME.vote.title)}</b> a <b>${esc(b.dataset.t)}</b>?` : `Confermi il tuo voto per <b>${esc(b.dataset.t)}</b>? Potrai modificarlo fino alla chiusura.`, changing ? 'Modifica voto' : 'Conferma voto')) return;
    await api('/vote', { body: { albumId: Number(b.dataset.id) } }); toast('Voto registrato.'); refresh();
  },
  async logout() { await api('/logout', { body: {} }); await loadMe(); location.hash = '#/'; },
  async publish(b) { b.disabled = true; await api('/admin/albums', { body: pending }); toast('Album pubblicato.'); pending = null; refresh(); },
  async delalbum(b) { if (await confirmBox(`Eliminare <b>${esc(b.dataset.t)}</b>? Verranno rimossi anche i suoi voti.`, 'Elimina')) { await api('/admin/albums/' + b.dataset.id, { method: 'DELETE' }); refresh(); } },
  async deluser(b) { if (await confirmBox(`Eliminare l'utente <b>${esc(b.dataset.t)}</b> e il suo voto?`, 'Elimina')) { await api('/admin/users/' + b.dataset.id, { method: 'DELETE' }); refresh(); } },
  async role(b) { await api(`/admin/users/${b.dataset.id}/role`, { body: { role: b.dataset.r } }); refresh(); },
  async winner(b) { if (await confirmBox(`Proclamare vincitore <b>${esc(b.dataset.t)}</b> come spareggio?`, 'Proclama')) { await api('/admin/winner', { body: { albumId: Number(b.dataset.id) } }); refresh(); } },
  async edit(b) {
    const a = await api('/albums/' + b.dataset.id), m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<form class="box" data-form="edit" data-id="${a.id}"><h2>${esc(a.title)}</h2><label for="eg">Genere</label><input id="eg" name="genre" value="${esc(a.genre)}"><label for="el">Etichetta</label><input id="el" name="label" value="${esc(a.label)}">
<label for="ed">Descrizione</label><textarea id="ed" name="description" rows="4">${esc(a.description)}</textarea><label for="et">Tracklist (una traccia per riga)</label><textarea id="et" name="tracklist" rows="6">${esc(a.tracklist.join('\n'))}</textarea>
<p class="row"><button class="btn" type="submit">Salva</button><button class="btn ghost" type="button" data-act="close">Annulla</button></p></form>`;
    document.body.append(m);
  },
  close: b => b.closest('.modal').remove()
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  try { await acts[b.dataset.act](b); } catch (x) { toast(x.message, 1); b.disabled = false; }
});
document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault();
  const btn = e.submitter || $('button[type=submit]', f); if (btn) btn.disabled = true;
  try { await forms[f.dataset.form](Object.fromEntries(new FormData(f)), f, e.submitter?.value); } catch (x) { toast(x.message, 1); } finally { if (btn) btn.disabled = false; }
});

/* ---------- ROUTER ---------- */
const routes = [[/^\/$/, home], [/^\/albums$/, albums], [/^\/album\/(\d+)$/, albumPage], [/^\/ranking$/, ranking], [/^\/winner$/, winner], [/^\/login$/, loginP], [/^\/register$/, registerP],
  [/^\/forgot$/, forgotP], [/^\/reset\/([a-f0-9]+)$/, resetP], [/^\/profile$/, profile], [/^\/admin$/, adminP]];
async function route() {
  timers.forEach(clearInterval); timers = [];
  const p = (location.hash || '#/').slice(1), r = routes.find(([re]) => re.test(p));
  try {
    await loadMe(); window.scrollTo(0, 0);
    if (r) await r[1](...p.match(r[0]).slice(1)); else show('<div class="wait"><h1>Pagina non trovata</h1><a class="btn" href="#/">Torna alla home</a></div>');
  } catch (e) { show(`<div class="wait"><h1>Qualcosa non ha funzionato</h1><p class="muted">${esc(e.message)}</p></div>`); }
}
addEventListener('hashchange', route); route();
