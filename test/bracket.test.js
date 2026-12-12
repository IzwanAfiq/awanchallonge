'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createTournament, applyAction, standings, seedOrder, timerRemaining } = require('../lib/bracket');

const names = (n) => Array.from({ length: n }, (_, i) => 'T' + (i + 1));
const nameOf = (t, id) => t.teams.find((x) => x.id === id).name;

test('seed order', () => {
  assert.deepStrictEqual(seedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
});

test('single elim with byes auto-advances top seeds', () => {
  const t = createTournament({ name: 'x', format: 'single_elim', teamNames: names(6), durationSec: 600 });
  assert.strictEqual(t.matches.length, 7);
  const byes = t.matches.filter((m) => m.status === 'bye');
  assert.strictEqual(byes.length, 2);
  const r2 = t.matches.filter((m) => m.round === 2);
  const placed = r2.flatMap((m) => [m.teamA, m.teamB]).filter(Boolean).map((id) => nameOf(t, id)).sort();
  assert.deepStrictEqual(placed, ['T1', 'T2']);
});

test('playing through to a champion, reopen rules', () => {
  const t = createTournament({ name: 'x', format: 'single_elim', teamNames: names(4), durationSec: 60 });
  const [m1, m2] = t.matches.filter((m) => m.round === 1);
  const final = t.matches.find((m) => m.round === 2);
  applyAction(t, 'score', { matchId: m1.id, team: 'A', delta: 3 });
  assert.strictEqual(m1.status, 'live');
  applyAction(t, 'finish', { matchId: m1.id });
  assert.strictEqual(final.teamA, m1.teamA);
  // Tie in knockout needs a tie-break winner.
  assert.throws(() => applyAction(t, 'finish', { matchId: m2.id }), /tied/);
  applyAction(t, 'finish', { matchId: m2.id, winner: 'B' });
  assert.strictEqual(final.teamB, m2.teamB);
  applyAction(t, 'score', { matchId: final.id, team: 'B', delta: 1 });
  assert.throws(() => applyAction(t, 'reopen', { matchId: m1.id }), /already started/);
  applyAction(t, 'finish', { matchId: final.id });
  assert.strictEqual(final.winner, m2.teamB);
  assert.throws(() => applyAction(t, 'score', { matchId: final.id, team: 'A', delta: 1 }), /finished/);
});

test('round robin: everyone plays everyone once, standings', () => {
  const t = createTournament({ name: 'x', format: 'round_robin', teamNames: names(5), durationSec: 60 });
  assert.strictEqual(t.matches.length, 10);
  const pairs = new Set(t.matches.map((m) => [m.teamA, m.teamB].sort().join()));
  assert.strictEqual(pairs.size, 10);
  const m = t.matches[0];
  applyAction(t, 'setScore', { matchId: m.id, scoreA: 2, scoreB: 2 });
  applyAction(t, 'finish', { matchId: m.id });
  assert.strictEqual(m.winner, null);
  const s = standings(t);
  assert.strictEqual(s.filter((r) => r.points === 1).length, 2);
});

test('timer start/pause/adjust', () => {
  const t = createTournament({ name: 'x', format: 'round_robin', teamNames: names(2), durationSec: 60 });
  const m = t.matches[0];
  applyAction(t, 'timerStart', { matchId: m.id }, 1000);
  assert.strictEqual(timerRemaining(m.timer, 11000), 50000);
  applyAction(t, 'timerPause', { matchId: m.id }, 21000);
  assert.strictEqual(timerRemaining(m.timer, 99999), 40000);
  applyAction(t, 'timerAdjust', { matchId: m.id, seconds: 30 });
  assert.strictEqual(timerRemaining(m.timer, 0), 70000);
  applyAction(t, 'timerStart', { matchId: m.id }, 100000);
  assert.strictEqual(timerRemaining(m.timer, 200000), -30000); // overtime
});

test('validation', () => {
  assert.throws(() => createTournament({ name: 'x', format: 'single_elim', teamNames: ['A'], durationSec: 60 }), /2 teams/);
  assert.throws(() => createTournament({ name: 'x', format: 'single_elim', teamNames: ['A', 'B'], durationSec: 1 }), /time limit/);
});

test('courts and times are scheduled per round', () => {
  const t = createTournament({ name: 'x', format: 'round_robin', teamNames: names(4), durationSec: 600, courts: 2, startTime: '13:00', breakMin: 5 });
  const r1 = t.matches.filter((m) => m.round === 1);
  assert.deepStrictEqual(r1.map((m) => [m.court, m.time]), [['Court 1', '13:00'], ['Court 2', '13:00']]);
  const r2 = t.matches.filter((m) => m.round === 2);
  assert.deepStrictEqual(r2.map((m) => m.time), ['13:15', '13:15']);
  assert.throws(() => createTournament({ name: 'x', format: 'round_robin', teamNames: names(2), durationSec: 60, startTime: '25:00' }), /Start time/);
});

test('only real quick-tunnel links are accepted', () => {
  const { isTunnelUrl } = require('../lib/tunnel');
  assert.strictEqual(isTunnelUrl('https://bold-river-sky-moon.trycloudflare.com'), true);
  assert.strictEqual(isTunnelUrl('https://api.trycloudflare.com'), false);
});

const { updateSetup, groupStandings, placings, isStarted } = require('../lib/bracket');
const finishWith = (t, m, a, b) => { applyAction(t, 'setScore', { matchId: m.id, scoreA: a, scoreB: b }); applyAction(t, 'finish', { matchId: m.id }); };
const ko = (t) => t.matches.filter((m) => m.stage === 'ko');

test('3rd place and 5th place playoffs get the right teams', () => {
  const t = createTournament({ name: 'x', format: 'single_elim', teamNames: names(8), durationSec: 60, thirdPlace: true, fifthPlace: true });
  const labels = t.matches.filter((m) => m.stage === 'placement').map((m) => m.label).sort();
  assert.deepStrictEqual(labels, ['3rd place', '5th place', '5th–8th place', '5th–8th place']);
  // Team A always wins.
  for (const r of [1, 2]) ko(t).filter((m) => m.round === r).forEach((m) => finishWith(t, m, 1, 0));
  const semis5 = t.matches.filter((m) => m.label === '5th–8th place');
  semis5.forEach((m) => { assert.ok(m.teamA && m.teamB); finishWith(t, m, 1, 0); });
  const fifth = t.matches.find((m) => m.label === '5th place');
  const third = t.matches.find((m) => m.label === '3rd place');
  assert.ok(fifth.teamA && fifth.teamB && third.teamA && third.teamB);
  finishWith(t, third, 2, 1);
  finishWith(t, fifth, 0, 3);
  finishWith(t, ko(t).find((m) => m.round === 3), 5, 4);
  const p = placings(t);
  assert.deepStrictEqual(p.map((x) => x.place), [1, 2, 3, 4, 5, 6]);
  assert.strictEqual(nameOf(t, p[0].teamId), 'T1');
  assert.strictEqual(new Set(p.map((x) => x.teamId)).size, 6);
});

test('5th place with byes: a missing quarter-final loser is skipped', () => {
  const t = createTournament({ name: 'x', format: 'single_elim', teamNames: names(6), durationSec: 60, fifthPlace: true, thirdPlace: true });
  // Two quarter-finals are byes, so each 5th-8th game has one missing team.
  ko(t).filter((m) => m.round === 1 && m.status !== 'bye').forEach((m) => finishWith(t, m, 1, 0));
  const fifth = t.matches.find((m) => m.label === '5th place');
  assert.ok(fifth.teamA && fifth.teamB, 'both real QF losers meet for 5th');
});

test('groups then knockout: group winners fill the bracket', () => {
  const t = createTournament({ name: 'x', format: 'group_ko', teamNames: names(8), durationSec: 60, groups: 2, advance: 2 });
  assert.deepStrictEqual(t.teams.map((tm) => tm.group), [0, 1, 1, 0, 0, 1, 1, 0]); // snake seeding
  const gm = t.matches.filter((m) => m.stage === 'group');
  assert.strictEqual(gm.length, 12); // 6 games per group of 4
  const semis = ko(t).filter((m) => m.round === Math.min(...ko(t).map((x) => x.round)));
  assert.ok(semis.every((m) => !m.teamA && m.srcA));
  gm.forEach((m) => finishWith(t, m, 1, 0));
  const tables = groupStandings(t);
  assert.ok(tables.every((g) => g.complete));
  // A1 v B2 and B1 v A2
  assert.strictEqual(semis[0].teamA, tables[0].rows[0].teamId);
  assert.strictEqual(semis[0].teamB, tables[1].rows[1].teamId);
  assert.strictEqual(semis[1].teamA, tables[1].rows[0].teamId);
  assert.strictEqual(semis[1].teamB, tables[0].rows[1].teamId);
  // Reopening a Group A game clears only Group A's knockout spots (knockout not started yet).
  applyAction(t, 'reopen', { matchId: gm[0].id });
  assert.strictEqual(semis[0].teamA, null);
  assert.strictEqual(semis[1].teamB, null);
  assert.ok(semis[0].teamB && semis[1].teamA);
});

test('setup: reshuffle before start, locked after', () => {
  const t = createTournament({ name: 'x', format: 'single_elim', teamNames: names(4), durationSec: 60 });
  const [a, b, c, d] = t.teams;
  // Swap seeds 1 and 2 and add a team.
  updateSetup(t, { teams: [{ id: b.id, name: b.name }, { id: a.id, name: a.name }, { id: c.id, name: c.name }, { id: d.id, name: d.name }, { name: 'New' }] });
  assert.strictEqual(t.teams.length, 5);
  assert.strictEqual(t.teams[0].id, b.id);
  assert.strictEqual(t.teams[0].color, b.color); // keeps its colour
  assert.ok(!isStarted(t));
  applyAction(t, 'timerStart', { matchId: t.matches.find((m) => m.teamA && m.teamB && m.status === 'pending').id });
  assert.ok(isStarted(t));
  assert.throws(() => updateSetup(t, { teams: [...t.teams].reverse() }), /locked/);
  assert.throws(() => updateSetup(t, { thirdPlace: true }), /locked/);
  updateSetup(t, { name: 'Renamed', teams: t.teams.map((tm, i) => ({ ...tm, name: i === 0 ? 'Champions' : tm.name })) });
  assert.strictEqual(t.name, 'Renamed');
  assert.strictEqual(t.teams[0].name, 'Champions');
});

test('setup validation', () => {
  const t = createTournament({ name: 'x', format: 'single_elim', teamNames: names(4), durationSec: 60 });
  assert.throws(() => updateSetup(t, { format: 'group_ko', groups: 3 }), /at least 6 teams/);
  assert.throws(() => updateSetup(t, { format: 'group_ko', groups: 2, advance: 3 }), /at most 2/);
  assert.throws(() => updateSetup(t, { teams: [{ name: 'A' }, { name: 'a' }] }), /twice/);
});

// Play every game that is ready, with `pick` choosing the winner ('A' or 'B').
function playAll(t, pick) {
  for (let guard = 0; guard < 500; guard++) {
    const m = t.matches.find((x) => x.status === 'pending' && x.teamA && x.teamB);
    if (!m) return;
    const a = pick(m) === 'A';
    applyAction(t, 'setScore', { matchId: m.id, scoreA: a ? 2 : 1, scoreB: a ? 1 : 2 });
    applyAction(t, 'finish', { matchId: m.id });
  }
  throw new Error('did not finish');
}

test('double elimination: everyone but the champion loses exactly twice (2 to 20 teams)', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let n = 2; n <= 20; n++) {
    for (const reset of [true, false]) {
      for (let run = 0; run < 4; run++) {
        const t = createTournament({ name: 'x', format: 'double_elim', teamNames: names(n), durationSec: 60, grandFinalReset: reset });
        playAll(t, () => (rnd() < 0.5 ? 'A' : 'B'));
        const left = t.matches.filter((m) => m.status === 'pending' || m.status === 'live');
        assert.strictEqual(left.length, 0, `${n} teams: ${left.length} games stuck`);
        const losses = new Map(t.teams.map((tm) => [tm.id, 0]));
        for (const m of t.matches) if (m.status === 'done') losses.set(m.winner === m.teamA ? m.teamB : m.teamA, losses.get(m.winner === m.teamA ? m.teamB : m.teamA) + 1);
        const p = placings(t);
        const champ = p.find((x) => x.place === 1).teamId;
        for (const [tid, l] of losses) {
          if (tid === champ) assert.ok(l <= (reset ? 1 : 1), `${n}: champion lost ${l}`);
          else if (!reset && tid === p.find((x) => x.place === 2).teamId) assert.ok(l === 1 || l === 2);
          else assert.strictEqual(l, 2, `${n} teams, reset=${reset}: a team lost ${l} times`);
        }
      }
    }
  }
});

