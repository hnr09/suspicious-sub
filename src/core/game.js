// 게임 규칙 (방장이 실행하는 판정 로직). 화면/네트워크와 무관한 순수 코드.
//
// 흐름: lobby → play → meeting(토론 → 투표) → result(추방 결과) → play … → over
// 승리: 승무원 = 배신자 전원 추방/사망 또는 모든 임무 완료 · 배신자 = 살아 있는 배신자 수 ≥ 살아 있는 승무원 수
import { STATIONS, BUTTON, LIGHTS_PANEL, SPAWN, tileCenter, roomAt } from './map.js';

export const RULES = {
  maxPlayers: 10,
  minPlayers: 4,
  speed: 190,             // px/s
  killRange: 72,
  reportRange: 100,
  useRange: 64,
  killCooldown: 25,       // 초
  sabotageCooldown: 35,
  emergencies: 1,         // 1인당 긴급 회의 횟수
  discussion: 40,         // 초
  voting: 30,
  resultTime: 6,
  tasksPerPlayer: 4,
};
export const COLORS = ['#e8443a', '#3a7be8', '#3ec45a', '#f2c14e', '#b06ae8', '#f28a3a', '#3ad6d6', '#f27ac0', '#8a8a8a', '#f2f2f2'];
export const COLOR_NAMES = ['빨강', '파랑', '초록', '노랑', '보라', '주황', '청록', '분홍', '회색', '하양'];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function createGame(seed = Date.now()) {
  return {
    phase: 'lobby',
    seed,
    rngS: seed >>> 0,
    settings: { traitors: 1, discussion: RULES.discussion, voting: RULES.voting, confirmEjects: true },
    players: {},          // id → player
    order: [],
    bodies: [],           // { id, x, y }
    timer: 0,
    meeting: null,        // { caller, reason, body, votes: {id: target|'skip'}, stage }
    result: null,         // { ejected, wasTraitor, tie }
    winner: null,         // 'crew' | 'traitor'
    lightsOut: false,
    sabotageCd: 0,
    chat: [],
    version: 0,
  };
}

