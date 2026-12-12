'use strict';
// Tournament logic: bracket generation, match results, advancement, standings.
// Pure functions operating on plain objects so they are easy to test.
//
// Formats
//   single_elim  knockout (optional 3rd place match and 5th place playoff)
//   round_robin  everyone plays everyone (league table)
//   group_ko     round-robin groups, then the top teams of each group play a knockout
//   double_elim  winners bracket + losers bracket; two losses and you are out, then a grand final
//
// Match stages: 'group' (round robin / group games), 'ko' (main / winners bracket), 'placement'
// (3rd place, 5th place), 'lb' (losers bracket), 'gf' (grand final and its reset). Knockout slots can be filled from a group placing
// (srcA/srcB = { group, rank }) or from the loser of another match (loserNext).

const crypto = require('crypto');

const id = () => crypto.randomBytes(6).toString('hex');
const GROUP_NAMES = 'ABCDEFGHIJKLMNOP';
const FORMATS = ['single_elim', 'round_robin', 'group_ko', 'double_elim'];

function nextPow2(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

// Standard bracket seed order, e.g. size 8 -> [1,8,4,5,2,7,3,6]
function seedOrder(size) {
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2 + 1;
    order = order.flatMap((s) => [s, n - s]);
  }
  return order.slice(0, size);
}

function newTimer(durationSec) {
  return { duration: durationSec * 1000, elapsed: 0, startedAt: null };
}

function newMatch(fields, durationSec) {
  return {
    id: id(),
    stage: 'group',
    round: 0,
    index: 0,
    group: null, // group index for group-stage games
    label: '', // e.g. "3rd place"
    teamA: null,
    teamB: null,
    srcA: null, // where the team comes from, for display before it is known
    srcB: null,
    deadA: false, // slot will never get a team (bye)
    deadB: false,
    scoreA: 0,
    scoreB: 0,
    status: 'pending', // pending | live | done | bye
    winner: null,
    court: '',
    time: '', // scheduled start, "HH:MM"
    next: null, // { matchId, slot } where the winner goes
    loserNext: null, // { matchId, slot } where the loser goes (placement games)
    timer: newTimer(durationSec),
    ...fields,
  };
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const groupName = (g) => 'Group ' + (GROUP_NAMES[g] || g + 1);
const ordinal = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');

/* ---------------- generation ---------------- */

// Circle method; every team in the list plays every other once. Returns [{round, a, b}].
function roundRobinPairs(teamIds) {
  const list = teamIds.slice();
  if (list.length % 2 === 1) list.push(null);
  const n = list.length;
  const out = [];
  let arr = list.slice();
  for (let r = 1; r < n; r++) {
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i];
      const b = arr[n - 1 - i];
      if (a && b) {
        const swap = i === 0 && r % 2 === 0; // alternate home/away for the fixed team
        out.push({ round: r, a: swap ? b : a, b: swap ? a : b });
      }
    }
    arr = [arr[0], arr[n - 1], ...arr.slice(1, n - 1)];
  }
  return out;
}

// Knockout bracket. `entrants` are seeds 1..n: { team } or { src: {group, rank} }.
// Missing seeds (up to the next power of two) are byes.
function knockout(entrants, dur, { thirdPlace, fifthPlace, roundOffset = 0 }) {
  const size = nextPow2(Math.max(entrants.length, 2));
  const rounds = Math.log2(size);
  const matches = [];
  const byRound = [];
  for (let r = 1; r <= rounds; r++) {
    const list = [];
    for (let i = 0; i < size / 2 ** r; i++) list.push(newMatch({ stage: 'ko', round: roundOffset + r, index: i }, dur));
    matches.push(...list);
    byRound.push(list);
  }
  for (let r = 0; r < rounds - 1; r++) {
    byRound[r].forEach((m, i) => {
      m.next = { matchId: byRound[r + 1][Math.floor(i / 2)].id, slot: i % 2 === 0 ? 'A' : 'B' };
    });
  }
  const order = seedOrder(size);
  byRound[0].forEach((m, i) => {
    for (const [slot, seed] of [['A', order[i * 2]], ['B', order[i * 2 + 1]]]) {
      const e = entrants[seed - 1];
      if (!e) m['dead' + slot] = true;
      else if (e.team) m['team' + slot] = e.team;
      else m['src' + slot] = e.src;
    }
  });

  const finalRound = roundOffset + rounds;
  // 3rd place: the two semi-final losers.
  if (thirdPlace && rounds >= 2) {
    const semis = byRound[rounds - 2];
    const m = newMatch({ stage: 'placement', label: '3rd place', round: finalRound, index: -1 }, dur);
    semis[0].loserNext = { matchId: m.id, slot: 'A' };
    semis[1].loserNext = { matchId: m.id, slot: 'B' };
    m.srcA = { loser: semis[0].id };
    m.srcB = { loser: semis[1].id };
    matches.push(m);
  }
  // 5th place playoff: quarter-final losers play two classification games, winners play for 5th.
  if (fifthPlace && rounds >= 3) {
    const qf = byRound[rounds - 3];
    const fifth = newMatch({ stage: 'placement', label: '5th place', round: finalRound, index: -2 }, dur);
    [0, 1].forEach((k) => {
      const semi = newMatch({ stage: 'placement', label: '5th–8th place', round: finalRound - 1, index: 10 + k }, dur);
      qf[k * 2].loserNext = { matchId: semi.id, slot: 'A' };
      qf[k * 2 + 1].loserNext = { matchId: semi.id, slot: 'B' };
      semi.srcA = { loser: qf[k * 2].id };
      semi.srcB = { loser: qf[k * 2 + 1].id };
      semi.next = { matchId: fifth.id, slot: k === 0 ? 'A' : 'B' };
      fifth['src' + (k === 0 ? 'A' : 'B')] = { winner: semi.id };
      matches.push(semi);
    });
    matches.push(fifth);
  }
  return matches;
}

