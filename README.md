# ALBUM AWARDS 2026 – AOTY

Sito completo: Node.js + Express + SQLite (file `aoty.db`, creato al primo avvio).

## Avvio
1. `npm install` (Node 18 o superiore)
2. `cp .env.example .env` e compila almeno `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
3. `npm start` → http://localhost:3000 e accedi con le credenziali admin.

## Chiavi e configurazione (.env)
| Variabile | Obbligatoria | Uso |
|---|---|---|
| SESSION_SECRET | sì | firma dei cookie di sessione (min. 24 caratteri) |
| ADMIN_EMAIL / ADMIN_PASSWORD | al primo avvio | crea l'account amministratore |
| BASE_URL | in produzione | link di recupero password |
| CONTACT_EMAIL | consigliata | richiesto da MusicBrainz nello User-Agent |
| SPOTIFY_CLIENT_ID / SECRET | no | abilita la verifica anche su Spotify |
| SMTP_URL, MAIL_FROM | no | invio email di recupero password (altrimenti il link appare nella console del server) |

MusicBrainz e iTunes non richiedono chiavi.

## Flusso
1. Admin → "Aggiungi un album": inserisci artista e titolo → "Cerca e verifica".
2. Il server interroga iTunes, MusicBrainz (e Spotify), confronta titolo/artista, controlla che la data sia nel 2026 e già passata, recupera copertina e tracklist, blocca i duplicati.
3. Solo se la verifica è positiva compare "Pubblica album"; il server riesegue la verifica al momento della pubblicazione.
4. Admin → "Apri votazioni" (con data di chiusura opzionale). Alla scadenza il sito chiude da solo e proclama il vincitore; in caso di parità lo segnala e l'admin sceglie con lo spareggio.

## Sicurezza
Password con bcrypt, sessione JWT in cookie httpOnly/SameSite=Strict, ruoli verificati sul server a ogni richiesta, voto con vincolo UNIQUE su `votes.user_id` (upsert atomico), rate limit sull'autenticazione, query parametrizzate, output HTML escapato, CSP restrittiva. In produzione usa HTTPS (`NODE_ENV=production`) e fai backup di `aoty.db`.

## Note
- L'hosting deve consentire un processo Node persistente e un disco scrivibile (VPS, Render, Railway, Fly.io con volume).
- Le copertine sono collegate dai CDN ufficiali (Apple/Spotify/Cover Art Archive), mai generate.
