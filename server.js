'use strict';

const path = require('path');
const http = require('http');
const os = require('os');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const Store = require('./lib/store');
const { startTunnel } = require('./lib/tunnel');
const Auth = require('./lib/auth');
const { permission, courtPins } = Auth;
const { createTournament, updateSetup, applyAction, standings, groupStandings, placings, isStarted, migrate, setTieOrder } = require('./lib/bracket');

const PORT = Number(process.env.PORT) || 3000;
// Online mode (public link for guests on any network) is on unless --offline or OFFLINE=1.
// Hosted on a website (e.g. Render): it already has a public https address, so no tunnel.
const HOSTED_URL = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || null;
const ONLINE = !HOSTED_URL && !process.argv.includes('--offline') && !process.env.OFFLINE;
let publicUrl = HOSTED_URL;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json');

// Online: save to Firebase Firestore when a service-account key is provided.
let backend = null;
if (process.env.FIREBASE_SERVICE_ACCOUNT) {
  try {
    backend = require('./lib/firestore').firestoreBackend(process.env.FIREBASE_SERVICE_ACCOUNT);
  } catch (e) {
    console.error('Firebase setup problem:', e.message);
    process.exit(1);
  }
}
const store = new Store(DATA_FILE, { backend });
const auth = new Auth(store);
const app = express();
const server = http.createServer(app);
// Live updates are compressed (permessage-deflate): free hosting counts every byte sent.
// Only messages over 1 KB are compressed (full data and end-of-game updates with tables):
// tiny score-tap updates are cheaper to send as they are, which keeps the small free server
// fast with hundreds of viewers.
const io = new Server(server, { perMessageDeflate: { threshold: 1024 } });