// Double elimination. Winners bracket as a normal knockout; each loser drops into the losers
// bracket, whose champion meets the winners-bracket champion in the grand final. With a
// bracket reset, a second grand final is played if the losers-bracket team wins the first.
function doubleElim(entrants, dur, { grandFinalReset }) {
  const wb = knockout(entrants, dur, {});
  const k = Math.max(...wb.map((m) => m.round));
  const W = (r) => wb.filter((m) => m.round === r).sort((a, b) => a.index - b.index);
  const order = new Map(); // match id -> time step, so dependent games are scheduled later
  for (let r = 1; r <= k; r++) W(r).forEach((m) => order.set(m.id, r));
  const lb = [];
  const link = (from, kind, to, slot) => {
    from[kind === 'loser' ? 'loserNext' : 'next'] = { matchId: to.id, slot };
    to['src' + slot] = kind === 'loser' ? { loser: from.id } : { winner: from.id };
  };
  let prev = null; // previous losers-bracket round
  let lbRound = 0;
  let step = 1;
  if (k >= 2) {
    // Losers round 1: losers of winners round 1, paired.
    lbRound = 1;
    step = 2;
    prev = W(1).filter((_, i) => i % 2 === 0).map((m, i) => {
      const lm = newMatch({ stage: 'lb', round: 1, index: i }, dur);
      link(W(1)[i * 2], 'loser', lm, 'A');
      link(W(1)[i * 2 + 1], 'loser', lm, 'B');
      lb.push(lm);
      order.set(lm.id, step);
      return lm;
    });
    for (let r = 2; r <= k; r++) {
      // Drop-in round: survivors meet the losers of winners round r (order flipped every
      // other round so teams don't immediately meet the same opponents again).
      lbRound++;
      step = Math.max(step, r) + 1;
      const drops = W(r);
      const flip = r % 2 === 0;
      prev = prev.map((pm, i) => {
        const lm = newMatch({ stage: 'lb', round: lbRound, index: i }, dur);
        link(pm, 'winner', lm, 'A');
        link(drops[flip ? drops.length - 1 - i : i], 'loser', lm, 'B');
        lb.push(lm);
        order.set(lm.id, step);
        return lm;
      });
      if (r < k) {
        // Consolidation round: survivors play each other.
        lbRound++;
        step++;
        const cur = [];
        for (let i = 0; i < prev.length; i += 2) {
          const lm = newMatch({ stage: 'lb', round: lbRound, index: i / 2 }, dur);
          link(prev[i], 'winner', lm, 'A');
          link(prev[i + 1], 'winner', lm, 'B');
          lb.push(lm);
          order.set(lm.id, step);
          cur.push(lm);
        }
        prev = cur;
      }
    }
  }
  const wbFinal = W(k)[0];
  const gf = newMatch({ stage: 'gf', label: 'Grand Final', round: 1, index: 0 }, dur);
  link(wbFinal, 'winner', gf, 'A');
  if (prev) link(prev[0], 'winner', gf, 'B');
  else link(wbFinal, 'loser', gf, 'B'); // 2 teams: the loser gets a second chance straight away
  step = Math.max(step, k) + 1;
  order.set(gf.id, step);
  const out = [...wb, ...lb, gf];
  if (grandFinalReset) {
    const reset = newMatch({ stage: 'gf', label: 'Grand Final (reset)', round: 2, index: 0 }, dur);
    reset.srcA = { winner: gf.id };
    reset.srcB = { loser: gf.id };
    gf.reset = reset.id;
    order.set(reset.id, step + 1);
    out.push(reset);
  }
  out.forEach((m) => (m.order = order.get(m.id)));
  return out;
}

