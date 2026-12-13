'use strict';
// Storage. Everything lives in memory (this.data) and is saved shortly after each change.
//
//   - Laptop (default): a JSON file, written atomically (temp file + rename).
//   - Online: a database backend (Firebase Firestore, see lib/firestore.js). Needed on free
//     hosts such as Render, whose local disk is wiped when the app sleeps.
//
// A backend has: load() -> { tournaments: {id: json}, meta: {key: json} },
// write({ upserts: [[id, json]], deletes: [id], meta: {key: json} }) and close().
// "meta" holds the small shared records: sign-ins (sessions) and added admin accounts (admins).
// Call `await store.ready` before using the data.

const fs = require('fs');
const path = require('path');

class Store {
  constructor(file, { backend = null } = {}) {
    this.file = file;
    this.data = { tournaments: {}, sessions: {}, admins: [] };
    this.timer = null;
    this.backend = backend;
    this.saving = Promise.resolve();
    if (backend) {
      this.ready = this.loadBackend();
    } else {
      this.loadFile();
      this.ready = Promise.resolve();
    }
  }

  get kind() {
    return this.backend ? this.backend.name || 'database' : 'file';
  }

  loadFile() {
    try {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('Could not read data file, starting empty:', e.message);
    }
    if (!this.data.tournaments) this.data.tournaments = {};
    if (!this.data.sessions) this.data.sessions = {};
    if (!Array.isArray(this.data.admins)) this.data.admins = [];
  }

  async loadBackend() {
    const got = await this.backend.load();
    for (const [id, json] of Object.entries(got.tournaments || {})) this.data.tournaments[id] = JSON.parse(json);
    const meta = got.meta || {};
    this.data.sessions = meta.sessions ? JSON.parse(meta.sessions) : {};
    this.data.admins = meta.admins ? JSON.parse(meta.admins) : [];
    this.written = new Map(Object.entries(got.tournaments || {})); // what the database holds now
    this.writtenMeta = { sessions: meta.sessions || '{}', admins: meta.admins || '[]' };
  }

  list() {
    return Object.values(this.data.tournaments).sort((a, b) => b.createdAt - a.createdAt);
  }

  get(id) {
    return this.data.tournaments[id] || null;
  }

  put(t) {
    this.data.tournaments[t.id] = t;
    this.save();
  }

  remove(id) {
    delete this.data.tournaments[id];
    this.save();
  }

  // Save soon. Changes are grouped: a save happens at most every 200 ms (file) or 2 s
  // (database: Firestore's free plan allows 20,000 writes a day and ~1 per second per document), and never
  // later than that after the first unsaved change, however fast the taps keep coming.
  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), this.backend ? 2000 : 200);
  }

  // Write now. Returns a promise (resolved immediately for the file store).
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.backend) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
      return Promise.resolve();
    }
    // One write at a time, in order; only tournaments that changed are sent.
    this.saving = this.saving.then(() => this.writeBackend()).catch((e) => console.error('Saving to the database failed:', e.message));
    return this.saving;
  }

  async writeBackend() {
    const upserts = [];
    const now = new Map();
    for (const [id, t] of Object.entries(this.data.tournaments)) {
      const json = JSON.stringify(t);
      now.set(id, json);
      if (this.written.get(id) !== json) upserts.push([id, json]);
    }
    const deletes = [...this.written.keys()].filter((id) => !now.has(id));
    const meta = {};
    const nowMeta = { sessions: JSON.stringify(this.data.sessions || {}), admins: JSON.stringify(this.data.admins || []) };
    for (const [k, json] of Object.entries(nowMeta)) if (json !== this.writtenMeta[k]) meta[k] = json;
    if (!upserts.length && !deletes.length && !Object.keys(meta).length) return;
    await this.backend.write({ upserts, deletes, meta });
    this.written = now;
    this.writtenMeta = nowMeta;
  }

  async close() {
    await this.flush();
    if (this.backend && this.backend.close) await this.backend.close();
  }
}

module.exports = Store;