test('double elimination: grand final reset only when the losers-bracket team wins', () => {
  // Winners-bracket team (slot A) wins the grand final: no reset game.
  let t = createTournament({ name: 'x', format: 'double_elim', teamNames: names(4), durationSec: 60 });
  playAll(t, () => 'A');
  const reset = () => t.matches.find((m) => m.label === 'Grand Final (reset)');
  assert.strictEqual(reset().status, 'bye');
  assert.strictEqual(placings(t)[0].teamId, t.matches.find((m) => m.label === 'Grand Final').winner);
  assert.deepStrictEqual(placings(t).map((x) => x.place), [1, 2, 3, 4]);
  // Losers-bracket team wins the first grand final: reset is played.
  t = createTournament({ name: 'x', format: 'double_elim', teamNames: names(4), durationSec: 60 });
  playAll(t, (m) => (m.stage === 'gf' && m.round === 1 ? 'B' : 'A'));
  assert.strictEqual(reset().status, 'done');
  // Reopening the grand final is blocked once the reset has been played.
  assert.throws(() => applyAction(t, 'reopen', { matchId: t.matches.find((m) => m.label === 'Grand Final').id }), /already started/);
});

test('double elimination: losers drop into the losers bracket', () => {
  const t = createTournament({ name: 'x', format: 'double_elim', teamNames: names(8), durationSec: 60 });
  const w1 = t.matches.filter((m) => m.stage === 'ko' && m.round === 1);
  w1.forEach((m) => finishWith(t, m, 1, 0));
  const l1 = t.matches.filter((m) => m.stage === 'lb' && m.round === 1);
  const losers = new Set(w1.map((m) => m.teamB));
  assert.ok(l1.every((m) => losers.has(m.teamA) && losers.has(m.teamB)));
  // Times: losers games come after the winners games that feed them.
  const order = (m) => m.order;
  assert.ok(l1.every((m) => order(m) > order(w1[0])));
});