// The bracket-reset game only happens if the losers-bracket team (slot B) wins the grand final.
function settleReset(t, gf) {
  if (!gf.reset) return;
  const reset = t.matches.find((x) => x.id === gf.reset);
  if (!reset || started(reset)) return;
  if (gf.status !== 'done') {
    Object.assign(reset, { status: 'pending', teamA: null, teamB: null, winner: null });
  } else if (gf.winner === gf.teamA) {
    // Winners-bracket champion won: no reset needed.
    Object.assign(reset, { status: 'bye', teamA: gf.teamA, teamB: gf.teamB, winner: gf.teamA });
  } else {
    Object.assign(reset, { status: 'pending', teamA: gf.teamA, teamB: gf.teamB, winner: null });
  }
}

// Work out which slots can never be filled (byes) and auto-advance teams through them.
function resolveByes(t) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of t.matches) {
      if (m.status !== 'pending' || !(m.deadA || m.deadB)) continue;
      m.status = 'bye';
      changed = true;
      if (m.next) markDead(t, m.next, m.deadA && m.deadB);
      if (m.loserNext) markDead(t, m.loserNext, true);
      settleBye(t, m);
    }
  }
}

function markDead(t, ref, dead) {
  if (!dead) return;
  const nm = t.matches.find((x) => x.id === ref.matchId);
  if (nm) nm['dead' + ref.slot] = true;
}

// A bye's winner is whichever team is in its live slot (may still be unknown).
function settleBye(t, m) {
  if (m.status !== 'bye') return;
  const w = m.deadA && !m.deadB ? m.teamB : m.deadB && !m.deadA ? m.teamA : null;
  m.winner = w;
  if (m.next) setSlot(t, m.next, w);
}

// Put a team into a slot (or clear it) and pass it on through any bye.
function setSlot(t, ref, team) {
  const nm = t.matches.find((x) => x.id === ref.matchId);
  if (!nm) return;
  nm['team' + ref.slot] = team;
  if (nm.status === 'bye') settleBye(t, nm);
}

// Make sure teams from the same group don't meet in their first knockout game (when possible),
// by swapping lower-ranked qualifiers of the same rank between first-round pairings.
function avoidSameGroup(entrants) {
  const size = nextPow2(Math.max(entrants.length, 2));
  const order = seedOrder(size);
  const pairs = [];
  for (let i = 0; i < size / 2; i++) pairs.push([order[i * 2] - 1, order[i * 2 + 1] - 1]);
  const partner = (idx) => { const p = pairs.find((x) => x.includes(idx)); return p[0] === idx ? p[1] : p[0]; };
  const grp = (idx) => (entrants[idx] ? entrants[idx].src.group : null);
  const clash = (idx) => entrants[idx] && entrants[partner(idx)] && grp(idx) === grp(partner(idx));
  for (let guard = 0; guard < 100; guard++) {
    const bad = pairs.find(([a, b]) => entrants[a] && entrants[b] && grp(a) === grp(b));
    if (!bad) return;
    // Move the lower-ranked team of the clash.
    const q = entrants[bad[0]].src.rank >= entrants[bad[1]].src.rank ? bad[0] : bad[1];
    const rank = entrants[q].src.rank;
    let swapped = false;
    for (let r = 0; r < entrants.length && !swapped; r++) {
      if (r === q || !entrants[r] || entrants[r].src.rank !== rank || partner(r) === q) continue;
      [entrants[q], entrants[r]] = [entrants[r], entrants[q]];
      if (!clash(q) && !clash(r)) swapped = true;
      else [entrants[q], entrants[r]] = [entrants[r], entrants[q]];
    }
    if (!swapped) return; // can't be avoided (e.g. a single group)
  }
}

function buildMatches(t) {
  const dur = t.durationSec;
  const teams = t.teams;
  let matches = [];
  if (t.format === 'single_elim') {
    matches = knockout(teams.map((tm) => ({ team: tm.id })), dur, t);
  } else if (t.format === 'double_elim') {
    matches = doubleElim(teams.map((tm) => ({ team: tm.id })), dur, t);
  } else if (t.format === 'round_robin') {
    matches = roundRobinPairs(teams.map((tm) => tm.id)).map((p, i) => newMatch({ stage: 'group', round: p.round, index: i, teamA: p.a, teamB: p.b }, dur));
  } else {
    let maxRound = 0;
    for (let g = 0; g < t.groups; g++) {
      const ids = teams.filter((tm) => tm.group === g).map((tm) => tm.id);
      roundRobinPairs(ids).forEach((p, i) => {
        maxRound = Math.max(maxRound, p.round);
        matches.push(newMatch({ stage: 'group', group: g, round: p.round, index: g * 1000 + i, teamA: p.a, teamB: p.b }, dur));
      });
    }
    // Seeds: all group winners, then all runners-up, ... (keeps teams from one group apart early on).
    const entrants = [];
    for (let rank = 1; rank <= t.advance; rank++) for (let g = 0; g < t.groups; g++) entrants.push({ src: { group: g, rank } });
    avoidSameGroup(entrants);
    matches.push(...knockout(entrants, dur, { ...t, roundOffset: maxRound }));
  }
  t.matches = matches;
  resolveByes(t);
  schedule(t);
}

