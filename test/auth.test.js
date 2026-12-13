'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Auth = require('../lib/auth');

// The real organiser password is deliberately NOT written here; these tests use an override.
const fakeStore = () => ({ data: {}, save() {} });
const env = { ADMIN_ID: 'IZWAN', ADMIN_PASSWORD: 'test-pass' };

test('only the configured ID and password can sign in', async () => {
  const auth = new Auth(fakeStore(), env);
  assert.strictEqual((await auth.login('IZWAN', 'test-pass', 'ip1')).ok, true);
  assert.strictEqual((await auth.login('izwan', 'test-pass', 'ip1')).ok, true); // ID is not case-sensitive
  assert.strictEqual((await auth.login('IZWAN', 'test-pasS', 'ip1')).ok, false);
  assert.strictEqual((await auth.login('ADMIN', 'test-pass', 'ip1')).ok, false);
  assert.strictEqual((await auth.login('IZWAN', '', 'ip1')).ok, false);
});

test('built-in password rejects wrong guesses', async () => {
  const auth = new Auth(fakeStore(), {});
  assert.strictEqual((await auth.login('IZWAN', '000000', 'ip4')).ok, false);
  assert.strictEqual((await auth.login('IZWAN', '', 'ip4')).ok, false);
});

test('session tokens, sign out, lockout', async () => {
  const auth = new Auth(fakeStore(), env);
  const r = await auth.login('IZWAN', 'test-pass', 'ip2');
  assert.ok(auth.isAdmin(r.token));
  assert.ok(!auth.isAdmin("nope"));
  auth.logout(r.token);
  assert.ok(!auth.isAdmin(r.token));
  for (let i = 0; i < 5; i++) await auth.login('IZWAN', 'x', 'ip3');
  const locked = await auth.login('IZWAN', 'test-pass', 'ip3');
  assert.strictEqual(locked.ok, false);
  assert.match(locked.error, /Too many/);
});

const { createTournament } = require('../lib/bracket');
const { permission, courtPins } = Auth;

function twoCourtTournament() {
  return createTournament({ name: 'x', format: 'round_robin', teamNames: ['A', 'B', 'C', 'D'], durationSec: 60, courts: 2 });
}

test('default court PINs: 1111, 2222, ...', () => {
  const t = twoCourtTournament();
  assert.deepStrictEqual(courtPins(t), [{ court: 1, pin: '1111' }, { court: 2, pin: '2222' }]);
});

test('court scorer signs in with PIN and can only score own court', () => {
  const auth = new Auth(fakeStore(), env);
  const t = twoCourtTournament();
  assert.strictEqual(auth.loginCourt(t, '9999', 'ip5').ok, false);
  const r = auth.loginCourt(t, '2222', 'ip5');
  assert.strictEqual(r.court, 2);
  const s = auth.session(r.token);
  const c1 = t.matches.find((m) => m.court === 'Court 1');
  const c2 = t.matches.find((m) => m.court === 'Court 2');
  assert.strictEqual(permission(s, t, 'score', { matchId: c2.id }), null);
  assert.strictEqual(permission(s, t, 'timerStart', { matchId: c2.id }), null);
  assert.match(permission(s, t, 'score', { matchId: c1.id }), /Court 2/);
  assert.match(permission(s, t, 'setCourt', { matchId: c2.id }), /organiser/);
  assert.strictEqual(auth.isAdmin(r.token), false);
  // Not valid for another tournament.
  const other = twoCourtTournament();
  assert.match(permission(s, other, 'score', { matchId: other.matches[0].id }), /sign in/);
  // Revoked when the PIN changes.
  auth.revokeCourt(t.id, [2]);
  assert.strictEqual(auth.session(r.token), null);
});

test('organiser can do everything; no session can do nothing', () => {
  const t = twoCourtTournament();
  assert.strictEqual(permission({ role: 'admin' }, t, 'setCourt', { matchId: t.matches[0].id }), null);
  assert.match(permission(null, t, 'score', { matchId: t.matches[0].id }), /sign in/);
});