test('groups: each group plays on its own court; knockout mixes courts afterwards', () => {
  const t = createTournament({ name: 'x', format: 'group_ko', teamNames: names(12), durationSec: 600, groups: 3, advance: 2, courts: 3, startTime: '09:00', breakMin: 0 });
  for (const m of t.matches.filter((x) => x.stage === 'group')) assert.strictEqual(m.court, `Court ${m.group + 1}`);
  // 4 teams per group = 6 games per group, back to back on one court: 09:00 ... 09:50.
  const times = t.matches.filter((x) => x.stage === 'group' && x.group === 0).map((x) => x.time).sort();
  assert.deepStrictEqual(times, ['09:00', '09:10', '09:20', '09:30', '09:40', '09:50']);
  const ko = t.matches.filter((x) => x.stage === 'ko' && x.status !== 'bye');
  assert.ok(ko.every((x) => x.time >= '10:00'), 'knockout starts after the group stage');
  const firstKo = ko.filter((x) => x.time === '10:00').map((x) => x.court);
  assert.ok(new Set(firstKo).size > 1, 'knockout uses several courts');
  // More groups than courts: groups share courts in turn (A,C on Court 1; B,D on Court 2).
  const t2 = createTournament({ name: 'x', format: 'group_ko', teamNames: names(8), durationSec: 600, groups: 4, advance: 1, courts: 2 });
  for (const m of t2.matches.filter((x) => x.stage === 'group')) assert.strictEqual(m.court, `Court ${(m.group % 2) + 1}`);
});

