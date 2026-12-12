'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Store = require('../lib/store');

// Minimal in-memory stand-in for a MongoDB client (only the calls the store uses).
function fakeMongo() {
  const dbs = new Map();
  const log = [];
  const coll = (name) => {
    if (!dbs.has(name)) dbs.set(name, new Map());
    const docs = dbs.get(name);
    return {
      find: () => ({ toArray: async () => [...docs.values()].map((d) => ({ ...d })) }),
      findOne: async (q) => (docs.has(q._id) ? { ...docs.get(q._id) } : null),
      replaceOne: async (q, doc) => { log.push(['replace', name, q._id]); docs.set(q._id, { ...doc }); },
      bulkWrite: async (ops) => { for (const o of ops) { const r = o.replaceOne; log.push(['replace', name, r.filter._id]); docs.set(r.filter._id, { ...r.replacement }); } },
      deleteMany: async (q) => { for (const id of q._id.$in) { log.push(['delete', name, id]); docs.delete(id); } },
    };
  };
  return { log, client: { db: () => ({ collection: coll }), close: async () => {} } };
}

test('database store: saves, only rewrites what changed, deletes, and reloads', async () => {
  const m = fakeMongo();
  const s = new Store('/nonexistent', { mongoClient: m.client });
  await s.ready;
  assert.strictEqual(s.kind, 'database');
  s.put({ id: 't1', name: 'Cup', createdAt: 1, matches: [] });
  s.put({ id: 't2', name: 'League', createdAt: 2, matches: [] });
  s.data.sessions.abc = { role: 'admin', exp: 9e15 };
  await s.flush();
  assert.deepStrictEqual(m.log.filter((x) => x[1] === 'tournaments').map((x) => x[2]).sort(), ['t1', 't2']);

  m.log.length = 0;
  s.get('t1').name = 'Cup 2026';
  await s.flush();
  assert.deepStrictEqual(m.log, [['replace', 'tournaments', 't1']], 'only the changed tournament is written');

  m.log.length = 0;
  s.remove('t2');
  await s.flush();
  assert.deepStrictEqual(m.log, [['delete', 'tournaments', 't2']]);

  // A fresh start (e.g. after the free host slept) reads everything back.
  const s2 = new Store('/nonexistent', { mongoClient: m.client });
  await s2.ready;
  assert.deepStrictEqual(s2.list().map((t) => t.name), ['Cup 2026']);
  assert.ok(s2.data.sessions.abc, 'sign-ins survive a restart');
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