test('two built-in organiser accounts; env can change one or add another', async () => {
  const a = new Auth(fakeStore(), {});
  assert.deepStrictEqual(a.ids, ['IZWAN', 'PNCADMIN']);
  assert.strictEqual((await a.login('PNCADMIN', 'wrong', 'ip9')).ok, false);
  // Changing one account's password through the environment keeps the other account.
  const b = new Auth(fakeStore(), { ADMIN_ID: 'pncadmin', ADMIN_PASSWORD: 'new-pass' });
  assert.deepStrictEqual(b.ids.sort(), ['IZWAN', 'PNCADMIN']);
  const r = await b.login('PNCADMIN', 'new-pass', 'ip10');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.who, 'PNCADMIN');
  assert.strictEqual(b.session(r.token).who, 'PNCADMIN');
  // A new ID adds a third account.
  const c = new Auth(fakeStore(), { ADMIN_ID: 'GUEST', ADMIN_PASSWORD: 'x1' });
  assert.deepStrictEqual(c.ids, ['IZWAN', 'PNCADMIN', 'GUEST']);
});

test('owners add, reset and delete admins; added admins cannot manage admins', async () => {
  const a = new Auth(fakeStore(), env); // env makes IZWAN's password 'test-pass'
  const owner = await a.login('IZWAN', 'test-pass', 'o1');
  assert.strictEqual(owner.owner, true);
  assert.strictEqual(a.isOwner(owner.token), true);

  await a.addAdmin('cikgu-ali', 'secret1', 'IZWAN');
  assert.deepStrictEqual(a.listAdmins().map((x) => [x.id, x.owner]), [['IZWAN', true], ['PNCADMIN', true], ['CIKGU-ALI', false]]);
  await assert.rejects(a.addAdmin('CIKGU-ALI', 'another1', 'IZWAN'), /already exists/);
  await assert.rejects(a.addAdmin('PNCADMIN', 'another1', 'IZWAN'), /already exists/);
  await assert.rejects(a.addAdmin('a b', 'another1', 'IZWAN'), /letters or numbers/);
  await assert.rejects(a.addAdmin('NEWONE', '123', 'IZWAN'), /at least 6/);

  const ali = await a.login('cikgu-ali', 'secret1', 'a1');
  assert.strictEqual(ali.ok, true);
  assert.strictEqual(ali.owner, false);
  assert.strictEqual(a.isAdmin(ali.token), true, 'added admins are full organisers');
  assert.strictEqual(a.isOwner(ali.token), false, 'but cannot manage admins');
  assert.strictEqual((await a.login('CIKGU-ALI', 'wrong', 'a2')).ok, false);

  // New password: old one stops working and existing sign-ins end.
  await a.resetPassword('CIKGU-ALI', 'secret2');
  assert.strictEqual(a.session(ali.token), null);
  assert.strictEqual((await a.login('CIKGU-ALI', 'secret1', 'a3')).ok, false);
  const ali2 = await a.login('CIKGU-ALI', 'secret2', 'a4');
  assert.strictEqual(ali2.ok, true);

  // Owners cannot be deleted; deleting an admin signs them out at once.
  assert.throws(() => a.removeAdmin('PNCADMIN'), /cannot be deleted/);
  assert.throws(() => a.removeAdmin('IZWAN'), /cannot be deleted/);
  await assert.rejects(a.resetPassword('IZWAN', 'whatever1'), /Owner passwords/);
  a.removeAdmin('cikgu-ali');
  assert.strictEqual(a.session(ali2.token), null);
  assert.strictEqual((await a.login('CIKGU-ALI', 'secret2', 'a5')).ok, false);
  assert.strictEqual(a.isOwner(owner.token), true, 'owner still signed in');
});

test('added admins are stored as hashes, never as the password', async () => {
  const store = fakeStore();
  const a = new Auth(store, env);
  await a.addAdmin('HELPER', 'plain-text-pw', 'PNCADMIN');
  const saved = JSON.stringify(store.data.admins);
  assert.ok(!saved.includes('plain-text-pw'));
  assert.ok(store.data.admins[0].hash && store.data.admins[0].salt);
});
