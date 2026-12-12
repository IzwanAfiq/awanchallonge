'use strict';
// Storage. Everything lives in memory (this.data) and is saved shortly after each change.
//
//   - Laptop (default): a JSON file, written atomically (temp file + rename).
//   - Online (MONGODB_URI set): a MongoDB database, e.g. a free MongoDB Atlas cluster.
//     Needed on free hosts such as Render, whose local disk is wiped when the app sleeps.
//
// Call `await store.ready` before using the data.

const fs = require('fs');
const path = require('path');

class Store {
  constructor(file, { mongoUri = null, mongoClient = null, dbName = 'pnc_roboarena' } = {}) {
    this.file = file;
    this.data = { tournaments: {}, sessions: {} };
    this.timer = null;
    this.mongo = null;
    this.saving = Promise.resolve();
    if (mongoUri || mongoClient) {
      this.ready = this.connect(mongoUri, mongoClient, dbName);
    } else {
      this.loadFile();
      this.ready = Promise.resolve();
    }
  }

  get kind() {
    return this.mongo ? 'database' : 'file';
  }

  loadFile() {
    try {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('Could not read data file, starting empty:', e.message);
    }
    if (!this.data.tournaments) this.data.tournaments = {};
    if (!this.data.sessions) this.data.sessions = {};
  }

  async connect(uri, client, dbName) {
    if (!client) {
      const { MongoClient } = require('mongodb');
      client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
      await client.connect();
    }
    const db = client.db(dbName);
    this.mongo = { client, tournaments: db.collection('tournaments'), meta: db.collection('meta') };
    // Each tournament is one document, stored as JSON text so any field names are safe.
    const docs = await this.mongo.tournaments.find({}).toArray();
    for (const d of docs) this.data.tournaments[d._id] = JSON.parse(d.json);
    const meta = await this.mongo.meta.findOne({ _id: 'sessions' });
    this.data.sessions = meta ? JSON.parse(meta.json) : {};
    this.writtenSessions = meta ? meta.json : '{}';
    this.written = new Map(docs.map((d) => [d._id, d.json])); // what the database holds now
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

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 200);
  }

  // Write now. Returns a promise (resolved immediately for the file store).
  flush() {
    clearTimeout(this.timer);
    if (!this.mongo) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
      return Promise.resolve();
    }
    // One write at a time, in order; only tournaments that changed are sent.
    this.saving = this.saving.then(() => this.writeMongo()).catch((e) => console.error('Saving to the database failed:', e.message));
    return this.saving;
  }

  async writeMongo() {
    const ops = [];
    const now = new Map();
    for (const [id, t] of Object.entries(this.data.tournaments)) {
      const json = JSON.stringify(t);
      now.set(id, json);
      if (this.written.get(id) !== json) ops.push({ replaceOne: { filter: { _id: id }, replacement: { _id: id, json }, upsert: true } });
    }
    const gone = [...this.written.keys()].filter((id) => !now.has(id));
    if (ops.length) await this.mongo.tournaments.bulkWrite(ops, { ordered: false });
    if (gone.length) await this.mongo.tournaments.deleteMany({ _id: { $in: gone } });
    const sessions = JSON.stringify(this.data.sessions || {});
    if (sessions !== this.writtenSessions) {
      await this.mongo.meta.replaceOne({ _id: 'sessions' }, { _id: 'sessions', json: sessions }, { upsert: true });
      this.writtenSessions = sessions;
    }
    this.written = now;
  }

  async close() {
    await this.flush();
    if (this.mongo && this.mongo.client.close) await this.mongo.client.close();
  }
}

module.exports = Store;
