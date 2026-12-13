'use strict';
// Firebase Firestore backend for the store (used when FIREBASE_SERVICE_ACCOUNT is set).
//
// Layout: collection "tournaments" (one document per tournament, { json }) and
// documents "meta/sessions" (sign-ins) and "meta/admins" (added admin accounts), each { json }. Data is kept as JSON text so any
// field names are safe and each tournament is a single read/write.
//
// The server signs in with a service account, so Firestore security rules can deny all
// direct access from browsers (Firestore "production mode" default).

function parseServiceAccount(value) {
  const text = String(value || '').trim();
  if (!text) throw new Error('FIREBASE_SERVICE_ACCOUNT is empty');
  // Accept the JSON key file's contents as-is, or base64 of it.
  const raw = text.startsWith('{') ? text : Buffer.from(text, 'base64').toString('utf8');
  let key;
  try {
    key = JSON.parse(raw);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT is not valid JSON (paste the whole key file)');
  }
  if (!key.project_id || !key.client_email || !key.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email or private_key');
  return key;
}

function firestoreBackend(serviceAccountValue) {
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  const key = parseServiceAccount(serviceAccountValue);
  const app = initializeApp({ credential: cert(key), projectId: key.project_id }, 'pnc-roboarena');
  const db = getFirestore(app);
  return fromFirestore(db, () => app.delete());
}

// Wraps a Firestore instance (or a test double with the same calls).
function fromFirestore(db, close = async () => {}) {
  const tournaments = db.collection('tournaments');
  const meta = db.collection('meta');
  const META_KEYS = ['sessions', 'admins'];
  return {
    name: 'Firebase Firestore',
    async load() {
      const snap = await tournaments.get();
      const out = {};
      snap.docs.forEach((d) => (out[d.id] = d.data().json));
      const m = {};
      for (const k of META_KEYS) {
        const d = await meta.doc(k).get();
        if (d.exists) m[k] = d.data().json;
      }
      return { tournaments: out, meta: m };
    },
    async write({ upserts, deletes, meta: changes = {} }) {
      // Firestore batches hold up to 500 writes.
      const ops = [
        ...upserts.map(([id, json]) => (b) => b.set(tournaments.doc(id), { json })),
        ...deletes.map((id) => (b) => b.delete(tournaments.doc(id))),
      ];
      for (const [k, json] of Object.entries(changes)) ops.push((b) => b.set(meta.doc(k), { json }));
      for (let i = 0; i < ops.length; i += 450) {
        const batch = db.batch();
        ops.slice(i, i + 450).forEach((op) => op(batch));
        await batch.commit();
      }
    },
    close,
  };
}

module.exports = { firestoreBackend, fromFirestore, parseServiceAccount };