test('tie-breaks: difference, points scored, head-to-head, organiser decision', () => {
  const { setTieOrder } = require('../lib/bracket');
  const t = createTournament({ name: 'x', format: 'group_ko', teamNames: ['MEBOT 2', 'NASRQBOT', 'PNY', 'LDM'], durationSec: 60, groups: 1, advance: 2 });
  const id = (n) => t.teams.find((tm) => tm.name === n).id;
  const play = (a, b, sa, sb) => {
    const m = t.matches.find((x) => x.stage === 'group' && ((x.teamA === id(a) && x.teamB === id(b)) || (x.teamA === id(b) && x.teamB === id(a))));
    const flip = m.teamA !== id(a);
    finishWith(t, m, flip ? sb : sa, flip ? sa : sb);
  };
  // The circle from the real event: everyone beats LDM 2-0, and a 2-1 circle between the top three.
  play('MEBOT 2', 'LDM', 2, 0); play('NASRQBOT', 'LDM', 2, 0); play('PNY', 'LDM', 2, 0);
  play('MEBOT 2', 'PNY', 2, 1); play('NASRQBOT', 'MEBOT 2', 2, 1); play('PNY', 'NASRQBOT', 2, 1);
  let rows = groupStandings(t)[0].rows;
  assert.deepStrictEqual(rows.slice(0, 3).map((r) => [r.points, r.diff, r.pf]), [[6, 2, 5], [6, 2, 5], [6, 2, 5]]);
  assert.ok(rows.slice(0, 3).every((r) => r.tb === 'name'), 'completely level: needs the organiser');
  // Organiser decides after a play-off: PNY, then NASRQBOT, then MEBOT 2.
  setTieOrder(t, '0', [id('PNY'), id('NASRQBOT'), id('MEBOT 2')]);
  rows = groupStandings(t)[0].rows;
  assert.deepStrictEqual(rows.map((r) => r.name), ['PNY', 'NASRQBOT', 'MEBOT 2', 'LDM']);
  assert.ok(rows.slice(0, 3).every((r) => r.tb === 'manual'));
  // The knockout picks up the organiser's order.
  const final = t.matches.find((m) => m.stage === 'ko');
  assert.deepStrictEqual([final.teamA, final.teamB].sort(), [id('PNY'), id('NASRQBOT')].sort());

  // Head-to-head: two teams level on points, difference and scored; the winner of their game ranks higher.
  const u = createTournament({ name: 'y', format: 'round_robin', teamNames: ['A', 'B', 'C'], durationSec: 60 });
  const uid = (n) => u.teams.find((tm) => tm.name === n).id;
  const g = (a, b) => u.matches.find((x) => [x.teamA, x.teamB].sort().join() === [uid(a), uid(b)].sort().join());
  const res = (a, b, sa, sb) => { const m = g(a, b); const f = m.teamA !== uid(a); finishWith(u, m, f ? sb : sa, f ? sa : sb); };
  res('B', 'A', 2, 1); res('A', 'C', 3, 1); res('B', 'C', 1, 2);
  // A: 4-3 (+1), B: 3-3 (0), C: 3-4 (-1) -> separated by difference.
  const r1 = standings(u);
  assert.deepStrictEqual(r1.map((r) => r.tb), ['diff', 'diff', 'diff']);
});