function rand(g) {
  g.rngS = (g.rngS + 0x6d2b79f5) >>> 0;
  let t = g.rngS;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle(g, arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand(g) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const err = (reason) => ({ ok: false, reason });
const ok = (events = []) => ({ ok: true, events });

// ── 로비 ──
export function addPlayer(g, id, name) {
  if (g.phase !== 'lobby') return err('이미 시작한 게임이다');
  if (g.order.length >= RULES.maxPlayers) return err('방이 가득 찼다');
  const used = new Set(Object.values(g.players).map((p) => p.color));
  const color = COLORS.findIndex((_, i) => !used.has(i));
  const sp = tileCenter(SPAWN.tile);
  g.players[id] = { id, name: String(name || '승무원').slice(0, 10), color, x: sp.x, y: sp.y, dir: 1, moving: false, alive: true, role: 'crew', tasks: [], emergencies: RULES.emergencies, killCd: 0, ready: false };
  g.order.push(id);
  g.version++;
  return ok([{ type: 'join', id }]);
}

export function removePlayer(g, id) {
  const p = g.players[id];
  if (!p) return ok();
  if (g.phase === 'lobby') {
    delete g.players[id];
    g.order = g.order.filter((x) => x !== id);
  } else {
    p.alive = false;
    p.left = true;
  }
  g.version++;
  const events = [{ type: 'leave', id }];
  checkWin(g, events);
  return ok(events);
}

export function setColor(g, id, color) {
  if (g.phase !== 'lobby' || !g.players[id]) return err('지금은 못 바꾼다');
  if (!Number.isInteger(color) || color < 0 || color >= COLORS.length) return err('없는 색');
  if (Object.values(g.players).some((p) => p.color === color && p.id !== id)) return err('이미 누가 쓰는 색');
  g.players[id].color = color;
  g.version++;
  return ok();
}

export function setSettings(g, s) {
  if (g.phase !== 'lobby') return err('지금은 못 바꾼다');
  if (s.traitors !== undefined) g.settings.traitors = Math.max(1, Math.min(3, s.traitors | 0));
  if (s.discussion !== undefined) g.settings.discussion = Math.max(10, Math.min(120, s.discussion | 0));
  if (s.voting !== undefined) g.settings.voting = Math.max(10, Math.min(120, s.voting | 0));
  if (s.confirmEjects !== undefined) g.settings.confirmEjects = !!s.confirmEjects;
  g.version++;
  return ok();
}

export function maxTraitors(n) { return n >= 9 ? 3 : n >= 7 ? 2 : 1; }

export function startGame(g) {
  const n = g.order.length;
  if (g.phase !== 'lobby' && g.phase !== 'over') return err('이미 진행 중');
  if (n < RULES.minPlayers) return err(`최소 ${RULES.minPlayers}명이 필요하다`);
  const traitors = new Set(shuffle(g, g.order).slice(0, Math.min(g.settings.traitors, maxTraitors(n))));
  const sp = tileCenter(SPAWN.tile);
  g.order.forEach((id, i) => {
    const p = g.players[id];
    const a = (i / n) * Math.PI * 2;
    Object.assign(p, {
      alive: true, left: false, role: traitors.has(id) ? 'traitor' : 'crew',
      x: sp.x + Math.cos(a) * 60, y: sp.y + Math.sin(a) * 40,
      emergencies: RULES.emergencies, killCd: RULES.killCooldown * 0.6,
      tasks: shuffle(g, STATIONS.map((s) => s.id)).slice(0, RULES.tasksPerPlayer).map((sid) => ({ station: sid, done: false })),
    });
  });
  Object.assign(g, { phase: 'play', bodies: [], meeting: null, result: null, winner: null, lightsOut: false, sabotageCd: 15, chat: [], timer: 0 });
  g.version++;
  return ok([{ type: 'start' }]);
}

// ── 진행 ──
// 위치는 각자 화면이 계산해서 보낸다(가벼운 게임). 방장은 속도만 검사한다.
export function setPosition(g, id, x, y, dir, moving, dt) {
  const p = g.players[id];
  if (!p || g.phase !== 'play') return;
  const max = RULES.speed * Math.max(dt, 0.05) * 1.6 + 24;
  if (Math.hypot(x - p.x, y - p.y) > max) return; // 순간이동 무시
  p.x = x; p.y = y; p.dir = dir; p.moving = !!moving;
}

export function tick(g, dt) {
  const events = [];
  if (g.phase === 'play') {
    for (const p of Object.values(g.players)) if (p.role === 'traitor' && p.alive) p.killCd = Math.max(0, p.killCd - dt);
    g.sabotageCd = Math.max(0, g.sabotageCd - dt);
  } else if (g.phase === 'meeting') {
    g.timer -= dt;
    if (g.timer <= 0) {
      if (g.meeting.stage === 'discussion') { g.meeting.stage = 'voting'; g.timer = g.settings.voting; g.version++; events.push({ type: 'votingStart' }); }
      else endVoting(g, events);
    }
  } else if (g.phase === 'result') {
    g.timer -= dt;
    if (g.timer <= 0) {
      if (finishResultIfWon(g)) { events.push({ type: 'over', winner: g.winner }); return events; }
      g.phase = 'play';
      g.result = null;
      for (const p of Object.values(g.players)) if (p.role === 'traitor') p.killCd = RULES.killCooldown;
      g.version++;
      checkWin(g, events);
    }
  }
  return events;
}

export function kill(g, id, targetId) {
  const p = g.players[id], t = g.players[targetId];
  if (g.phase !== 'play' || !p?.alive || p.role !== 'traitor') return err('처치할 수 없다');
  if (!t?.alive || t.role === 'traitor') return err('대상이 잘못됨');
  if (p.killCd > 0) return err('아직 쿨타임');
  if (dist(p, t) > RULES.killRange) return err('너무 멀다');
  t.alive = false;
  g.bodies.push({ id: t.id, x: t.x, y: t.y, color: t.color });
  p.killCd = RULES.killCooldown;
  p.x = t.x; p.y = t.y; // 그 자리로 이동
  g.version++;
  const events = [{ type: 'kill', by: id, target: targetId }];
  checkWin(g, events);
  return ok(events);
}

export function report(g, id) {
  const p = g.players[id];
  if (g.phase !== 'play' || !p?.alive) return err('신고할 수 없다');
  const body = g.bodies.find((b) => dist(b, p) <= RULES.reportRange);
  if (!body) return err('근처에 시체가 없다');
  return callMeeting(g, id, 'report', body.id);
}

export function emergency(g, id) {
  const p = g.players[id];
  if (g.phase !== 'play' || !p?.alive) return err('지금은 못 누른다');
  if (p.emergencies <= 0) return err('긴급 회의를 이미 썼다');
  if (g.lightsOut) return err('정전 중에는 누를 수 없다');
  if (dist(p, tileCenter(BUTTON.tile)) > RULES.useRange + 20) return err('버튼에서 너무 멀다');
  p.emergencies -= 1;
  return callMeeting(g, id, 'emergency', null);
}

function callMeeting(g, caller, reason, body) {
  const sp = tileCenter(BUTTON.tile);
  const alive = g.order.filter((pid) => g.players[pid].alive);
  alive.forEach((pid, i) => {
    const a = (i / alive.length) * Math.PI * 2;
    Object.assign(g.players[pid], { x: sp.x + Math.cos(a) * 80, y: sp.y + Math.sin(a) * 56, moving: false });
  });
  g.phase = 'meeting';
  g.meeting = { caller, reason, body, where: body ? roomAt(g.bodies.find((b) => b.id === body).x, g.bodies.find((b) => b.id === body).y) : null, votes: {}, stage: 'discussion' };
  g.timer = g.settings.discussion;
  g.bodies = [];
  g.lightsOut = false;
  g.chat = [];
  g.version++;
  return ok([{ type: 'meeting', caller, reason, body }]);
}

export function vote(g, id, target) {
  const p = g.players[id];
  if (g.phase !== 'meeting' || !p?.alive) return err('투표할 수 없다');
  if (g.meeting.votes[id] !== undefined) return err('이미 투표했다');
  if (target !== 'skip' && !g.players[target]?.alive) return err('대상이 잘못됨');
  g.meeting.votes[id] = target;
  g.version++;
  const events = [{ type: 'voted', id }];
  const aliveCount = g.order.filter((pid) => g.players[pid].alive).length;
  if (Object.keys(g.meeting.votes).length >= aliveCount) endVoting(g, events);
  return ok(events);
}

function endVoting(g, events) {
  const tally = {};
  for (const t of Object.values(g.meeting.votes)) tally[t] = (tally[t] || 0) + 1;
  let best = null, bestN = 0, tie = false;
  for (const [t, n] of Object.entries(tally)) {
    if (n > bestN) { best = t; bestN = n; tie = false; } else if (n === bestN) tie = true;
  }
  const ejected = !tie && best && best !== 'skip' ? best : null;
  if (ejected) g.players[ejected].alive = false;
  g.result = { ejected, wasTraitor: ejected ? g.players[ejected].role === 'traitor' : null, tie, tally, votes: { ...g.meeting.votes } };
  g.phase = 'result';
  g.timer = RULES.resultTime;
  g.meeting = null;
  g.version++;
  events.push({ type: 'ejected', id: ejected });
  checkWin(g, events);
}

export function chat(g, id, text) {
  const p = g.players[id];
  if (g.phase !== 'meeting' || !p?.alive) return err('지금은 말할 수 없다');
  const t = String(text || '').trim().slice(0, 120);
  if (!t) return err('빈 메시지');
  g.chat.push({ id, text: t });
  if (g.chat.length > 50) g.chat.shift();
  g.version++;
  return ok();
}

export function completeTask(g, id, stationId) {
  const p = g.players[id];
  if (g.phase !== 'play' || !p) return err('지금은 못 한다');
  const t = p.tasks.find((x) => x.station === stationId);
  if (!t || t.done) return err('내 임무가 아니다');
  const st = STATIONS.find((s) => s.id === stationId);
  if (dist(p, tileCenter(st.tile)) > RULES.useRange + 24) return err('너무 멀다');
  if (p.role === 'traitor') return ok(); // 배신자는 하는 척만
  t.done = true;
  g.version++;
  const events = [{ type: 'task', id }];
  checkWin(g, events);
  return ok(events);
}

export function sabotage(g, id) {
  const p = g.players[id];
  if (g.phase !== 'play' || !p?.alive || p.role !== 'traitor') return err('방해할 수 없다');
  if (g.sabotageCd > 0 || g.lightsOut) return err('아직 쿨타임');
  g.lightsOut = true;
  g.sabotageCd = RULES.sabotageCooldown;
  g.version++;
  return ok([{ type: 'lightsOut' }]);
}

export function fixLights(g, id) {
  const p = g.players[id];
  if (g.phase !== 'play' || !p?.alive || !g.lightsOut) return err('고칠 게 없다');
  if (dist(p, tileCenter(LIGHTS_PANEL.tile)) > RULES.useRange + 24) return err('차단기에서 너무 멀다');
  g.lightsOut = false;
  g.version++;
  return ok([{ type: 'lightsFixed', id }]);
}

export function taskProgress(g) {
  let done = 0, total = 0;
  for (const p of Object.values(g.players)) if (p.role === 'crew') for (const t of p.tasks) { total++; if (t.done) done++; }
  return { done, total };
}

function checkWin(g, events) {
  if (g.phase === 'lobby' || g.phase === 'over') return;
  const alive = Object.values(g.players).filter((p) => p.alive);
  const traitors = alive.filter((p) => p.role === 'traitor').length;
  const crew = alive.length - traitors;
  const prog = taskProgress(g);
  let winner = null;
  if (traitors === 0) winner = 'crew';
  else if (traitors >= crew) winner = 'traitor';
  else if (prog.total > 0 && prog.done >= prog.total) winner = 'crew';
  if (winner && g.phase !== 'result') {
    g.phase = 'over';
    g.winner = winner;
    g.version++;
    events.push({ type: 'over', winner });
  } else if (winner && g.phase === 'result') {
    g.pendingWinner = winner; // 추방 결과를 보여준 뒤 끝낸다
  }
}

export function finishResultIfWon(g) {
  if (g.pendingWinner) { g.phase = 'over'; g.winner = g.pendingWinner; g.pendingWinner = null; g.version++; return true; }
  return false;
}

export function backToLobby(g) {
  if (g.phase !== 'over') return err('아직 게임 중');
  g.order = g.order.filter((id) => !g.players[id].left);
  for (const id of Object.keys(g.players)) if (g.players[id].left) delete g.players[id];
  const sp = tileCenter(SPAWN.tile);
  for (const p of Object.values(g.players)) Object.assign(p, { alive: true, role: 'crew', tasks: [], x: sp.x, y: sp.y });
  Object.assign(g, { phase: 'lobby', winner: null, bodies: [], meeting: null, result: null, lightsOut: false, chat: [] });
  g.version++;
  return ok();
}

// ── 각자에게 보내는 화면 정보 (역할은 숨긴다) ──
export function viewFor(g, viewerId) {
  const me = g.players[viewerId];
  const reveal = g.phase === 'over';
  const seeGhosts = !me || !me.alive || g.phase !== 'play';
  const players = g.order.map((id) => {
    const p = g.players[id];
    const visible = p.alive || seeGhosts || p.id === viewerId;
    return visible ? {
      id, name: p.name, color: p.color, x: Math.round(p.x), y: Math.round(p.y), dir: p.dir, moving: p.moving, alive: p.alive, left: !!p.left,
      traitor: reveal || (me?.role === 'traitor' && p.role === 'traitor') ? p.role === 'traitor' : undefined,
    } : null;
  }).filter(Boolean);
  return {
    phase: g.phase,
    me: viewerId,
    host: g.order[0],
    settings: g.settings,
    players,
    bodies: g.phase === 'play' ? g.bodies : [],
    timer: Math.ceil(g.timer),
    lightsOut: g.lightsOut,
    sabotageCd: Math.ceil(g.sabotageCd),
    myRole: me?.role,
    myTasks: me?.tasks ?? [],
    killCd: me?.role === 'traitor' ? Math.ceil(me.killCd) : 0,
    emergencies: me?.emergencies ?? 0,
    progress: taskProgress(g),
    meeting: g.meeting ? { caller: g.meeting.caller, reason: g.meeting.reason, body: g.meeting.body, where: g.meeting.where, stage: g.meeting.stage, voted: Object.keys(g.meeting.votes), myVote: g.meeting.votes[viewerId] } : null,
    result: g.result ? { ...g.result, wasTraitor: g.settings.confirmEjects ? g.result.wasTraitor : null } : null,
    chat: g.phase === 'meeting' ? g.chat : [],
    winner: g.winner,
  };
}