const bearer = (req) => (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
const authed = (req) => auth.isAdmin(bearer(req));

// Court PINs are private: never sent to viewers.
function publicView(t) {
  const { courtPins: _hidden, ...rest } = t;
  return rest;
}

// What each viewer last received, per tournament, so updates only carry what changed.
// v is a version number: a viewer that misses one asks for the full data again.
const sent = new Map(); // tournamentId -> { v, rest, matches: Map(id -> json), extras: {key: json}, summary }

function remember(t) {
  const { matches, ...rest } = publicView(t);
  const c = sent.get(t.id) || { v: 0 };
  c.v++;
  c.rest = JSON.stringify(rest);
  c.matches = new Map(matches.map((m) => [m.id, JSON.stringify(m)]));
  c.extras = {};
  sent.set(t.id, c);
  return c;
}

function payload(t) {
  const c = sent.get(t.id) || remember(t);
  return {
    v: c.v,
    tournament: publicView(t),
    standings: standings(t),
    groups: groupStandings(t),
    placings: placings(t),
    started: isStarted(t),
    serverNow: Date.now(),
  };
}

function broadcast(t, { full = false } = {}) {
  const c = sent.get(t.id);
  const { matches, ...rest } = publicView(t);
  const sameShape = c && c.rest === JSON.stringify(rest) && c.matches.size === matches.length && matches.every((m) => c.matches.has(m.id));
  if (full || !sameShape) {
    // Settings or teams changed (or first time): send everything.
    remember(t);
    io.to(t.id).emit('state', payload(t));
  } else {
    // Usual case (a score, the clock, a result): send only the games that changed,
    // plus the small tables if they changed.
    c.v++;
    const patch = { tid: t.id, v: c.v, matches: [], serverNow: Date.now() };
    for (const m of matches) {
      const json = JSON.stringify(m);
      if (c.matches.get(m.id) !== json) {
        patch.matches.push(m);
        c.matches.set(m.id, json);
      }
    }
    const extras = { standings: standings(t), groups: groupStandings(t), placings: placings(t), started: isStarted(t) };
    for (const [k, val] of Object.entries(extras)) {
      const json = JSON.stringify(val);
      if (c.extras[k] !== json) {
        patch[k] = val;
        c.extras[k] = json;
      }
    }
    io.to(t.id).emit('patch', patch);
  }
  // Only tell the home pages when a tournament's summary actually changed.
  const sum = JSON.stringify(summary(t));
  if (!c || c.summary !== sum) {
    io.emit('list-changed');
    sent.get(t.id).summary = sum;
  }
}

function summary(t) {
  return {
    id: t.id,
    name: t.name,
    format: t.format,
    teams: t.teams.length,
    durationSec: t.durationSec,
    courts: t.courts || 1,
    live: t.matches.filter((m) => m.status === 'live').length,
    done: t.matches.filter((m) => m.status === 'done').length,
    total: t.matches.filter((m) => m.status !== 'bye').length,
    createdAt: t.createdAt,
  };
}

app.use(require('compression')()); // gzip pages, scripts and data for first visits
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const page = (f) => (req, res) => res.sendFile(path.join(__dirname, 'public', f));
app.get('/t/:id', page('display.html'));
app.get('/t/:id/score', page('score.html'));
app.get('/t/:id/manage', page('manage.html'));
app.get('/t/:id/print', page('print.html'));
app.get('/admins', page('admins.html'));

app.get('/api/tournaments', (req, res) => res.json(store.list().map(summary)));

app.get('/api/tournaments/:id', (req, res) => {
  const t = store.get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  res.json(payload(t));
});

// Behind a hosting provider's proxy, trust its X-Forwarded-For so each visitor's own address
// is used for the wrong-password lockout (otherwise everyone would share one address).
app.set('trust proxy', HOSTED_URL || process.env.TRUST_PROXY ? 1 : 'loopback');

app.post('/api/login', async (req, res) => {
  const b = req.body || {};
  const r = await auth.login(b.id, b.password, req.ip);
  res.status(r.ok ? 200 : 401).json(r);
});
app.post('/api/logout', (req, res) => {
  auth.logout(bearer(req));
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => {
  const s = auth.session(bearer(req));
  res.json(s ? { ok: true, ...s } : { ok: false });
});

// Owners (IZWAN, PNCADMIN) manage the other organiser accounts.
const owner = (req, res) => {
  if (auth.isOwner(bearer(req))) return true;
  res.status(auth.isAdmin(bearer(req)) ? 403 : 401).json({ error: auth.isAdmin(bearer(req)) ? 'Only IZWAN or PNCADMIN can manage admins' : 'Please sign in' });
  return false;
};
app.get('/api/admins', (req, res) => {
  if (owner(req, res)) res.json({ admins: auth.listAdmins() });
});
app.post('/api/admins', async (req, res) => {
  if (!owner(req, res)) return;
  try {
    const id = await auth.addAdmin((req.body || {}).id, (req.body || {}).password, auth.session(bearer(req)).who || 'owner');
    res.status(201).json({ ok: true, id, admins: auth.listAdmins() });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
app.put('/api/admins/:id/password', async (req, res) => {
  if (!owner(req, res)) return;
  try {
    await auth.resetPassword(req.params.id, (req.body || {}).password);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
app.delete('/api/admins/:id', (req, res) => {
  if (!owner(req, res)) return;
  try {
    auth.removeAdmin(req.params.id);
    res.json({ ok: true, admins: auth.listAdmins() });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/tournaments/:id/court-login', (req, res) => {
  const t = store.get(req.params.id);
  if (!t) return res.status(404).json({ ok: false, error: 'Tournament not found' });
  const r = auth.loginCourt(t, req.body && req.body.pin, req.ip);
  res.status(r.ok ? 200 : 401).json(r);
});

app.get('/api/tournaments/:id/pins', (req, res) => {
  if (!authed(req)) return res.status(401).json({ error: 'Please sign in' });
  const t = store.get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  res.json({ pins: courtPins(t) });
});

app.put('/api/tournaments/:id/pins', (req, res) => {
  if (!authed(req)) return res.status(401).json({ error: 'Please sign in' });
  const t = store.get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  const next = Object.fromEntries(courtPins(t).map((c) => [c.court, c.pin]));
  const changed = [];
  for (const [court, pin] of Object.entries((req.body && req.body.pins) || {})) {
    const p = String(pin).trim();
    if (!(court in next)) return res.status(400).json({ error: `No court ${court}` });
    if (!/^\d{4,8}$/.test(p)) return res.status(400).json({ error: 'PINs must be 4 to 8 digits' });
    if (next[court] !== p) changed.push(Number(court));
    next[court] = p;
  }
  if (new Set(Object.values(next)).size !== Object.keys(next).length) return res.status(400).json({ error: 'Each court needs a different PIN' });
  t.courtPins = next;
  store.save();
  if (changed.length) auth.revokeCourt(t.id, changed); // old PIN stops working straight away
  res.json({ pins: courtPins(t) });
});

app.post('/api/tournaments', (req, res) => {
  if (!authed(req)) return res.status(401).json({ error: 'Please sign in' });
  try {
    const b = req.body || {};
    const t = createTournament({
      name: b.name,
      format: b.format,
      teamNames: Array.isArray(b.teams) ? b.teams : String(b.teams || '').split('\n'),
      durationSec: b.durationSec,
      randomize: !!b.randomize,
      courts: b.courts,
      startTime: b.startTime,
      breakMin: b.breakMin,
      groups: b.groups,
      advance: b.advance,
      thirdPlace: b.thirdPlace,
      fifthPlace: b.fifthPlace,
      grandFinalReset: b.grandFinalReset,
    });
    t.courtPins = Object.fromEntries(courtPins(t).map((c) => [c.court, c.pin]));
    store.put(t);
    io.emit('list-changed');
    res.status(201).json({ id: t.id });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Organiser: change settings and participants (see updateSetup for what is allowed once started).
app.put('/api/tournaments/:id/setup', (req, res) => {
  if (!authed(req)) return res.status(401).json({ error: 'Please sign in' });
  const t = store.get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  const before = JSON.stringify(t);
  try {
    const b = req.body || {};
    const r = updateSetup(t, {
      name: b.name, format: b.format, durationSec: b.durationSec, courts: b.courts, startTime: b.startTime,
      breakMin: b.breakMin, groups: b.groups, advance: b.advance, thirdPlace: b.thirdPlace, fifthPlace: b.fifthPlace,
      grandFinalReset: b.grandFinalReset,
      teams: Array.isArray(b.teams) ? b.teams : undefined,
    });
    // Keep a PIN for every court (new courts get the default 1111 / 2222 / ... pattern).
    t.courtPins = Object.fromEntries(courtPins(t).map((c) => [c.court, c.pin]));
    store.save();
    broadcast(t);
    res.json({ ok: true, rebuilt: r.rebuilt });
  } catch (e) {
    Object.assign(t, JSON.parse(before)); // leave the tournament exactly as it was
    res.status(400).json({ error: e.message });
  }
});

// Organiser: order for teams level on everything (key = group index, or 'all' for a round robin).
app.put('/api/tournaments/:id/tie-order', (req, res) => {
  if (!authed(req)) return res.status(401).json({ error: 'Please sign in' });
  const t = store.get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Not found' });
  try {
    setTieOrder(t, String((req.body || {}).key), (req.body || {}).order);
    store.save();
    broadcast(t);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/tournaments/:id', (req, res) => {
  if (!authed(req)) return res.status(401).json({ error: 'Please sign in' });
  if (!store.get(req.params.id)) return res.status(404).json({ error: 'Not found' });
  store.remove(req.params.id);
  sent.delete(req.params.id);
  auth.revokeCourt(req.params.id);
  io.to(req.params.id).emit('deleted');
  io.emit('list-changed');
  res.json({ ok: true });
});

app.get('/api/qr', async (req, res) => {
  const url = String(req.query.url || '').slice(0, 500);
  if (!/^https?:\/\//.test(url)) return res.status(400).end();
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#000', light: '#fff' } });
  res.type('image/svg+xml').send(svg);
});

// LAN addresses so the display page can show a QR code phones can actually reach.
app.get('/api/info', (req, res) => {
  const addrs = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) addrs.push(`http://${a.address}:${PORT}`);
  }
  res.json({ lan: addrs, public: publicUrl });
});

io.on('connection', (socket) => {
  socket.on('time', (cb) => typeof cb === 'function' && cb(Date.now()));

  socket.on('join', (id) => {
    if (typeof id !== 'string') return;
    for (const room of socket.rooms) if (room !== socket.id) socket.leave(room);
    const t = store.get(id);
    if (!t) return socket.emit('deleted');
    socket.join(id);
    socket.emit('state', payload(t));
  });

  socket.on('action', (msg, cb) => {
    const reply = typeof cb === 'function' ? cb : () => {};
    if (!msg || typeof msg !== 'object') return reply({ ok: false, error: 'Bad request' });
    const t = store.get(msg.tournamentId);
    if (!t) return reply({ ok: false, error: 'Tournament not found' });
    const session = auth.session(msg.token);
    const denied = permission(session, t, msg.type, msg.payload || {});
    if (denied) return reply({ ok: false, error: denied, auth: !session });
    const m = t.matches.find((x) => x.id === (msg.payload || {}).matchId);
    const wasRunning = !!(m && m.timer.startedAt);
    try {
      applyAction(t, msg.type, msg.payload || {});
    } catch (e) {
      return reply({ ok: false, error: e.message });
    }
    store.save();
    broadcast(t);
    // Referee whistle on the big screen: start (1), pause (2), finish (long + short).
    let whistle = null;
    if (msg.type === 'timerStart' && !wasRunning) whistle = 'start';
    else if (msg.type === 'timerPause' && wasRunning) whistle = 'pause';
    else if (msg.type === 'finish') whistle = 'finish';
    if (whistle) io.to(t.id).emit('whistle', { kind: whistle, matchId: m.id, court: m.court, from: socket.id });
    reply({ ok: true, whistle });
  });
});

let tunnel = null;
async function shutdown() {
  if (tunnel) tunnel.stop();
  try {
    await store.close(); // finish saving (important on hosts that stop the app when idle)
  } catch (e) {
    console.error('Could not save before stopping:', e.message);
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

store.ready.then(() => {
  store.list().forEach(migrate); // upgrade tournaments saved by older versions
  server.listen(PORT, '0.0.0.0', started);
}).catch((e) => {
  console.error('Could not load data from Firebase. Check FIREBASE_SERVICE_ACCOUNT and that Firestore is created.', e.message);
  process.exit(1);
});

function started() {
  console.log(`PNC RoboArena running on http://localhost:${PORT}`);
  console.log(`  Saving data in: ${store.kind === 'file' ? DATA_FILE : store.kind}`);
  if (HOSTED_URL) {
    console.log(`  Online at ${HOSTED_URL}`);
    if (store.kind === 'file') console.log('  WARNING: no FIREBASE_SERVICE_ACCOUNT set. On free hosting, tournaments are lost when the app restarts or sleeps.');
  }
  if (!HOSTED_URL) {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  On your phone (same Wi-Fi): http://${a.address}:${PORT}`);
    }
  }
  console.log(`  Organiser: sign in as ${auth.id}. Court scorers: PIN 1111 for Court 1, 2222 for Court 2, ...`);
  if (HOSTED_URL) return;
  if (!ONLINE) return console.log('  Offline mode: only devices on the same Wi-Fi can connect.');
  console.log('  Creating online link for guests on any network...');
  startTunnel(PORT, (url) => {
    publicUrl = url;
    io.emit('info', { public: url });
    console.log('');
    console.log(`  ONLINE LINK (works on mobile data, anywhere): ${url}`);
    console.log('  The QR code on the live display now uses this link.');
    console.log('');
  }, () => {
    publicUrl = null;
    io.emit('info', { public: null });
  }).then((t) => (tunnel = t)).catch((e) => console.log('  Could not create online link:', e.message, '- Wi-Fi only for now.'));
}