// Spread matches over courts and time slots. A new time row starts at each round
// (and the final gets its own row), so a team is never booked twice at once.
function schedule(t) {
  const { courts, startTime, durationSec, breakMin } = t;
  const koRounds = t.matches.filter((m) => m.stage === 'ko').map((m) => m.round);
  const finalRound = koRounds.length ? Math.max(...koRounds) : null;
  // Double elimination sets an explicit time step per match; otherwise go by round.
  const key = (m) => (m.order != null ? m.order * 2 : m.round * 2 + (m.stage === 'ko' && m.round === finalRound ? 1 : 0));
  let start = null;
  const hm = /^(\d{1,2}):(\d{2})$/.exec(startTime || '');
  if (hm) start = Number(hm[1]) * 60 + Number(hm[2]);
  const slotMin = Math.ceil(durationSec / 60) + (breakMin || 0);
  const place = (m, courtNo, row) => {
    m.court = courts > 1 || hm ? `Court ${courtNo}` : '';
    m.time = '';
    if (start !== null) {
      const tm = (start + row * slotMin) % (24 * 60);
      m.time = `${String(Math.floor(tm / 60)).padStart(2, '0')}:${String(tm % 60).padStart(2, '0')}`;
    }
  };

  let rest = t.matches.filter((m) => m.status !== 'bye');
  let row = 0;
  // Groups format: every group stays on its own court (Group A = Court 1, Group B = Court 2, ...;
  // with more groups than courts, groups share courts in turn). Games on a court run one after
  // another. The knockout starts after the last group game and mixes all courts.
  if (t.format === 'group_ko') {
    const groupGames = rest.filter((m) => m.stage === 'group');
    let rows = 0;
    for (let c = 0; c < courts; c++) {
      const onCourt = groupGames
        .filter((m) => m.group % courts === c)
        .sort((a, b) => a.round - b.round || a.group - b.group || a.index - b.index);
      onCourt.forEach((m, i) => place(m, c + 1, i));
      rows = Math.max(rows, onCourt.length);
    }
    row = rows;
    rest = rest.filter((m) => m.stage !== 'group');
  }

  // Everything else: fill courts side by side; a new time row starts at each round
  // (the final gets its own row), so a team is never booked twice at once.
  const playable = rest.sort((a, b) => key(a) - key(b) || a.index - b.index);
  let cur = null;
  let col = 0;
  for (const m of playable) {
    if (key(m) !== cur) {
      if (cur !== null && col > 0) row++;
      cur = key(m);
      col = 0;
    }
    if (col === courts) { row++; col = 0; }
    place(m, col + 1, row);
    col++;
  }
}

/* ---------------- settings & participants ---------------- */

function cleanSettings(input, teamCount) {
  const s = {};
  if (!input.name || !String(input.name).trim()) throw new Error('Tournament name is required');
  s.name = String(input.name).trim().slice(0, 100);
  if (!FORMATS.includes(input.format)) throw new Error('Unknown format');
  s.format = input.format;
  const dur = Math.round(Number(input.durationSec));
  if (!Number.isFinite(dur) || dur < 10 || dur > 6 * 3600) throw new Error('Match time limit must be between 10 seconds and 6 hours');
  s.durationSec = dur;
  s.courts = Math.round(Number(input.courts) || 1);
  if (s.courts < 1 || s.courts > 32) throw new Error('Courts must be between 1 and 32');
  s.breakMin = Math.max(0, Math.min(240, Math.round(Number(input.breakMin) || 0)));
  s.startTime = String(input.startTime || '').trim();
  if (s.startTime && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(s.startTime)) throw new Error('Start time must look like 13:00');
  // Double elimination decides 3rd place itself (losers final), so no extra placement games.
  s.thirdPlace = s.format !== 'double_elim' && !!input.thirdPlace;
  s.fifthPlace = s.format !== 'double_elim' && !!input.fifthPlace;
  s.grandFinalReset = input.grandFinalReset === undefined ? true : !!input.grandFinalReset;
  s.groups = 1;
  s.advance = 2;
  if (s.format === 'group_ko') {
    s.groups = Math.round(Number(input.groups) || 2);
    s.advance = Math.round(Number(input.advance) || 2);
    if (s.groups < 1 || s.groups > 16) throw new Error('Groups must be between 1 and 16');
    if (teamCount < s.groups * 2) throw new Error(`${s.groups} groups need at least ${s.groups * 2} teams`);
    if (s.advance < 1) throw new Error('At least 1 team per group must go through');
    if (s.groups * s.advance < 2) throw new Error('At least 2 teams must reach the knockout');
  }
  return s;
}

