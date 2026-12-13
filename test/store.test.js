'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Store = require('../lib/store');
const { fromFirestore, parseServiceAccount } = require('../lib/firestore');

// Minimal in-memory stand-in for Firestore (only the calls the backend uses).
function fakeFirestore() {
  const cols = new Map();
  const log = [];
  const col = (name) => {
    if (!cols.has(name)) cols.set(name, new Map());
    return cols.get(name);
  };
  const ref = (name, id) => ({ name, id, get: async () => ({ exists: col(name).has(id), data: () => ({ ...col(name).get(id) }) }) });
  const db = {
    collection: (name) => ({
      get: async () => ({ docs: [...col(name)].map(([id, v]) => ({ id, data: () => ({ ...v }) })) }),
      doc: (id) => ref(name, id),
    }),
    batch: () => {
      const ops = [];
      return {
        set: (r, data) => ops.push(() => { log.push(['set', r.name, r.id]); col(r.name).set(r.id, { ...data }); }),
        delete: (r) => ops.push(() => { log.push(['delete', r.name, r.id]); col(r.name).delete(r.id); }),
        commit: async () => ops.forEach((op) => op()),
      };
    },
  };
  return { db, log };
}

test('Firestore store: saves, only rewrites what changed, deletes, and reloads', async () => {
  const f = fakeFirestore();
  const s = new Store('/nonexistent', { backend: fromFirestore(f.db) });
  await s.ready;
  assert.strictEqual(s.kind, 'Firebase Firestore');
  s.put({ id: 't1', name: 'Cup', createdAt: 1, matches: [] });
  s.put({ id: 't2', name: 'League', createdAt: 2, matches: [] });
  s.data.sessions.abc = { role: 'admin', exp: 9e15 };
  await s.flush();
  assert.deepStrictEqual(f.log.filter((x) => x[1] === 'tournaments').map((x) => x[2]).sort(), ['t1', 't2']);
  assert.ok(f.log.some((x) => x[1] === 'meta' && x[2] === 'sessions'));

  f.log.length = 0;
  s.get('t1').name = 'Cup 2026';
  await s.flush();
  assert.deepStrictEqual(f.log, [['set', 'tournaments', 't1']], 'only the changed tournament is written');

  f.log.length = 0;
  await s.flush();
  assert.deepStrictEqual(f.log, [], 'nothing changed, nothing written');

  s.remove('t2');
  await s.flush();
  assert.deepStrictEqual(f.log, [['delete', 'tournaments', 't2']]);

  // A fresh start (e.g. after the free host slept) reads everything back.
  const s2 = new Store('/nonexistent', { backend: fromFirestore(f.db) });
  await s2.ready;
  assert.deepStrictEqual(s2.list().map((t) => t.name), ['Cup 2026']);
  assert.ok(s2.data.sessions.abc, 'sign-ins survive a restart');
});

test('Firestore store: big saves are split into batches of at most 450', async () => {
  const f = fakeFirestore();
  let commits = 0;
  const realBatch = f.db.batch;
  f.db.batch = () => { const b = realBatch(); const c = b.commit; b.commit = async () => { commits++; return c(); }; return b; };
  const s = new Store('/nonexistent', { backend: fromFirestore(f.db) });
  await s.ready;
  for (let i = 0; i < 1000; i++) s.data.tournaments['t' + i] = { id: 't' + i, createdAt: i };
  await s.flush();
  assert.strictEqual(commits, 3);
});

test('Firebase key: accepts the JSON file or base64 of it, rejects junk', () => {
  const key = { project_id: 'pnc', client_email: 'a@pnc.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nX\n-----END PRIVATE KEY-----\n' };
  assert.strictEqual(parseServiceAccount(JSON.stringify(key)).project_id, 'pnc');
  assert.strictEqual(parseServiceAccount(Buffer.from(JSON.stringify(key)).toString('base64')).project_id, 'pnc');
  assert.throws(() => parseServiceAccount('hello'), /not valid JSON/);
  assert.throws(() => parseServiceAccount('{"project_id":"x"}'), /missing/);
});

test('file store still works when no database is set', async () => {
  const os = require('os');
  const path = require('path');
  const file = path.join(os.tmpdir(), `pnc-store-${process.pid}.json`);
  const s = new Store(file);
  await s.ready;
  s.put({ id: 'x', name: 'Local', createdAt: 1 });
  await s.flush();
  const s2 = new Store(file);
  assert.strictEqual(s2.get('x').name, 'Local');
  require('fs').unlinkSync(file);
});

test('constant taps never postpone saving by more than about two seconds', async () => {
  const f = fakeFirestore();
  const s = new Store('/nonexistent', { backend: fromFirestore(f.db) });
  await s.ready;
  s.put({ id: 't1', name: 'Busy', createdAt: 1, n: 0 });
  const start = Date.now();
  // A tap every 100 ms for 2.5 seconds.
  while (Date.now() - start < 2500) {
    s.get('t1').n++;
    s.save();
    await new Promise((r) => setTimeout(r, 100));
  }
  await s.saving;
  const writes = f.log.filter((x) => x[1] === 'tournaments').length;
  assert.ok(writes >= 1 && writes <= 3, `expected 1-3 grouped saves in 2.5 s, got ${writes}`);
});

test('added admins survive a restart (Firestore)', async () => {
  const f = fakeFirestore();
  const s = new Store('/nonexistent', { backend: fromFirestore(f.db) });
  await s.ready;
  s.data.admins.push({ id: 'HELPER', salt: 'x', hash: 'y' });
  s.save();
  await s.flush();
  assert.ok(f.log.some((x) => x[1] === 'meta' && x[2] === 'admins'));
  const s2 = new Store('/nonexistent', { backend: fromFirestore(f.db) });
  await s2.ready;
  assert.deepStrictEqual(s2.data.admins.map((a) => a.id), ['HELPER']);
});
