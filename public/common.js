/* Shared client helpers: socket, clock sync, sign-in, formatting and the neon UI renderers. */
(function () {
  const socket = io();
  let offset = 0; // serverNow - Date.now()

  function syncClock() {
    const t0 = Date.now();
    socket.emit('time', (serverNow) => {
      const t1 = Date.now();
      offset = serverNow + (t1 - t0) / 2 - t1;
    });
  }
  socket.on('connect', syncClock);

  // Live updates. The server sends the full data once ('state'), then small 'patch' messages
  // with only the games that changed. Patches are merged here and the page's own 'state'
  // handlers are called with the merged data, so pages don't need to know about patches.
  // If a patch is missed (version gap), ask for the full data again.
  let live = null;
  let rerender = null;
  socket.on('state', (s) => { live = s; s.changed = null; });
  socket.on('patch', (p) => {
    if (!live || !live.tournament || live.tournament.id !== p.tid) return;
    if (p.v !== live.v + 1) { socket.emit('join', p.tid); return; }
    live.v = p.v;
    live.serverNow = p.serverNow;
    const byId = new Map(live.tournament.matches.map((m, i) => [m.id, i]));
    const changed = (live.changed && rerender) ? live.changed : { ids: new Set(), status: false };
    for (const m of p.matches) {
      const i = byId.get(m.id);
      if (i === undefined) { socket.emit('join', p.tid); return; }
      const old = live.tournament.matches[i];
      if (old.status !== m.status || old.teamA !== m.teamA || old.teamB !== m.teamB) changed.status = true;
      changed.ids.add(m.id);
      live.tournament.matches[i] = m;
    }
    if ('standings' in p || 'groups' in p || 'placings' in p) changed.tables = true;
    live.changed = changed;
    for (const k of ['standings', 'groups', 'placings', 'started']) if (k in p) live[k] = p[k];
    // Several quick taps re-draw the page once (big tournaments have hundreds of games).
    if (rerender) return;
    rerender = requestAnimationFrame(() => {
      rerender = null;
      socket.listeners('state').forEach((fn) => { if (fn !== keep) fn(live); });
      live.changed = null;
    });
  });
  const keep = socket.listeners('state')[0];
  setInterval(syncClock, 60000);
  const now = () => Date.now() + offset;

  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /* ---------- time ---------- */
  function remaining(timer) {
    const run = timer.startedAt ? now() - timer.startedAt : 0;
    return timer.duration - timer.elapsed - run;
  }
  function fmtClock(ms) {
    const over = ms < 0;
    const total = Math.ceil(Math.abs(ms) / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return (over ? '+' : '') + (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
  }
  function fmtDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return s ? `${m}m ${s}s` : `${m} min`;
  }

  /* ---------- icons ---------- */
  const PALETTE = ['#3b82f6', '#ef4444', '#22c55e', '#eab308', '#a855f7', '#06b6d4', '#f97316', '#ec4899', '#14b8a6', '#8b5cf6', '#84cc16', '#f43f5e'];
  const ICONS = {
    trophy: '<path d="M7 4h10v3a5 5 0 0 1-10 0V4Z"/><path d="M7 5H4v1a3 3 0 0 0 3 3M17 5h3v1a3 3 0 0 1-3 3M12 12v4M8 20h8M9 16h6v4H9z"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14a5 5 0 0 1 5 5"/>',
    court: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M12 5v14"/><circle cx="12" cy="12" r="2.5"/><path d="M3 9h3v6H3M21 9h-3v6h3"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    play: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l6-3.5z" fill="currentColor"/>',
    chart: '<path d="M5 20V11M12 20V5M19 20v-7"/>',
    bracket: '<path d="M4 5h5v6H4M4 13h5v6H4M9 8h4v8H9M13 12h7"/>',
    list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    home: '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>',
    tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>',
    expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    sound: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
    mute: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="m16 9 5 6M21 9l-5 6"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  };
  const icon = (name, cls = '') =>
    `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

  function teamOf(t, teamId) {
    return teamId ? t.teams.find((x) => x.id === teamId) || null : null;
  }
  function teamName(t, teamId) {
    const tm = teamOf(t, teamId);
    return tm ? tm.name : null;
  }
  function teamColor(t, teamId) {
    const tm = teamOf(t, teamId);
    if (!tm) return '#4b5563';
    const i = Number.isInteger(tm.color) ? tm.color : t.teams.indexOf(tm);
    return PALETTE[i % PALETTE.length];
  }
  function shield(color) {
    return `<svg class="shield" viewBox="0 0 24 28" aria-hidden="true"><path d="M12 1.5 21.5 5v8c0 6.8-4.6 11.6-9.5 13.5C7.1 24.6 2.5 19.8 2.5 13V5Z" fill="${color}" stroke="rgba(255,255,255,.55)" stroke-width="1.2"/><path d="M12 4.5 18.8 7v6c0 4.8-3.1 8.4-6.8 10Z" fill="rgba(255,255,255,.22)"/></svg>`;
  }
  const teamShield = (t, id) => shield(teamColor(t, id));

  const GROUP_LETTERS = 'ABCDEFGHIJKLMNOP';
  const groupName = (g) => 'Group ' + (GROUP_LETTERS[g] || g + 1);
  const ordinal = (n) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
  const stageOf = (t, m) => m.stage || (t.format === 'single_elim' ? 'ko' : 'group');

  // Knockout round names: Final, Semifinals, Quarterfinals, Round of 16, ...
  function koRoundName(t, round, singular = false) {
    const ko = t.matches.filter((m) => stageOf(t, m) === 'ko');
    const total = Math.max(...ko.map((m) => m.round));
    const left = total - round;
    if (t.format === 'double_elim') {
      if (left === 0) return 'Winners Final';
      if (left === 1) return singular ? 'Winners Semifinal' : 'Winners Semifinals';
      return 'Winners Round ' + round;
    }
    if (left === 0) return 'Final';
    if (left === 1) return singular ? 'Semifinal' : 'Semifinals';
    if (left === 2) return singular ? 'Quarterfinal' : 'Quarterfinals';
    return 'Round of ' + 2 ** (left + 1);
  }
  // Losers bracket (double elimination): "Losers Round 1" ... "Losers Final".
  // Rounds made up only of byes are skipped, so numbering follows the games actually played.
  function lbRoundName(t, round) {
    const lb = t.matches.filter((m) => m.stage === 'lb');
    const total = Math.max(...lb.map((m) => m.round));
    if (round === total) return 'Losers Final';
    const played = [...new Set(lb.filter((m) => m.status !== 'bye').map((m) => m.round))].sort((a, b) => a - b);
    const pos = played.indexOf(round);
    return 'Losers Round ' + (pos >= 0 ? pos + 1 : round);
  }
  function roundName(t, round) {
    if (t.format !== 'single_elim' && t.matches.some((m) => m.round === round && stageOf(t, m) === 'group')) return 'Round ' + String(round).padStart(2, '0');
    return koRoundName(t, round);
  }
  // Label for one match: "Group A · Round 01", "Semifinals", "3rd place", ...
  function matchLabel(t, m) {
    const st = stageOf(t, m);
    if (st === 'placement' || st === 'gf') return m.label;
    if (st === 'ko') return koRoundName(t, m.round);
    if (st === 'lb') return lbRoundName(t, m.round);
    const rn = 'Round ' + String(m.round).padStart(2, '0');
    return t.format === 'group_ko' && m.group !== null && m.group !== undefined ? `${groupName(m.group)} · ${rn}` : rn;
  }
  // Colour group for a match's stage: group, early knockout, quarterfinal, semifinal, final,
  // placement game, losers bracket. Used for labels, card edges and schedule tags.
  function stageClass(t, m) {
    const st = stageOf(t, m);
    if (st === 'group') return 's-group';
    if (st === 'placement') return 's-place';
    if (st === 'lb') return 's-lb';
    if (st === 'gf') return 's-final';
    const ko = t.matches.filter((x) => stageOf(t, x) === 'ko');
    const left = Math.max(...ko.map((x) => x.round)) - m.round;
    return left === 0 ? 's-final' : left === 1 ? 's-semi' : left === 2 ? 's-qf' : 's-early';
  }
  const stageTag = (t, m, extra = '') => `<span class="stage-tag ${stageClass(t, m)} ${extra}">${esc(matchLabel(t, m))}</span>`;

  // Short name of a specific match, e.g. "Semifinal 2".
  function matchShort(t, m) {
    const st = stageOf(t, m);
    if (st === 'placement') {
      const same = t.matches.filter((x) => x.label === m.label);
      return same.length > 1 ? `${m.label} game ${same.indexOf(m) + 1}` : m.label;
    }
    if (st === 'gf') return m.label;
    const same = t.matches.filter((x) => stageOf(t, x) === st && x.round === m.round && x.status !== 'bye').sort((a, b) => a.index - b.index);
    const name = st === 'lb' ? lbRoundName(t, m.round) : koRoundName(t, m.round, true);
    if (same.length <= 1) return name;
    const n = same.indexOf(m) + 1 || m.index + 1;
    return /\d$/.test(name) ? `${name} · Game ${n}` : `${name} ${n}`;
  }
  // What fills an empty slot: "1st Group A", "Loser of Semifinal 1", ...
  function srcLabel(t, src) {
    if (!src) return null;
    if (src.group !== undefined) return `${ordinal(src.rank)} ${groupName(src.group)}`;
    const ref = t.matches.find((x) => x.id === (src.loser || src.winner));
    if (!ref) return null;
    return `${src.loser ? 'Loser' : 'Winner'} of ${matchShort(t, ref)}`;
  }
  const courtLabel = (m) => m.court || 'Main Court';

  /* ---------- live clocks ---------- */
  const timerHtml = (m, cls = '') => `<span class="clock ${cls}" data-timer="${m.id}"></span>`;
  let current = null;
  function tickTimers() {
    if (current) {
      document.querySelectorAll('[data-timer]').forEach((el) => {
        const m = current.matches.find((x) => x.id === el.dataset.timer);
        if (!m) return;
        const ms = remaining(m.timer);
        el.textContent = fmtClock(ms);
        el.classList.toggle('running', !!m.timer.startedAt);
        el.classList.toggle('low', ms <= 30000 && ms > 0 && m.status !== 'done');
        el.classList.toggle('over', ms <= 0 && m.status !== 'done');
      });
    }
    requestAnimationFrame(tickTimers);
  }
  requestAnimationFrame(tickTimers);

  /* ---------- match pieces ---------- */
  function scoreBox(m, side) {
    if (m.status === 'bye' || (m.status === 'pending' && !m.scoreA && !m.scoreB)) return '<span class="sbox empty">–</span>';
    const mine = side === 'A' ? m.scoreA : m.scoreB;
    const id = side === 'A' ? m.teamA : m.teamB;
    const cls = m.status === 'done' ? (m.winner === id ? 'win' : m.winner ? 'lose' : 'draw') : '';
    return `<span class="sbox ${cls}">${mine}</span>`;
  }

  function teamLine(t, m, side) {
    const id = side === 'A' ? m.teamA : m.teamB;
    const name = teamName(t, id);
    const src = side === 'A' ? m.srcA : m.srcB;
    const dead = side === 'A' ? m.deadA : m.deadB;
    const label = name ? esc(name) : dead ? 'BYE' : esc(srcLabel(t, src) || 'TBD');
    const lose = m.status === 'done' && m.winner && m.winner !== id;
    return `<div class="tline ${name ? '' : 'tbd'} ${lose ? 'lose' : ''}" data-team="${id || ''}">${teamShield(t, id)}<span class="tn">${label}</span>${scoreBox(m, side)}</div>`;
  }

  function chip(m) {
    const bits = [];
    if (m.court) bits.push(icon('court') + esc(m.court));
    if (m.time) bits.push(esc(m.time));
    return bits.length ? `<div class="chip ${m.status === 'live' ? 'live' : ''}">${bits.join(' <i>|</i> ')}</div>` : '';
  }

  function matchCard(t, m, { link, showChip = true, showStage = false } = {}) {
    const meta = [];
    if (m.status === 'live') meta.push('<span class="badge live">LIVE</span>' + timerHtml(m));
    else if (m.status === 'pending' && m.teamA && m.teamB) meta.push(`<span class="muted">${m.time && !showChip ? icon('clock') + esc(m.time) : 'Time limit'}</span>` + timerHtml(m, 'idle'));
    else if (m.status === 'done') meta.push('<span class="badge done">FINAL</span>');
    const tag = link ? 'a' : 'div';
    return `<${tag}${link ? ` href="${link}"` : ''} class="mcard ${m.status} ${stageClass(t, m)}" data-id="${m.id}" data-kind="card" data-stage="${showStage ? 1 : 0}" data-chip="${showChip ? 1 : 0}">
      ${showStage ? `<div class="stage-band">${esc(matchLabel(t, m))}</div>` : ''}
      ${showChip ? chip(m) : ''}
      ${teamLine(t, m, 'A')}${teamLine(t, m, 'B')}
      ${meta.length ? `<div class="meta">${meta.join('')}</div>` : ''}
    </${tag}>`;
  }

  /* ---------- views ---------- */
  function renderBracket(t) {
    const koMatches = t.matches.filter((m) => stageOf(t, m) === 'ko');
    if (!koMatches.length) return '';
    const rounds = [...new Set(koMatches.map((m) => m.round))].sort((a, b) => a - b);
    const last = rounds[rounds.length - 1];
    const cols = rounds.map((r) => {
      const ms = koMatches.filter((m) => m.round === r).sort((a, b) => a.index - b.index);
      let body;
      if (r === last) body = `<div class="slot">${matchCard(t, ms[0])}</div>`;
      else {
        const pairs = [];
        for (let i = 0; i < ms.length; i += 2) {
          pairs.push(`<div class="pair"><div class="slot">${matchCard(t, ms[i])}</div><div class="slot">${ms[i + 1] ? matchCard(t, ms[i + 1]) : ''}</div></div>`);
        }
        body = pairs.join('');
      }
      return `<div class="round"><h3 class="stage-head ${stageClass(t, ms[0])}">${koRoundName(t, r)}</h3><div class="round-body">${body}</div></div>`;
    });
    const final = koMatches.find((m) => m.round === last);
    const champ = final && final.status === 'done' && final.winner
      ? `<div class="round champion"><h3>Champion</h3><div class="round-body"><div class="slot"><div class="champ">${icon('trophy')}<span>${esc(teamName(t, final.winner))}</span></div></div></div></div>`
      : '';
    const place = t.matches.filter((m) => stageOf(t, m) === 'placement' && m.status !== 'bye').sort((a, b) => a.round - b.round || b.index - a.index);
    const placeHtml = place.length
      ? `<div class="section-title" style="margin-top:8px">${icon('trophy')} Placement games</div><div class="round-grid">${place.map((m) => `<section class="glass round-card ${m.status === 'done' ? 'complete' : ''}"><h3 class="stage-head ${stageClass(t, m)}">${esc(matchShort(t, m))}</h3>${matchCard(t, m)}</section>`).join('')}</div>`
      : '';
    if (t.format === 'double_elim') return `<div class="section-title">${icon('bracket')} Winners bracket</div><div class="bracket">${cols.join('')}</div>${renderLosers(t)}`;
    return `<div class="bracket">${cols.join('')}${champ}</div>${placeHtml}`;
  }

  // Double elimination: losers bracket columns, then the grand final (and reset if played).
  function renderLosers(t) {
    const lb = t.matches.filter((m) => m.stage === 'lb');
    const rounds = [...new Set(lb.map((m) => m.round))].sort((a, b) => a - b);
    const cols = rounds.map((r) => {
      const ms = lb.filter((m) => m.round === r).sort((a, b) => a.index - b.index);
      const shown = ms.filter((m) => m.status !== 'bye');
      if (!shown.length) return '';
      return `<div class="round lb-round"><h3>${lbRoundName(t, r)}</h3><div class="round-body">${shown.map((m) => `<div class="slot">${matchCard(t, m)}</div>`).join('')}</div></div>`;
    }).join('');
    const gf = t.matches.filter((m) => m.stage === 'gf' && m.status !== 'bye').sort((a, b) => a.round - b.round);
    const reset = t.matches.find((m) => m.stage === 'gf' && m.round === 2);
    const decider = reset && reset.status === 'done' ? reset : t.matches.find((m) => m.stage === 'gf' && m.round === 1 && m.status === 'done' && (!reset || reset.status === 'bye'));
    const champ = decider && decider.winner ? `<div class="round champion"><h3>Champion</h3><div class="round-body"><div class="slot"><div class="champ">${icon('trophy')}<span>${esc(teamName(t, decider.winner))}</span></div></div></div></div>` : '';
    const gfCols = gf.map((m) => `<div class="round gf-round"><h3>${esc(m.label)}</h3><div class="round-body"><div class="slot">${matchCard(t, m)}</div></div></div>`).join('');
    return (cols ? `<div class="section-title" style="margin-top:6px">${icon('bracket')} Losers bracket <span class="muted" style="font-size:13px;font-weight:500">lose here and you're out</span></div><div class="bracket">${cols}</div>` : '')
      + `<div class="section-title" style="margin-top:6px">${icon('trophy')} Grand final${reset ? ' <span class="muted" style="font-size:13px;font-weight:500">a reset game is played if the losers-bracket team wins</span>' : ''}</div><div class="bracket">${gfCols}${champ}</div>`;
  }

  // Group stage: one card per group with its table (qualifying places highlighted) and games.
  function renderGroups(t, groups, opts = {}) {
    if (!groups || !groups.length) return '';
    return `<div class="group-grid">${groups.map((g) => {
      const ms = t.matches.filter((m) => stageOf(t, m) === 'group' && m.group === g.group);
      const tb = tieBreaks(g.rows);
      return `<section class="glass group-card">
        <h3 class="group-head">${icon('users')} ${esc(g.name)}${g.complete ? '<span class="badge green">DONE</span>' : ''}</h3>
        <div class="mini-wrap"><table class="standings mini"><thead><tr><th>#</th><th class="l">Team</th><th>P</th><th>W/D/L</th><th title="Points scored – conceded">Agg</th><th>+/-</th><th>Pts</th></tr></thead>
        <tbody>${g.rows.map((r, i) => `<tr class="${i < t.advance ? 'qual' : ''}">
          <td><span class="rank">${i + 1}</span></td>
          <td class="l"><span class="tcell">${teamShield(t, r.teamId)}<b>${esc(r.name)}</b>${tbBadge(r)}${i < t.advance && g.complete ? '<span class="q-tag">Q</span>' : ''}</span></td>
          <td>${r.played}</td><td class="wdl"><span class="w">${r.won}</span>/<span class="d">${r.drawn}</span>/<span class="lo">${r.lost}</span></td>
          ${aggCell(r, tb)}${diffCell(r, tb)}<td><b class="pts">${r.points}</b></td></tr>`).join('')}</tbody></table></div>
        <p class="muted" style="font-size:12px;margin:6px 4px 4px">Top ${t.advance} go through to the knockout.</p>
        ${tieNote(tb)}
        ${ms.map((m) => matchCard(t, m, { showStage: true, ...(opts.link ? { link: opts.link(m) } : {}) })).join('')}
      </section>`;
    }).join('')}</div>`;
  }

  // Explain how teams level on points were separated. Ranking rule (same as the server):
  // points, then score difference (+/-), then total points scored, then name.
  // Returns { cell: Map(teamId -> 'diff' | 'pf' | 'name'), notes: [html] }.
  function tieBreaks(rows) {
    // The server marks each row in a group of teams level on points with what separated it
    // (r.tb): 'diff', 'pf', 'h2h', 'manual' (organiser decision) or 'name' (still level).
    const cell = new Map();
    const notes = [];
    const sign = (n) => (n > 0 ? '+' : '') + n;
    for (let i = 0; i < rows.length; ) {
      let j = i;
      while (j + 1 < rows.length && rows[j + 1].points === rows[i].points) j++;
      const group = rows.slice(i, j + 1);
      i = j + 1;
      if (group.length < 2 || !group.some((r) => r.played)) continue;
      group.forEach((r) => cell.set(r.teamId, r.tb));
      const list = group.map((r) => `<b>${esc(r.name)}</b> (${sign(r.diff)}, scored ${r.pf})`).join(', ');
      const kinds = new Set(group.map((r) => r.tb));
      const parts = [];
      if (kinds.has('diff')) parts.push('<b>score difference (+/-)</b>');
      if (kinds.has('pf')) parts.push('<b>total points scored</b>');
      if (kinds.has('h2h')) parts.push('<b>head-to-head</b> (results between these teams)');
      let why = parts.length ? `Separated by ${parts.join(', then ')}.` : '';
      const manual = group.filter((r) => r.tb === 'manual');
      const still = group.filter((r) => r.tb === 'name');
      if (manual.length) why += ` ${manual.map((r) => esc(r.name)).join(', ')}: level on everything, <b>order decided by the organiser</b> (play-off / draw).`;
      if (still.length) why += ` <span class="still-level">${still.map((r) => esc(r.name)).join(', ')} are level on everything, including head-to-head. Shown A–Z for now: the organiser should decide (play-off or draw).</span>`;
      notes.push(`<li>Level on <b>${group[0].points} pts</b>: ${list}. ${why}</li>`);
    }
    return { cell, notes };
  }
  const tbClass = (tb, r, col) => (tb.cell.get(r.teamId) === col ? 'tb' : '');
  const tbBadge = (r) => (r.tb === 'h2h' ? '<span class="tb-tag" title="Decided by head-to-head">H2H</span>' : r.tb === 'manual' ? '<span class="tb-tag" title="Decided by the organiser">ORG</span>' : r.tb === 'name' ? '<span class="tb-tag warn" title="Level on everything">TIE</span>' : '');
  const aggCell = (r, tb) => `<td class="agg ${tbClass(tb, r, 'pf')}" title="Points scored – conceded">${r.pf}–${r.pa}</td>`;
  const diffCell = (r, tb) => `<td class="${tbClass(tb, r, 'diff')}">${r.diff > 0 ? '+' : ''}${r.diff}</td>`;
  function tieNote(tb) {
    return `<div class="tie-note"><p><b>How teams are ranked:</b> 1. Points (win 3, draw 1) → 2. Score difference (+/-) → 3. Total points scored (Agg = scored–conceded) → 4. Head-to-head → 5. Organiser decision (play-off / draw).</p>${tb.notes.length ? `<ul>${tb.notes.join('')}</ul>` : ''}</div>`;
  }

  function medal(rank) {
    if (rank > 3) return `<span class="rank">${rank}</span>`;
    return `<span class="rank medal m${rank}">${rank}</span>`;
  }

  function renderStandings(t, rows) {
    const tb = tieBreaks(rows);
    return `<div class="glass table-wrap"><table class="standings">
      <thead><tr><th>#</th><th class="l">Team</th><th>P</th><th>W / D / L</th><th title="Points scored – conceded">Agg</th><th>+/-</th><th>Pts</th><th class="hide-sm">Win rate</th></tr></thead>
      <tbody>${rows.map((r, i) => {
        const rate = r.played ? Math.round((r.won / r.played) * 1000) / 10 : 0;
        const rc = !r.played ? '' : rate >= 75 ? 'good' : rate >= 34 ? 'mid' : 'bad';
        return `<tr class="${i === 0 && r.played ? 'lead' : ''}">
          <td>${rows.some((x) => x.played) ? medal(i + 1) : `<span class="rank">${i + 1}</span>`}</td>
          <td class="l"><span class="tcell">${teamShield(t, r.teamId)}<b>${esc(r.name)}</b>${tbBadge(r)}</span></td>
          <td>${r.played}</td>
          <td class="wdl"><span class="w">${r.won}</span> / <span class="d">${r.drawn}</span> / <span class="lo">${r.lost}</span></td>
          ${aggCell(r, tb)}${diffCell(r, tb)}
          <td><b class="pts">${r.points}</b></td>
          <td class="hide-sm"><span class="rate ${rc}">${r.played ? rate + '%' : '–'}</span></td>
        </tr>`;
      }).join('')}</tbody></table>${tieNote(tb)}</div>`;
  }

  // "Match dashboard" style: one card per round, matches inside with court/time chips.
  function renderRounds(t, opts = {}) {
    const rounds = [...new Set(t.matches.map((m) => m.round))].sort((a, b) => a - b);
    return `<div class="round-grid">${rounds.map((r) => {
      const ms = t.matches.filter((m) => m.round === r && m.status !== 'bye');
      if (!ms.length) return '';
      const allDone = ms.every((m) => m.status === 'done');
      return `<section class="glass round-card ${allDone ? 'complete' : ''}">
        <h3>${esc(matchLabel(t, ms[0]))}${allDone ? `<span class="tick">${icon('check')}</span>` : ''}</h3>
        ${ms.map((m) => matchCard(t, m, { showStage: true, ...(opts.link ? { link: opts.link(m) } : {}) })).join('')}
      </section>`;
    }).join('')}</div>`;
  }

  function courts(t) {
    const names = [...new Set(t.matches.filter((m) => m.status !== 'bye').map(courtLabel))];
    return names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
  const ready = (m) => m.teamA && m.teamB;
  const byTime = (a, b) => (a.time || '').localeCompare(b.time || '') || a.round - b.round || a.index - b.index;

  function schedRow(t, m) {
    return `<div class="sched-row ${m.status}" data-id="${m.id}" data-kind="sched">
          <span class="time">${icon('clock')}${m.time ? esc(m.time) : '--:--'}</span>
          <span class="vs-line">
            <span class="ta">${teamShield(t, m.teamA)}<span>${esc(teamName(t, m.teamA) || 'TBD')}</span></span>
            <span class="vs">${m.status === 'pending' ? 'VS' : `${m.scoreA}-${m.scoreB}`}</span>
            <span class="tb"><span>${esc(teamName(t, m.teamB) || 'TBD')}</span>${teamShield(t, m.teamB)}</span>
          </span>
          <span class="tag hide-sm ${stageClass(t, m)}">${esc(matchLabel(t, m))}</span>
        </div>`;
  }

  // Redraw only the given games inside an already drawn view (fast path for big tournaments).
  // Returns false if something could not be patched, so the caller should redraw everything.
  function patchMatches(container, t, ids) {
    const byId = new Map(t.matches.map((m) => [m.id, m]));
    for (const id of ids) {
      const m = byId.get(id);
      if (!m) return false;
      for (const el of container.querySelectorAll(`[data-id="${id}"][data-kind]`)) {
        const html = el.dataset.kind === 'sched'
          ? schedRow(t, m)
          : matchCard(t, m, { showStage: el.dataset.stage === '1', showChip: el.dataset.chip !== '0', link: el.getAttribute('href') || undefined });
        el.outerHTML = html;
      }
    }
    return true;
  }

  function renderSchedule(t) {
    const printBar = `<div class="print-bar"><a class="btn" href="/t/${t.id}/print">🖨 Print schedule</a><a class="btn" href="/t/${t.id}/print?layout=court">🖨 Print by court (one page each)</a></div>`;
    return printBar + `<div class="sched-grid">${courts(t).map((c, ci) => {
      const ms = t.matches.filter((m) => m.status !== 'bye' && courtLabel(m) === c).sort(byTime);
      return `<section class="glass sched-court c${ci % 2}">
        <h3>${icon('court')}${esc(c)}<a class="court-print" href="/t/${t.id}/print?court=${encodeURIComponent(c)}" title="Print ${esc(c)} schedule">🖨 Print</a></h3>
        ${ms.map((m) => schedRow(t, m)).join('')}
      </section>`;
    }).join('')}</div>`;
  }

  // Court rows like the reference scoreboard: [Court] [current match] [next match].
  function renderCourtBoard(t) {
    const rows = courts(t).map((c, ci) => {
      const ms = t.matches.filter((m) => m.status !== 'bye' && courtLabel(m) === c).sort(byTime);
      const live = ms.filter((m) => m.status === 'live');
      const upcoming = ms.filter((m) => m.status === 'pending' && ready(m));
      const cur = live[0] || upcoming[0];
      const nxt = live[0] ? upcoming[0] : upcoming[1];
      if (!cur) return '';
      const big = (m, isLive) => `
        <div class="board-match ${isLive ? 'live' : ''}">
          <div class="bm-teams">
            <div class="bm-stage">${stageTag(t, m)}</div>
            <div class="bm-t">${teamShield(t, m.teamA)}<span>${esc(teamName(t, m.teamA))}</span><b>${isLive ? m.scoreA : ''}</b></div>
            <div class="bm-t">${teamShield(t, m.teamB)}<span>${esc(teamName(t, m.teamB))}</span><b>${isLive ? m.scoreB : ''}</b></div>
          </div>
          <div class="bm-time">${isLive ? '<span class="badge live">LIVE</span>' : ''}<span class="pill">${icon('clock')}${isLive ? timerHtml(m) : esc(m.time || fmtClock(m.timer.duration))}</span></div>
        </div>`;
      return `<div class="board-row">
        <div class="court-tile c${ci % 2}">${icon('court')}<span>${esc(c)}</span></div>
        ${big(cur, cur.status === 'live')}
        ${nxt ? `<div class="board-next"><div class="next-label">Next</div>${big(nxt, false)}</div>` : '<div class="board-next empty"></div>'}
      </div>`;
    }).filter(Boolean);
    return rows.length ? `<div class="board">${rows.join('')}</div>` : '<div class="glass empty-state">No matches waiting. 🏁</div>';
  }

  function renderResults(t, placings = []) {
    const ms = t.matches.filter((m) => m.status === 'done').sort((a, b) => b.round - a.round || (b.time || '').localeCompare(a.time || ''));
    if (!ms.length) return '<div class="glass empty-state">No results yet.</div>';
    // Final placings, announced top to bottom; 1st to 5th are larger and highlighted.
    const MEDAL = { 1: '🏆', 2: '🥈', 3: '🥉' };
    const podium = placings.length
      ? `<section class="glass podium">
          <h3 class="podium-title">${icon('trophy')} Final placings</h3>
          ${placings.map((p) => `<div class="place p${p.place} ${p.place <= 5 ? 'top' : ''}">
            <span class="pnum">${ordinal(p.place)}</span>
            ${teamShield(t, p.teamId)}
            <b class="pname">${esc(teamName(t, p.teamId))}</b>
            ${MEDAL[p.place] ? `<span class="medal-ico" aria-hidden="true">${MEDAL[p.place]}</span>` : ''}
          </div>`).join('')}
        </section>`
      : '';
    return podium + `<div class="results">${ms.map((m) => `
      <div class="result-row glass ${stageClass(t, m)}">
        <div class="rr-stage">${stageTag(t, m)}</div>
        <span class="rt ${m.winner === m.teamA ? 'win' : ''}">${teamShield(t, m.teamA)}<span>${esc(teamName(t, m.teamA))}</span></span>
        <span class="rs" title="${esc(matchLabel(t, m))}">${m.scoreA} – ${m.scoreB}</span>
        <span class="rt r ${m.winner === m.teamB ? 'win' : ''}"><span>${esc(teamName(t, m.teamB))}</span>${teamShield(t, m.teamB)}</span>
      </div>`).join('')}</div>`;
  }

  /* ---------- sign-in ---------- */
  const TOKEN_KEY = 'tourney-token';
  const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
  const setToken = (v) => { try { v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY); } catch {} };

  // Current session: { ok, role: 'admin' | 'court', tid, court }
  async function me() {
    if (!getToken()) return { ok: false };
    try {
      const r = await fetch('/api/me', { headers: { authorization: 'Bearer ' + getToken() } }).then((x) => x.json());
      if (!r.ok) setToken('');
      return r;
    } catch { return { ok: false }; }
  }
  const isSignedIn = async () => (await me()).role === 'admin';

  // "Court 3" -> 3; no court -> 1; other names -> null. Must match lib/auth.js.
  function courtNumber(m) {
    if (!m.court) return 1;
    const r = /(\d+)\s*$/.exec(m.court);
    return r ? Number(r[1]) : null;
  }

  function loginDialog() {
    let dlg = document.getElementById('loginDlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'loginDlg';
      dlg.innerHTML = `
        <div class="login-head"><img class="login-logo" src="/img/pnc-logo-192.png" alt=""><div><h2>Sign in to score</h2><p class="muted" id="loginSub"></p></div></div>
        <div class="tabs login-tabs" id="loginTabs">
          <button type="button" class="tab" data-mode="pin">${icon('court')}Court scorer</button>
          <button type="button" class="tab" data-mode="admin">${icon('lock')}Organiser</button>
        </div>
        <form class="login-form" id="pinForm" autocomplete="off">
          <label for="loginPin">Court PIN</label>
          <input id="loginPin" class="pin-input" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="one-time-code" placeholder="••••">
          <p class="muted" style="font-size:13px;margin:6px 0 0">Ask the organiser for your court's PIN.</p>
        </form>
        <form class="login-form" id="adminForm" autocomplete="on">
          <label for="loginId">ID</label>
          <input id="loginId" name="username" autocomplete="username" autocapitalize="characters">
          <label for="loginPw">Password</label>
          <input id="loginPw" name="password" type="password" autocomplete="current-password">
        </form>
        <p class="login-err" id="loginErr"></p>
        <div class="row end"><button type="button" class="btn ghost" id="loginCancel">Cancel</button><button class="btn primary" type="button" id="loginGo">Sign in</button></div>`;
      document.body.appendChild(dlg);
    }
    return dlg;
  }

  // opts.tid: offer the court-PIN tab for this tournament. Resolves to the new session, or false.
  function signIn(opts = {}) {
    const dlg = loginDialog();
    const $ = (sel) => dlg.querySelector(sel);
    const err = $('#loginErr');
    let mode = opts.tid ? opts.mode || 'pin' : 'admin';
    const setMode = (m) => {
      mode = m;
      $('#pinForm').style.display = m === 'pin' ? '' : 'none';
      $('#adminForm').style.display = m === 'admin' ? '' : 'none';
      dlg.querySelectorAll('#loginTabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
      $('#loginSub').textContent = m === 'pin' ? 'Court scorers can only score their own court.' : 'The organiser can edit everything.';
      err.textContent = '';
      setTimeout(() => (m === 'pin' ? $('#loginPin') : $('#loginId')).focus(), 50);
    };
    $('#loginTabs').style.display = opts.tid ? '' : 'none';
    $('#loginPin').value = '';
    $('#loginPw').value = '';
    setMode(mode);
    dlg.showModal();
    return new Promise((resolve) => {
      let finished = false;
      const done = (v) => { if (finished) return; finished = true; dlg.close(); resolve(v); };
      dlg.querySelectorAll('#loginTabs .tab').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
      $('#loginCancel').onclick = () => done(false);
      dlg.oncancel = (e) => { e.preventDefault(); done(false); };
      const go = async () => {
        const btn = $('#loginGo');
        btn.disabled = true;
        err.textContent = '';
        try {
          const r = mode === 'pin'
            ? await fetch(`/api/tournaments/${opts.tid}/court-login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: $('#loginPin').value }) }).then((x) => x.json())
            : await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: $('#loginId').value, password: $('#loginPw').value }) }).then((x) => x.json());
          if (r.ok) { setToken(r.token); done({ ok: true, role: r.role, tid: r.tid || null, court: r.court || null, who: r.who || null, owner: !!r.owner }); }
          else err.textContent = r.error || 'Sign in failed';
        } catch { err.textContent = 'Network error'; }
        btn.disabled = false;
      };
      $('#loginGo').onclick = go;
      $('#pinForm').onsubmit = (e) => { e.preventDefault(); go(); };
      $('#adminForm').onsubmit = (e) => { e.preventDefault(); go(); };
      // Submit on Enter from either form.
      dlg.querySelectorAll('input').forEach((i) => (i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } }));
    });
  }

  async function signOut() {
    await fetch('/api/logout', { method: 'POST', headers: { authorization: 'Bearer ' + getToken() } }).catch(() => {});
    setToken('');
  }

  function api(url, opts = {}) {
    return fetch(url, { ...opts, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + getToken(), ...(opts.headers || {}) } });
  }

  function action(tournamentId, type, payload) {
    return new Promise((resolve) => {
      socket.emit('action', { token: getToken(), tournamentId, type, payload }, (res) => resolve(res || { ok: false, error: 'No response' }));
    });
  }

  function toast(msg, kind = 'error') {
    let el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
    el.textContent = msg;
    el.className = 'show ' + kind;
    clearTimeout(el._t);
    el._t = setTimeout(() => (el.className = ''), 3000);
  }

  window.T = {
    socket, now, esc, remaining, fmtClock, fmtDuration, icon, shield, teamShield, teamName, teamColor, roundName, matchLabel, srcLabel, groupName, ordinal, timerHtml,
    matchCard, stageClass, stageTag, renderBracket, renderGroups, renderStandings, renderRounds, renderSchedule, renderCourtBoard, patchMatches, renderResults, courts,
    getToken, me, isSignedIn, courtNumber, signIn, signOut, api, action, toast,
    setCurrent: (t) => (current = t),
  };
})();