// Default group for seed i (0-based): snake order A B C C B A A B C ...
function snakeGroup(i, groups) {
  const row = Math.floor(i / groups);
  const col = i % groups;
  return row % 2 === 0 ? col : groups - 1 - col;
}

function cleanTeams(list, groups, oldTeams = []) {
  const byId = new Map(oldTeams.map((tm) => [tm.id, tm]));
  const names = new Set();
  let nextColor = oldTeams.reduce((mx, tm) => Math.max(mx, (tm.color ?? -1) + 1), 0);
  const out = [];
  (list || []).forEach((raw) => {
    const name = String((raw && raw.name) ?? raw ?? '').trim().slice(0, 60);
    if (!name) return;
    if (names.has(name.toLowerCase())) throw new Error(`"${name}" is listed twice`);
    names.add(name.toLowerCase());
    const old = raw && raw.id ? byId.get(raw.id) : null;
    out.push({ id: old ? old.id : id(), name, color: old ? old.color : nextColor++, group: raw && Number.isInteger(raw.group) ? raw.group : null });
  });
  if (out.length < 2) throw new Error('At least 2 teams are required');
  if (out.length > 128) throw new Error('At most 128 teams are supported');
  out.forEach((tm, i) => {
    if (!(Number.isInteger(tm.group) && tm.group >= 0 && tm.group < groups)) tm.group = snakeGroup(i, groups);
  });
  for (let g = 0; g < groups; g++) {
    const n = out.filter((tm) => tm.group === g).length;
    if (groups > 1 && n < 2) throw new Error(`${groupName(g)} needs at least 2 teams`);
  }
  return out;
}

function createTournament(input) {
  const names = (input.teamNames || []).map((s) => String(s).trim()).filter(Boolean);
  const unique = [...new Set(names)];
  const s = cleanSettings({ ...input, format: input.format }, unique.length);
  let list = unique.map((name) => ({ name }));
  if (input.randomize) list = shuffle(list);
  const t = { id: id(), ...s, teams: cleanTeams(list, s.groups), matches: [], createdAt: Date.now() };
  if (s.format === 'group_ko') checkAdvance(t);
  buildMatches(t);
  return t;
}

function checkAdvance(t) {
  const smallest = Math.min(...Array.from({ length: t.groups }, (_, g) => t.teams.filter((tm) => tm.group === g).length));
  if (t.advance > smallest) throw new Error(`Only ${smallest} teams in the smallest group, so at most ${smallest} can go through`);
}

// True once any real match has begun (scores, clock or result).
function isStarted(t) {
  return t.matches.some((m) => m.status === 'live' || m.status === 'done' || m.scoreA || m.scoreB || m.timer.elapsed > 0 || m.timer.startedAt);
}

const STRUCTURE = ['format', 'courts', 'startTime', 'breakMin', 'groups', 'advance', 'thirdPlace', 'fifthPlace', 'grandFinalReset'];

// Change settings and participants. Before the first match starts anything can change and the
// bracket is rebuilt. Afterwards only the name, team names and the time limit can change.
function updateSetup(t, input) {
  const started = isStarted(t);
  const teamsIn = Array.isArray(input.teams) ? input.teams : t.teams;
  const s = cleanSettings({ ...t, ...input }, teamsIn.length);

  if (started) {
    const changed = STRUCTURE.filter((k) => s[k] !== t[k]);
    const sameTeams = teamsIn.length === t.teams.length && teamsIn.every((tm, i) => tm.id === t.teams[i].id && (t.format !== 'group_ko' || tm.group === undefined || tm.group === t.teams[i].group));
    if (changed.length || !sameTeams) throw new Error('The tournament has started, so teams, positions and the format are locked. You can still rename teams and change the time limit.');
    const renamed = cleanTeams(teamsIn.map((tm, i) => ({ ...tm, group: t.teams[i].group })), t.groups, t.teams);
    renamed.forEach((tm, i) => (t.teams[i].name = tm.name));
    t.name = s.name;
    if (s.durationSec !== t.durationSec) applyAction(t, 'setDefaultDuration', { seconds: s.durationSec });
    return { rebuilt: false };
  }

  // A new format or number of groups re-splits teams into groups unless groups were given.
  const regroup = s.format !== t.format || s.groups !== t.groups;
  const list = regroup && !Array.isArray(input.teams) ? teamsIn.map(({ group, ...tm }) => tm) : teamsIn;
  const teams = cleanTeams(list, s.groups, t.teams);
  const next = { ...t, ...s, teams };
  if (s.format === 'group_ko') checkAdvance(next);
  Object.assign(t, s, { teams });
  buildMatches(t);
  return { rebuilt: true };
}

/* ---------------- playing ---------------- */

function findMatch(t, matchId) {
  const m = t.matches.find((x) => x.id === matchId);
  if (!m) throw new Error('Match not found');
  return m;
}

