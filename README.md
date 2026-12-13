# PNC RoboArena: live tournament brackets

A lightweight tournament bracket system, inspired by [evroon/bracket](https://github.com/evroon/bracket), built for running events on the day:

- **Phone scoring, live:** organisers open the scoring page on their phones and tap big **+1 / +2 / +3 / −1** buttons. Every screen updates instantly over WebSockets.
- **Match time limits:** each match has a countdown clock (start, pause, ±10s, ±1m, reset). It turns amber in the last 30 seconds and flashes red with overtime (`+0:12`) when time is up. Phones vibrate when the clock hits zero.
- **Big-screen display:** put `/t/<id>` on a TV or projector. It shows live matches with large scores and timers, plus the full bracket or league table. It has a **QR code** button so scorers can join from their phones.
- **Formats:** single elimination (knockout, automatic byes and seeding), round robin (league table: 3 points for a win, 1 for a draw, ranked by points, then score difference, then points scored), **double elimination** (winners and losers brackets: two losses and you're out; the grand final has an optional bracket reset if the losers-bracket team wins it), and **groups then knockout** (round-robin groups; each group plays on its own court, Group A on Court 1, Group B on Court 2, and so on; the top teams of each group then fill the knockout bracket automatically, and the knockout uses all courts).
- **Placement games:** optional 3rd place match (semi-final losers) and 5th place playoff (quarter-final losers play two games, the winners play for 5th). The Results tab shows final placings.
- **Manage tab (organiser):** add, rename, remove and reorder participants, shuffle, swap bracket positions or move teams between groups by tapping (or dragging), and change all settings. Everything is editable until the first match starts; then teams and format lock and only renames, the name and the time limit can change.
- Winners advance automatically. A finished match can be reopened to fix a mistake, as long as the next match hasn't started.
- **Only the organiser can edit:** creating, scoring and deleting require signing in with the organiser ID and password. Everyone else gets view-only pages.
- **Court scorers:** each court has its own PIN (Court 1 = `1111`, Court 2 = `2222`, and so on). Several scorers can enter scores at the same time, but each one can only score and run the clock for matches on their own court.
- **Courts & schedule:** set the number of courts, a start time and a break, and matches are given a court and start time automatically. You can change them per match.
- **Online link for guests:** `npm start` also creates a free public link (Cloudflare quick tunnel, no account needed), so the QR code works on mobile data and any network, not just your Wi-Fi.
- **Group tables explain the ranking:** each table shows the aggregate (total points scored–conceded) and, when teams are level on points, highlights what separated them and says why. Ranking: points → score difference → total points scored → head-to-head → organiser decision. Teams level on everything are flagged **TIE**; the organiser sets their order in **Manage → Tie-breaks** after a play-off or draw.
- **Colour-coded stages:** every match shows a big coloured label (Group = teal, Quarterfinal = orange, Semifinal = pink, Final = gold, placement games = purple, losers bracket = red). Scorers get a warning before starting a knockout game while group games are still unfinished.
- **Referee whistle:** one whistle when the clock starts, two when it's paused, and a long + short whistle when a match finishes. It plays on the scorer's phone and on the live display.
- Neon esports-style interface that works on a TV, a laptop and a phone.

## Run it

Requires Node.js 22+.

```bash
npm install
```

```bash
npm start
```

The server prints its addresses:

```
Tournament server running on http://localhost:3000
  On your phone (same Wi-Fi): http://192.168.1.23:3000
  Sign in as IZWAN to edit scores.
```

1. Open `http://localhost:3000` on the laptop, create a tournament (teams one per line, time limit per match).
2. Open the **📺 Display** page on the TV/projector.
3. Spectators scan the QR code on the display to follow live results on their phones (same Wi-Fi).
4. On your phone, open the tournament's **Score** page and tap the 🔒 lock to sign in. You stay signed in on that phone for 30 days.
5. Pick a match → **▶ Start** the clock → tap points → **✅ Finish match**.

## Online link (guests on any network)

When the laptop has internet, `npm start` prints an extra line:

```
  ONLINE LINK (works on mobile data, anywhere): https://some-random-words.trycloudflare.com
```

The QR code on the live display switches to this link automatically (it says "Works on any network" under it). Scorers can use it too. The link changes every time you start the server, so always scan the QR code shown on the display. Keep the laptop running and online during the event, because the link goes through it.

If there's no internet at the venue, the app still works over Wi-Fi as before. To skip the online link, run `npm run offline`.

## Whistle sound

| Button pressed | Whistle |
|---|---|
| ▶ Start | one blast |
| ⏸ Pause | two short blasts |
| ✅ Finish | one long blast + one short blast |

On the live display, tap the yellow "Tap here to turn on the whistle sound" bar once, because browsers block sound until someone taps the page. Use the 🔊 button on the display or the scorer's phone to mute or unmute.

## Admins

`IZWAN` and `PNCADMIN` are **owner** accounts. When signed in as either, the home page shows an
**Admins** link (`/admins`) where they can add organiser accounts (ID + password), give an admin a
new password, or delete an admin (which signs them out immediately). Added admins can do everything
an organiser can (tournaments, scores, settings) but cannot manage admins. Owner accounts cannot be
deleted. Passwords are stored only as salted hashes, in the data file or Firebase.

## Court scorer PINs

| Court | Default PIN |
|-------|-------------|
| Court 1 | `1111` |
| Court 2 | `2222` |
| Court 3 | `3333` |
| Court N | the court number written 4 times (Court 10 = `10101010`) |

Scorers open the **Score** page, tap the 🔒 lock, choose **Court scorer** and type their PIN. They can score, run the timer, finish and reopen matches on their court only. They can't move matches, create or delete tournaments, or touch other courts.

The organiser can change any court's PIN under **Court scorer PINs** on the Score page. Changing a PIN signs that court's scorer out straight away. Because the default PINs follow an easy pattern, change them if spectators might guess them. Scorer sign-ins last 24 hours.

## Organiser sign-in

There are two organiser accounts, `IZWAN` and `PNCADMIN`, each with its own password and full access. The password is not stored in the code; only a salted scrypt hash of it is (`lib/auth.js`). After 5 wrong attempts, that device is locked out for 5 minutes. To change one account's password, set `ADMIN_ID` (that account's ID) and `ADMIN_PASSWORD` when starting the server; a new ID adds an extra account.

For scoring over mobile data instead of Wi-Fi, deploy the app to any Node host (Render, Railway, Fly.io, a VPS). Use HTTPS there so the password isn't sent in the clear.

## Put it online for free (no laptop needed)

Uses two free services: **Render** (runs the app) and **Firebase Firestore** (saves tournaments).
Render's free plan wipes local files when the app sleeps, so the database is required there.

1. **Firebase** (console.firebase.google.com): *Add project* (the free Spark plan is the default).
   - *Build → Firestore Database → Create database*: Standard edition, location
     `asia-southeast1 (Singapore)`, **production mode** (browsers get no direct access; only the app's server can read and write).
   - *Project settings (gear) → Service accounts → Generate new private key*. A `.json` file downloads.
     **Keep it secret and never upload it to GitHub.**
2. **Render** (render.com): sign in with GitHub, choose **New → Blueprint**, pick this repository.
   Render reads `render.yaml`. Open the downloaded key file in Notepad, copy **everything**, and paste
   it as `FIREBASE_SERVICE_ACCOUNT`. Create.
3. Open the `https://...onrender.com` address Render gives you. The QR code uses it automatically.

Free plan notes: the app sleeps after 15 minutes with no visitors and takes about a minute to wake,
so open it a few minutes before the event. While any page (TV, scorer phone) is open it stays awake.
Firestore's free quota (20,000 saves and 50,000 reads a day) is far more than an event needs.
Every push to `main` on GitHub redeploys it automatically.

## Big events

Load-tested with a 703-game league, 200 viewers and scorers playing full games:
viewers get only the games that changed (compressed), all 200 screens update within about
0.05 s, and a whole event uses roughly 0.5 GB of traffic (Render's free plan allows 5 GB a
month). Firestore saves are grouped every 2 seconds. Scorer phones list the next 20 games
(with "Show all"), and score taps redraw only the changed game.

## Settings (environment variables)

| Variable    | Default         | Meaning                                    |
|-------------|-----------------|--------------------------------------------|
| `ADMIN_ID`  | (none)          | Account to change or add (with `ADMIN_PASSWORD`) |
| `ADMIN_PASSWORD` | (none)     | Password for `ADMIN_ID`                    |
| `PORT`      | `3000`          | HTTP port                                  |
| `DATA_FILE` | `data/db.json`  | Where tournaments are saved (laptop)       |
| `FIREBASE_SERVICE_ACCOUNT` | (none) | Firebase key file contents: save tournaments in Firestore (needed for free online hosting) |
| `PUBLIC_URL` | (none)         | The app's public web address, if hosted somewhere other than Render |

## Pages

| URL              | For                                     |
|------------------|-----------------------------------------|
| `/`              | List, create, delete tournaments        |
| `/t/<id>`        | Big-screen bracket / standings + timers |
| `/t/<id>/score`  | Phone scoring                           |
| `/admins`        | Owners: add, reset and delete admin accounts |
| `/t/<id>/print`  | Printable schedule: all courts, or one page per court, with optional blank score boxes |
| `/t/<id>/manage` | Organiser: participants, positions, groups, settings, court PINs |

## Development

```bash
npm test
```

- `lib/bracket.js`: bracket generation, scoring, timers, advancement, standings (pure functions, unit tested)
- `lib/auth.js`: organiser sign-in, sessions, lockout
- `lib/store.js`: JSON-file persistence
- `server.js`: Express + Socket.IO server
- `public/`: plain HTML/JS front end (no build step)