test('no tie-break marks before any game is played', () => {
  const t = createTournament({ name: 'x', format: 'group_ko', teamNames: names(8), durationSec: 60, groups: 2, advance: 2 });
  assert.ok(groupStandings(t).every((g) => g.rows.every((r) => r.tb === null)));
});

test('groups: teams from the same group do not meet in their first knockout game', () => {
  for (const [groups, advance] of [[2, 2], [3, 2], [4, 2], [3, 3], [5, 2], [6, 2], [4, 3], [8, 2]]) {
    const t = createTournament({ name: 'x', format: 'group_ko', teamNames: names(groups * 4), durationSec: 60, groups, advance });
    const first = t.matches.filter((m) => m.stage === 'ko' && m.srcA && m.srcB && m.srcA.group !== undefined && m.srcB.group !== undefined);
    for (const m of first) assert.notStrictEqual(m.srcA.group, m.srcB.group, `${groups} groups x ${advance}: ${JSON.stringify([m.srcA, m.srcB])}`);
    // Group winners still get the byes / easiest paths: every group winner is placed.
    const winners = t.matches.filter((m) => m.stage === 'ko').flatMap((m) => [m.srcA, m.srcB]).filter((s) => s && s.rank === 1);
    assert.strictEqual(winners.length, groups);
  }
});