function timerRemaining(timer, now) {
  const run = timer.startedAt ? now - timer.startedAt : 0;
  return timer.duration - timer.elapsed - run;
}

function pauseTimer(m, now) {
  if (m.timer.startedAt) {
    m.timer.elapsed += now - m.timer.startedAt;
    m.timer.startedAt = null;
  }
}

function assertPlayable(m) {
  if (m.status === 'bye') throw new Error('This is a bye');
  if (m.status === 'done') throw new Error('Match is finished. Reopen it to make changes.');
  if (!m.teamA || !m.teamB) throw new Error('Waiting for both teams');
}

const started = (m) => m && (m.status === 'live' || m.status === 'done');

// After group games change, fill (or clear) the knockout slots that come from group placings.
function resolveGroups(t) {
  if (t.format !== 'group_ko') return;
  const tables = groupStandings(t);
  for (const m of t.matches) {
    if (m.stage !== 'ko') continue;
    for (const slot of ['A', 'B']) {
      const src = m['src' + slot];
      if (!src || src.group === undefined) continue;
      const table = tables[src.group];
      const want = table && table.complete ? (table.rows[src.rank - 1] || {}).teamId || null : null;
      if (m['team' + slot] === want) continue;
      if (started(m)) continue; // never change a match that is already being played
      m['team' + slot] = want;
      if (m.status === 'bye') settleBye(t, m);
    }
  }
}

const koStarted = (t) => t.matches.some((m) => m.stage !== 'group' && started(m));

// Apply an action from a scorer/admin. Mutates t. Throws on an invalid action.
function applyAction(t, type, p = {}, now = Date.now()) {
  if (type === 'setDefaultDuration') {
    const dur = Math.round(Number(p.seconds));
    if (!Number.isFinite(dur) || dur < 10 || dur > 6 * 3600) throw new Error('Invalid duration');
    t.durationSec = dur;
    // Apply to matches whose timer hasn't been touched yet.
    t.matches.forEach((m) => {
      if (m.status === 'pending' && m.timer.elapsed === 0 && !m.timer.startedAt) m.timer.duration = dur * 1000;
    });
    return;
  }

  const m = findMatch(t, p.matchId);
  switch (type) {
    case 'score': {
      assertPlayable(m);
      const key = p.team === 'A' ? 'scoreA' : p.team === 'B' ? 'scoreB' : null;
      if (!key) throw new Error('Invalid team');
      const delta = Math.round(Number(p.delta));
      if (!Number.isFinite(delta) || Math.abs(delta) > 100) throw new Error('Invalid delta');
      m[key] = Math.max(0, m[key] + delta);
      if (m.status === 'pending') m.status = 'live';
      break;
    }
    case 'setScore': {
      assertPlayable(m);
      const a = Math.round(Number(p.scoreA));
      const b = Math.round(Number(p.scoreB));
      if (![a, b].every((x) => Number.isFinite(x) && x >= 0 && x < 100000)) throw new Error('Invalid score');
      m.scoreA = a;
      m.scoreB = b;
      if (m.status === 'pending') m.status = 'live';
      break;
    }
    case 'timerStart':
      assertPlayable(m);
      if (!m.timer.startedAt) m.timer.startedAt = now;
      m.status = 'live';
      break;
    case 'timerPause':
      pauseTimer(m, now);
      break;
    case 'timerReset':
      if (m.status === 'done') throw new Error('Match is finished');
      m.timer.elapsed = 0;
      m.timer.startedAt = null;
      break;
    case 'timerAdjust': {
      if (m.status === 'done') throw new Error('Match is finished');
      const s = Math.round(Number(p.seconds));
      if (!Number.isFinite(s) || Math.abs(s) > 3600) throw new Error('Invalid adjustment');
      m.timer.duration = Math.max(1000, m.timer.duration + s * 1000);
      break;
    }
    case 'setCourt':
      m.court = String(p.court || '').trim().slice(0, 30);
      if (p.time !== undefined) {
        const tm = String(p.time || '').trim();
        if (tm && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(tm)) throw new Error('Time must look like 13:00');
        m.time = tm;
      }
      break;
    case 'finish': {
      assertPlayable(m);
      let winner = null;
      if (m.scoreA > m.scoreB) winner = m.teamA;
      else if (m.scoreB > m.scoreA) winner = m.teamB;
      else if (p.winner === 'A') winner = m.teamA;
      else if (p.winner === 'B') winner = m.teamB;
      if (!winner && m.stage !== 'group') throw new Error('Scores are tied. Pick a winner (tie-break) to finish.');
      pauseTimer(m, now);
      m.status = 'done';
      m.winner = winner; // null = draw (group games only)
      if (m.next) setSlot(t, m.next, winner);
      if (m.loserNext) setSlot(t, m.loserNext, winner === m.teamA ? m.teamB : m.teamA);
      settleReset(t, m);
      resolveGroups(t);
      break;
    }
    case 'reopen': {
      if (m.status !== 'done') throw new Error('Match is not finished');
      // Look through any automatic byes to the first real match that depends on this result.
      const targets = [];
      const follow = (ref) => {
        if (!ref) return;
        const nm = findMatch(t, ref.matchId);
        targets.push(nm);
        if (nm.status === 'bye') follow(nm.next);
      };
      follow(m.next);
      follow(m.loserNext);
      if (m.reset) targets.push(findMatch(t, m.reset));
      if (targets.some(started)) throw new Error('A match that depends on this result has already started. Reopen that one first.');
      if (m.stage === 'group' && t.format === 'group_ko' && koStarted(t)) throw new Error('The knockout stage has already started, so group results are locked.');
      if (m.next) setSlot(t, m.next, null);
      if (m.loserNext) setSlot(t, m.loserNext, null);
      m.status = 'live';
      m.winner = null;
      settleReset(t, m);
      resolveGroups(t);
      break;
    }
    default:
      throw new Error('Unknown action');
  }
}

/* ---------------- standings ---------------- */

// Ranking: points, then score difference, then total points scored, then head-to-head
// (results between the teams still level), then the organiser's decision (t.tieOrder[key],
// e.g. after a play-off or coin toss), then name. Each row in a group of teams level on
// points gets `tb`: what separated it ('diff' | 'pf' | 'h2h' | 'manual' | 'name').
function table(t, teams, matches, key = 'all') {
  const rows = new Map(teams.map((tm) => [tm.id, { teamId: tm.id, name: tm.name, played: 0, won: 0, drawn: 0, lost: 0, pf: 0, pa: 0, points: 0 }]));
  for (const m of matches) {
    if (m.status !== 'done' || !m.teamA || !m.teamB) continue;
    const a = rows.get(m.teamA);
    const b = rows.get(m.teamB);
    if (!a || !b) continue;
    a.played++; b.played++;
    a.pf += m.scoreA; a.pa += m.scoreB;
    b.pf += m.scoreB; b.pa += m.scoreA;
    if (m.winner === m.teamA) { a.won++; b.lost++; a.points += 3; }
    else if (m.winner === m.teamB) { b.won++; a.lost++; b.points += 3; }
    else { a.drawn++; b.drawn++; a.points++; b.points++; }
  }
  const list = [...rows.values()].map((r) => ({ ...r, diff: r.pf - r.pa, tb: null, h2hPts: 0, h2hDiff: 0 }));
  const manual = (t.tieOrder && t.tieOrder[key]) || [];
  const level = (x, y) => x.points === y.points && x.diff === y.diff && x.pf === y.pf;
  list.sort((x, y) => y.points - x.points || y.diff - x.diff || y.pf - x.pf);

  // Teams level on points, difference and points scored: head-to-head, then organiser, then name.
  for (let i = 0; i < list.length; ) {
    let j = i;
    while (j + 1 < list.length && level(list[j + 1], list[i])) j++;
    if (j > i) {
      const cluster = list.slice(i, j + 1);
      const ids = new Set(cluster.map((r) => r.teamId));
      for (const m of matches) {
        if (m.status !== 'done' || !ids.has(m.teamA) || !ids.has(m.teamB)) continue;
        const a = cluster.find((r) => r.teamId === m.teamA);
        const b = cluster.find((r) => r.teamId === m.teamB);
        a.h2hDiff += m.scoreA - m.scoreB;
        b.h2hDiff += m.scoreB - m.scoreA;
        if (m.winner === m.teamA) a.h2hPts += 3;
        else if (m.winner === m.teamB) b.h2hPts += 3;
        else { a.h2hPts++; b.h2hPts++; }
      }
      const mi = (r) => (manual.includes(r.teamId) ? manual.indexOf(r.teamId) : Infinity);
      cluster.sort((x, y) => y.h2hPts - x.h2hPts || y.h2hDiff - x.h2hDiff || mi(x) - mi(y) || x.name.localeCompare(y.name));
      cluster.forEach((r) => {
        const h2hSame = cluster.filter((x) => x.h2hPts === r.h2hPts && x.h2hDiff === r.h2hDiff);
        if (h2hSame.length === 1) r.tb = 'h2h';
        else r.tb = h2hSame.every((x) => mi(x) !== Infinity) ? 'manual' : 'name';
      });
      list.splice(i, cluster.length, ...cluster);
    }
    i = j + 1;
  }
  // Teams level on points but separated earlier: by difference or points scored.
  for (let i = 0; i < list.length; ) {
    let j = i;
    while (j + 1 < list.length && list[j + 1].points === list[i].points) j++;
    const pts = list.slice(i, j + 1);
    if (pts.length > 1) {
      pts.forEach((r) => {
        if (r.tb) return;
        r.tb = pts.filter((x) => x.diff === r.diff).length === 1 ? 'diff' : 'pf';
      });
    }
    i = j + 1;
  }
  // Nothing to explain before a team has played.
  list.forEach((r) => { if (!r.played) r.tb = null; });
  return list;
}

// Organiser sets the order for teams level on everything (after a play-off or coin toss).
// key is the group index, or 'all' for a round robin.
function setTieOrder(t, key, order) {
  if (!Array.isArray(order) || order.some((x) => !t.teams.find((tm) => tm.id === x))) throw new Error('Unknown team');
  if (!t.tieOrder) t.tieOrder = {};
  t.tieOrder[key] = order.slice(0, 64);
  resolveGroups(t);
}

// League table over all group-stage games (used for round robin).
function standings(t) {
  return table(t, t.teams, t.matches.filter((m) => m.stage === 'group'));
}

// One table per group, with `complete` once every game in the group is finished.
function groupStandings(t) {
  if (t.format !== 'group_ko') return [];
  return Array.from({ length: t.groups }, (_, g) => {
    const ms = t.matches.filter((m) => m.stage === 'group' && m.group === g);
    return { group: g, name: groupName(g), complete: ms.length > 0 && ms.every((m) => m.status === 'done'), rows: table(t, t.teams.filter((tm) => tm.group === g), ms, String(g)) };
  });
}

// Final placings once the knockout games are decided: [{ place, teamId }].
function placings(t) {
  if (t.format === 'double_elim') return placingsDouble(t);
  const ko = t.matches.filter((m) => m.stage === 'ko');
  if (!ko.length) return [];
  const finalRound = Math.max(...ko.map((m) => m.round));
  const out = [];
  const add = (m, place) => {
    if (!m || m.status !== 'done' || !m.winner) return;
    out.push({ place, teamId: m.winner });
    out.push({ place: place + 1, teamId: m.winner === m.teamA ? m.teamB : m.teamA });
  };
  add(ko.find((m) => m.round === finalRound), 1);
  add(t.matches.find((m) => m.label === '3rd place'), 3);
  add(t.matches.find((m) => m.label === '5th place'), 5);
  return out;
}

// Double elimination: grand final (or its reset) gives 1st/2nd, the losers final 3rd,
// the losers semi-final 4th.
function placingsDouble(t) {
  const gf = t.matches.find((m) => m.stage === 'gf' && m.round === 1);
  const reset = t.matches.find((m) => m.stage === 'gf' && m.round === 2);
  const out = [];
  const decider = reset && reset.status === 'done' ? reset : gf && gf.status === 'done' && (!reset || reset.status === 'bye') ? gf : null;
  if (decider && decider.winner) {
    out.push({ place: 1, teamId: decider.winner });
    out.push({ place: 2, teamId: decider.winner === decider.teamA ? decider.teamB : decider.teamA });
  }
  const lb = t.matches.filter((m) => m.stage === 'lb' && m.status === 'done' && m.winner);
  const lbRounds = t.matches.filter((m) => m.stage === 'lb').map((m) => m.round);
  const last = lbRounds.length ? Math.max(...lbRounds) : 0;
  const loserOf = (m) => (m.winner === m.teamA ? m.teamB : m.teamA);
  const lbFinal = lb.find((m) => m.round === last);
  if (lbFinal) out.push({ place: 3, teamId: loserOf(lbFinal) });
  const lbSemi = lb.find((m) => m.round === last - 1 && t.matches.filter((x) => x.stage === 'lb' && x.round === last - 1).length === 1);
  if (lbSemi) out.push({ place: 4, teamId: loserOf(lbSemi) });
  return out.sort((a, b) => a.place - b.place);
}

// Bring tournaments saved by older versions up to date.
function migrate(t) {
  for (const m of t.matches) {
    if (!m.stage) m.stage = t.format === 'single_elim' ? 'ko' : 'group';
    if (m.group === undefined) m.group = null;
  }
  if (t.groups === undefined) t.groups = 1;
  if (t.advance === undefined) t.advance = 2;
  if (t.breakMin === undefined) t.breakMin = 0;
  t.thirdPlace = !!t.thirdPlace;
  if (t.grandFinalReset === undefined) t.grandFinalReset = true;
  t.fifthPlace = !!t.fifthPlace;
  if (t.courts === undefined) t.courts = 1;
  if (t.startTime === undefined) t.startTime = '';
  t.teams.forEach((tm, i) => {
    if (tm.group === undefined || tm.group === null) tm.group = 0;
    if (tm.color === undefined) tm.color = i;
  });
  return t;
}

module.exports = {
  migrate, setTieOrder,
  createTournament, updateSetup, applyAction, standings, groupStandings, placings, isStarted,
  seedOrder, timerRemaining, groupName, ordinal, snakeGroup, FORMATS,
};
