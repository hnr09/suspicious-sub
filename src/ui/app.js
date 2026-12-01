// 앱 컨트롤러: 화면 전환, HUD, 회의/투표, 배터리 절약, 온라인 연결.
import { createInput } from './input.js';
import { openTask } from './tasks.js';
import { moveWithCollision, STATIONS, BUTTON, LIGHTS_PANEL, tileCenter, roomAt } from '../core/map.js';
import { RULES, COLORS, COLOR_NAMES, maxTraitors } from '../core/game.js';
import { createHost, createGuest } from '../net/session.js';
import { openPeerHub, openPeerLink, randomCode, normalizeCode } from '../net/peer.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 저장소 없음 */ } } };
const params = new URLSearchParams(location.search);

const canvas = $('#cv');
const overlay = $('#overlay');
const hud = $('#hud');
// 그래픽: 3D(기본) / 2D. 홈 화면에서 바꾸면 저장하고 새로고침한다. WebGL이 안 되면 2D로.
const viewMode = params.get('view') || store.get('ss-view', '3d');
let renderer;
try {
  renderer = viewMode === '2d' ? (await import('./render.js')).createRenderer(canvas) : (await import('./render3d.js')).createRenderer(canvas);
} catch (e) {
  console.warn('3D를 쓸 수 없어 2D로 전환', e);
  const fresh = canvas.cloneNode();
  canvas.replaceWith(fresh);
  renderer = (await import('./render.js')).createRenderer(fresh);
}
const input = createInput($('#stick'));

let session = null;
let view = null;
let code = '';
let me = null;            // 내 위치 { x, y, dir, moving }
const others = new Map(); // id → { x, y, tx, ty, dir, moving }
let taskClose = null;
let flash = null;          // { text, cls, until }
let toast = { text: '', until: 0 };
let lastPhase = null;
let lastRender = '';

// ── 배터리 절약 ──
let batteryMode = store.get('ss-battery', 'auto'); // auto | on | off
let batteryLow = false;
const saver = () => batteryMode === 'on' || (batteryMode === 'auto' && batteryLow);
function applyQuality() {
  renderer.setQuality(saver() ? { dpr: 1, fancy: false } : { dpr: Math.min(2, window.devicePixelRatio || 1), fancy: true });
}
navigator.getBattery?.().then((b) => {
  const upd = () => { batteryLow = !b.charging && b.level <= 0.3; applyQuality(); };
  b.addEventListener('levelchange', upd); b.addEventListener('chargingchange', upd); upd();
}).catch(() => {});
applyQuality();

// ── 연결 ──
const callbacks = {
  onView: (v) => {
    const prev = view;
    view = v;
    const mine = v.players.find((p) => p.id === v.me);
    // 회의 시작/게임 시작/처치 순간이동 등 내 위치가 크게 바뀌면 방장 값으로 맞춘다
    if (mine && (!me || prev?.phase !== v.phase || Math.hypot(mine.x - me.x, mine.y - me.y) > 140)) me = { x: mine.x, y: mine.y, dir: mine.dir, moving: false };
    for (const p of v.players) if (p.id !== v.me) upsertOther(p.id, p.x, p.y, p.dir, p.moving, prev?.phase !== v.phase);
    for (const id of [...others.keys()]) if (!v.players.some((p) => p.id === id)) others.delete(id);
    if (v.phase !== 'play') closeTask();
    updateUI(true);
  },
  onSnap: (list) => {
    for (const [id, x, y, dir, moving] of list) if (id !== view?.me) upsertOther(id, x, y, dir, moving, false);
  },
  onEvents: (events) => {
    for (const e of events) {
      if (e.type === 'start') {
        const traitor = view?.myRole === 'traitor';
        setTimeout(() => showFlash(view?.myRole === 'traitor' ? '배신자' : '승무원', view?.myRole === 'traitor' ? 'red' : 'blue', 2600, view?.myRole === 'traitor' ? '들키지 말고 승무원을 처치하라' : '임무를 끝내고 배신자를 찾아라'), 50);
        void traitor;
      }
      if (e.type === 'kill' && e.target === view?.me) showFlash('당했다…', 'red', 2200, '유령이 되어 남은 임무를 계속할 수 있다');
      if (e.type === 'meeting') showFlash(e.reason === 'report' ? '시체 발견!' : '긴급 회의!', 'red', 1600);
      if (e.type === 'lightsOut') showToast('⚡ 정전! 전기실 차단기를 고쳐야 한다');
      if (e.type === 'lightsFixed') showToast('💡 전기가 돌아왔다');
    }
  },
  onError: (reason, fatal) => { showToast(reason); if (fatal) leave(reason); },
  onClosed: () => leave('방장과 연결이 끊겼다'),
};

function upsertOther(id, x, y, dir, moving, snapNow) {
  const o = others.get(id);
  if (!o || snapNow) others.set(id, { x, y, tx: x, ty: y, dir, moving });
  else Object.assign(o, { tx: x, ty: y, dir, moving });
}

async function host(name) {
  code = randomCode();
  showConnecting('방을 여는 중…');
  try {
    const hub = await openPeerHub(code);
    session = createHost({ hub, name, ...callbacks });
  } catch (e) { leave(e.message); }
}
async function join(name, c) {
  code = normalizeCode(c);
  if (code.length < 4) { showToast('방 코드를 입력하자'); return; }
  showConnecting(`방 ${code}에 들어가는 중…`);
  try {
    const link = await openPeerLink(code);
    session = createGuest({ link, name, ...callbacks });
  } catch (e) { leave(e.message); }
}
function leave(reason) {
  session?.close();
  session = null; view = null; me = null; others.clear();
  closeTask();
  renderHome(reason);
}

const act = (m) => session?.act(m);

// ── 화면 ──
function renderHome(error = '') {
  hud.hidden = true;
  const name = store.get('ss-name', '');
  overlay.innerHTML = `<div class="screen home">
    <h1 class="logo">수상한<br><span>잠수함</span></h1>
    <p class="tag">심해 연구 잠수함. 승무원 사이에 배신자가 숨어 있다.</p>
    <label class="field">이름 <input id="name" maxlength="10" value="${esc(name)}" placeholder="내 이름" autocomplete="off"></label>
    <div class="home-btns">
      <button class="big primary" data-a="host">방 만들기 <small>4~${RULES.maxPlayers}명</small></button>
      <div class="join-row"><input id="code" maxlength="8" placeholder="방 코드" value="${esc(normalizeCode(params.get('join') || ''))}" autocomplete="off"><button class="big" data-a="join">참가</button></div>
    </div>
    ${error ? `<p class="err">${esc(error)}</p>` : ''}
    <details class="rules"><summary>규칙</summary>
      <ul>
        <li>승무원 중 1~3명은 몰래 <b class="red">배신자</b>다.</li>
        <li><b class="blue">승무원</b>: 모든 임무를 끝내거나, 회의 투표로 배신자를 모두 쫓아내면 승리.</li>
        <li><b class="red">배신자</b>: 몰래 승무원을 처치하고 정전을 일으킨다. 승무원 수만큼 남으면 승리.</li>
        <li>시체를 발견하면 <b>신고</b>, 식당 테이블의 <b>긴급 버튼</b>으로 회의를 열 수 있다. 토론하고 투표해서 한 명을 쫓아낸다.</li>
        <li>죽으면 유령이 되어 남은 임무를 계속할 수 있다.</li>
      </ul>
    </details>
    <div class="row">${batteryButton()}<button class="link" data-a="view">🎨 그래픽: ${viewMode === '2d' ? '2D' : '3D'} (바꾸기)</button></div>
  </div>`;
}

function showConnecting(text) {
  overlay.innerHTML = `<div class="screen center"><p class="wait">${esc(text)}</p><button data-a="leave">취소</button></div>`;
}

function batteryButton() {
  const label = { auto: `자동${batteryLow ? ' (지금 켜짐)' : ''}`, on: '켜짐', off: '꺼짐' }[batteryMode];
  return `<button class="link" data-a="battery">🔋 배터리 절약: ${label}</button>`;
}

function lobbyHtml(v) {
  const isHost = v.me === v.host;
  const used = new Set(v.players.map((p) => p.color));
  const mine = v.players.find((p) => p.id === v.me);
  const link = `${location.origin}${location.pathname}?join=${code}`;
  return `<div class="panel lobby">
    <h2>대기실 <small>${v.players.length}/${RULES.maxPlayers}명</small></h2>
    <div class="code-box"><span>방 코드</span><b>${esc(code)}</b><button data-a="copy" data-text="${esc(link)}">초대 링크 복사</button></div>
    <ul class="plist">${v.players.map((p) => `<li><i class="dot" style="background:${COLORS[p.color]}"></i>${esc(p.name)}${p.id === v.host ? ' <small>👑 방장</small>' : ''}${p.id === v.me ? ' <small>(나)</small>' : ''}</li>`).join('')}</ul>
    <div class="colors">${COLORS.map((c, i) => `<button class="sw ${mine?.color === i ? 'on' : ''}" style="background:${c}" data-a="color" data-v="${i}" ${used.has(i) && mine?.color !== i ? 'disabled' : ''} title="${COLOR_NAMES[i]}"></button>`).join('')}</div>
    ${isHost ? `<div class="settings">
        <label>배신자 <select data-s="traitors">${[1, 2, 3].map((n) => `<option ${v.settings.traitors === n ? 'selected' : ''} ${n > maxTraitors(Math.max(v.players.length, 4)) ? 'disabled' : ''}>${n}</option>`).join('')}</select></label>
        <label>토론 <select data-s="discussion">${[20, 40, 60, 90].map((n) => `<option value="${n}" ${v.settings.discussion === n ? 'selected' : ''}>${n}초</option>`).join('')}</select></label>
        <label>투표 <select data-s="voting">${[20, 30, 45, 60].map((n) => `<option value="${n}" ${v.settings.voting === n ? 'selected' : ''}>${n}초</option>`).join('')}</select></label>
      </div>
      <button class="big primary" data-a="start" ${v.players.length < RULES.minPlayers ? 'disabled' : ''}>${v.players.length < RULES.minPlayers ? `${RULES.minPlayers}명 이상 모이면 시작` : '게임 시작'}</button>`
    : '<p class="wait">방장이 시작하길 기다리는 중…</p>'}
    <div class="row"><button class="link" data-a="leave">나가기</button>${batteryButton()}</div>
  </div>`;
}

function meetingHtml(v) {
  const m = v.meeting;
  const meAlive = v.players.find((p) => p.id === v.me)?.alive;
  const caller = v.players.find((p) => p.id === m.caller);
  const bodyP = v.players.find((p) => p.id === m.body);
  const canVote = meAlive && m.myVote === undefined;
  return `<div class="panel meeting">
    <h2>${m.reason === 'report' ? `🩸 ${esc(caller?.name)}이(가) 시체를 발견했다` : `🚨 ${esc(caller?.name)}의 긴급 회의`}</h2>
    <p class="sub">${m.reason === 'report' ? `${esc(bodyP?.name ?? '누군가')} · ${esc(m.where)}에서` : '누가 수상한가?'} · <b>${m.stage === 'discussion' ? '토론' : '투표'} ${v.timer}초</b></p>
    <div class="vote-grid">${v.players.map((p) => `<button class="vote ${p.alive ? '' : 'dead'} ${m.myVote === p.id ? 'mine' : ''}" data-a="vote" data-v="${p.id}" ${canVote && p.alive ? '' : 'disabled'}>
        <i class="dot" style="background:${COLORS[p.color]}"></i><span>${esc(p.name)}${p.traitor ? ' 🔪' : ''}</span>${!p.alive ? '<em>☠</em>' : m.voted.includes(p.id) ? '<em>✔ 투표함</em>' : ''}</button>`).join('')}</div>
    <div class="row"><button class="skip ${m.myVote === 'skip' ? 'mine' : ''}" data-a="vote" data-v="skip" ${canVote ? '' : 'disabled'}>건너뛰기</button><small>${m.voted.length}/${v.players.filter((p) => p.alive).length} 투표</small></div>
    <div class="chat">${v.chat.map((c) => { const p = v.players.find((x) => x.id === c.id); return `<div><b style="color:${COLORS[p?.color ?? 8]}">${esc(p?.name)}</b> ${esc(c.text)}</div>`; }).join('') || '<small>아직 아무도 말하지 않았다</small>'}</div>
    ${meAlive ? '<form class="chat-in" data-a="chat"><input id="chatin" maxlength="120" placeholder="할 말 (예: 전기실에서 노랑 봤어)" autocomplete="off"><button>보내기</button></form>' : '<p class="sub">유령은 말할 수 없다</p>'}
  </div>`;
}

function resultHtml(v) {
  const r = v.result;
  const p = v.players.find((x) => x.id === r.ejected);
  const text = !r.ejected ? (r.tie ? '동점! 아무도 쫓겨나지 않았다' : '건너뛰기. 아무도 쫓겨나지 않았다')
    : r.wasTraitor === null ? `${esc(p?.name)}이(가) 바다로 던져졌다` : `${esc(p?.name)}은(는) ${r.wasTraitor ? '<b class="red">배신자였다</b>' : '배신자가 <b>아니었다</b>'}`;
  return `<div class="screen center result"><p class="big-text">${text}</p></div>`;
}

function overHtml(v) {
  const crew = v.winner === 'crew';
  const traitors = v.players.filter((p) => p.traitor);
  const isHost = v.me === v.host;
  return `<div class="panel over ${crew ? 'blue' : 'red'}">
    <h2>${crew ? '🐟 승무원 승리' : '🔪 배신자 승리'}</h2>
    <p>배신자: ${traitors.map((p) => `<b style="color:${COLORS[p.color]}">${esc(p.name)}</b>`).join(', ')}</p>
    ${isHost ? '<div class="row"><button class="big primary" data-a="start">한 판 더</button><button class="big" data-a="lobby">대기실로</button></div>' : '<p class="wait">방장을 기다리는 중…</p>'}
    <button class="link" data-a="leave">나가기</button>
  </div>`;
}

// 근처에서 할 수 있는 행동
function nearby() {
  if (!view || view.phase !== 'play' || !me) return {};
  const alive = view.players.find((p) => p.id === view.me)?.alive;
  const near = (pt, r) => Math.hypot(pt.x - me.x, pt.y - me.y) <= r;
  const res = {};
  const myTask = view.myTasks.find((t) => !t.done && near(tileCenter(STATIONS.find((s) => s.id === t.station).tile), RULES.useRange));
  if (myTask) res.use = { kind: 'task', station: myTask.station };
  else if (alive && view.lightsOut && near(tileCenter(LIGHTS_PANEL.tile), RULES.useRange)) res.use = { kind: 'fix' };
  else if (alive && near(tileCenter(BUTTON.tile), RULES.useRange)) res.use = { kind: 'button' };
  if (alive) {
    const body = view.bodies.find((b) => near(b, RULES.reportRange));
    if (body) res.report = true;
    if (view.myRole === 'traitor') {
      let best = null, bd = RULES.killRange;
      for (const p of view.players) {
        if (p.id === view.me || !p.alive || p.traitor) continue;
        const o = others.get(p.id) || p;
        const d = Math.hypot(o.x - me.x, o.y - me.y);
        if (d <= bd) { bd = d; best = p.id; }
      }
      res.kill = best;
    }
  }
  return res;
}

function hudHtml(v) {
  const near = nearby();
  const alive = v.players.find((p) => p.id === v.me)?.alive;
  const traitor = v.myRole === 'traitor';
  const prog = v.progress.total ? v.progress.done / v.progress.total : 0;
  const tasks = v.myTasks.map((t) => { const s = STATIONS.find((x) => x.id === t.station); return `<li class="${t.done ? 'done' : ''}">${t.done ? '✔' : '•'} ${esc(s.name)} <small>${esc(roomName(s.room))}</small></li>`; }).join('');
  const useLabel = near.use?.kind === 'task' ? '임무' : near.use?.kind === 'fix' ? '복구' : near.use?.kind === 'button' ? `회의 (${v.emergencies})` : '사용';
  return `
    <div class="tl">
      <div class="prog"><span>전체 임무</span><div class="bar"><i style="width:${prog * 100}%"></i></div></div>
      <div class="role ${traitor ? 'red' : 'blue'}">${traitor ? '🔪 배신자' : '🐟 승무원'}${alive ? '' : ' · 👻 유령'}</div>
      <ul class="tasks">${traitor ? '<li><small>가짜 임무 (하는 척만)</small></li>' : ''}${tasks}</ul>
      ${v.lightsOut ? '<div class="alert">⚡ 정전! 전기실 차단기로</div>' : ''}
    </div>
    <div class="tr"><span class="room">${esc(me ? roomAt(me.x, me.y) : '')}</span><button class="icon" data-a="battery" title="배터리 절약">🔋${saver() ? '' : '<s>⚡</s>'}</button></div>
    <div class="actions">
      ${traitor && alive ? `<button class="act sab" data-a="sabotage" ${v.sabotageCd > 0 || v.lightsOut ? 'disabled' : ''}>정전${v.sabotageCd > 0 ? `<small>${v.sabotageCd}</small>` : ''}</button>` : ''}
      ${traitor && alive ? `<button class="act kill" data-a="kill" ${near.kill && v.killCd <= 0 ? '' : 'disabled'}>처치${v.killCd > 0 ? `<small>${v.killCd}</small>` : ''}</button>` : ''}
      ${alive ? `<button class="act report" data-a="report" ${near.report ? '' : 'disabled'}>신고</button>` : ''}
      <button class="act use" data-a="use" ${near.use ? '' : 'disabled'}>${useLabel}</button>
    </div>`;
}
const roomName = (id) => ({ galley: '식당', bridge: '조타실', engine: '기관실', electric: '전기실', lab: '연구실', oxygen: '산소실', medbay: '의무실', storage: '창고' }[id] || '');

// UI 갱신: 바뀐 것이 있을 때만 DOM을 다시 그린다 (배터리)
function updateUI(force) {
  if (!view) return;
  const phaseChanged = view.phase !== lastPhase;
  lastPhase = view.phase;
  hud.hidden = view.phase !== 'play';
  if (view.phase === 'play') {
    const h = hudHtml(view);
    if (force || h !== lastRender) { hud.innerHTML = h; lastRender = h; }
    if (phaseChanged || overlay.dataset.kind !== 'none') { overlay.innerHTML = ''; overlay.dataset.kind = 'none'; }
    return;
  }
  // 입력 중인 채팅이 날아가지 않게 채팅창 내용 보존
  const chatVal = $('#chatin')?.value;
  const focused = document.activeElement?.id === 'chatin';
  const html = view.phase === 'lobby' ? lobbyHtml(view) : view.phase === 'meeting' ? meetingHtml(view) : view.phase === 'result' ? resultHtml(view) : overHtml(view);
  if (html !== overlay.dataset.html) {
    overlay.innerHTML = `<div class="screen dim">${html}</div>`;
    overlay.dataset.html = html;
    overlay.dataset.kind = view.phase;
    const ci = $('#chatin');
    if (ci && chatVal) ci.value = chatVal;
    if (ci && focused) ci.focus();
    const chatBox = overlay.querySelector('.chat');
    if (chatBox) chatBox.scrollTop = chatBox.scrollHeight;
  }
}

function showFlash(text, cls, ms, sub = '') {
  flash = { until: performance.now() + ms };
  const el = $('#flash');
  el.className = `flash ${cls}`;
  el.innerHTML = `<b>${esc(text)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}`;
  el.hidden = false;
  clearTimeout(showFlash.t);
  showFlash.t = setTimeout(() => { el.hidden = true; }, ms);
}
function showToast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(showToast.t);
  showToast.t = setTimeout(() => { el.hidden = true; }, 2600);
}

function closeTask() { taskClose?.(); taskClose = null; }

// ── 입력 처리 ──
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled || b.tagName === 'FORM') return;
  const a = b.dataset.a;
  const name = () => { const n = ($('#name')?.value || '').trim() || `승무원${Math.floor(Math.random() * 90 + 10)}`; store.set('ss-name', n); return n; };
  if (a === 'host') return host(name());
  if (a === 'join') return join(name(), $('#code')?.value);
  if (a === 'leave') return leave();
  if (a === 'battery') {
    batteryMode = { auto: 'on', on: 'off', off: 'auto' }[batteryMode];
    store.set('ss-battery', batteryMode);
    applyQuality();
    showToast(`배터리 절약: ${{ auto: '자동 (배터리 30% 이하면 켜짐)', on: '켜짐 (30fps, 낮은 화질)', off: '꺼짐' }[batteryMode]}`);
    overlay.dataset.html = '';
    return view ? updateUI(true) : renderHome();
  }
  if (a === 'view') { store.set('ss-view', viewMode === '2d' ? '3d' : '2d'); const u = new URL(location.href); u.searchParams.delete('view'); location.href = u.toString(); return; }
  if (a === 'copy') { navigator.clipboard?.writeText(b.dataset.text).then(() => showToast('초대 링크를 복사했다'), () => showToast(b.dataset.text)); return; }
  if (a === 'color') return act({ a: 'color', color: Number(b.dataset.v) });
  if (a === 'start') return act({ a: 'start' });
  if (a === 'lobby') return act({ a: 'lobby' });
  if (a === 'vote') return act({ a: 'vote', target: b.dataset.v });
  if (a === 'report') return act({ a: 'report' });
  if (a === 'sabotage') return act({ a: 'sabotage' });
  if (a === 'kill') { const n = nearby(); if (n.kill) act({ a: 'kill', target: n.kill }); return; }
  if (a === 'use') return useNearby();
});
document.addEventListener('change', (e) => {
  const s = e.target.closest('[data-s]');
  if (s) act({ a: 'settings', settings: { [s.dataset.s]: Number(s.value) } });
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-a="chat"]');
  if (!f) return;
  e.preventDefault();
  const i = $('#chatin');
  if (i.value.trim()) act({ a: 'chat', text: i.value });
  i.value = '';
});
window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
    if (e.key === 'Enter' && document.activeElement.id === 'code') $('[data-a="join"]')?.click();
    return;
  }
  if (!view || view.phase !== 'play' || taskClose) return;
  const k = e.key.toLowerCase();
  if (k === 'e' || k === ' ') { e.preventDefault(); useNearby(); }
  else if (k === 'r') act({ a: 'report' });
  else if (k === 'q') { const n = nearby(); if (n.kill) act({ a: 'kill', target: n.kill }); }
});

function useNearby() {
  const n = nearby();
  if (!n.use) return;
  if (n.use.kind === 'button') return act({ a: 'emergency' });
  if (n.use.kind === 'fix') return act({ a: 'fix' });
  const st = STATIONS.find((s) => s.id === n.use.station);
  input.clear();
  taskClose = openTask($('#taskroot'), st.task, st.name, () => act({ a: 'task', station: st.id }), () => { taskClose = null; });
}

// ── 게임 루프 (배터리 절약 시 30fps, 탭이 숨겨지면 멈춤) ──
let lastT = performance.now();
let lastFrame = 0;
let uiTimer = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const minGap = saver() ? 1000 / 30 - 2 : 0;
  if (now - lastFrame < minGap) return;
  lastFrame = now;
  const dt = Math.min(0.25, (now - lastT) / 1000); // 느린 기기에서도 이동 속도는 같게
  lastT = now;
  const playing = view && view.phase === 'play';
  // 내 이동
  if (playing && me && !taskClose) {
    const d = input.dir();
    const moving = d.x !== 0 || d.y !== 0;
    if (moving) {
      const ghost = !view.players.find((p) => p.id === view.me)?.alive;
      const step = RULES.speed * dt;
      const n = ghost ? { x: me.x + d.x * step, y: me.y + d.y * step } : moveWithCollision(me.x, me.y, d.x * step, d.y * step);
      me.x = n.x; me.y = n.y;
      if (d.x) me.dir = d.x < 0 ? -1 : 1;
    }
    if (moving || me.moving) session?.pos(me.x, me.y, me.dir, moving);
    me.moving = moving;
  }
  // 다른 사람: 부드럽게 따라가기
  const k = 1 - Math.pow(0.0005, dt);
  for (const o of others.values()) { o.x += (o.tx - o.x) * k; o.y += (o.ty - o.y) * k; }
  if (!view) { renderer.draw({ me: null, players: [], bodies: [] }, now / 1000); return; }
  const mine = view.players.find((p) => p.id === view.me);
  const players = view.players.map((p) => (p.id === view.me ? { ...p, x: me?.x ?? p.x, y: me?.y ?? p.y, dir: me?.dir ?? p.dir, moving: me?.moving } : { ...p, ...(others.get(p.id) || {}) }));
  const traitor = view.myRole === 'traitor';
  const visionR = view.phase !== 'play' || !mine?.alive ? null : traitor ? 300 : view.lightsOut ? 95 : 230;
  renderer.draw({
    me: mine ? { ...mine, x: me?.x ?? mine.x, y: me?.y ?? mine.y } : null,
    players,
    bodies: view.bodies,
    highlight: playing ? view.myTasks.filter((t) => !t.done).map((t) => t.station) : [],
    lightsTarget: playing && view.lightsOut && !traitor,
    visionR,
  }, now / 1000);
  // HUD는 0.15초마다만 확인
  uiTimer += dt;
  if (playing && uiTimer > 0.15) { uiTimer = 0; updateUI(false); }
}
requestAnimationFrame(frame);

if (params.has('debug')) window.__ss = { get view() { return view; }, get me() { return me; }, set me(v) { me = v; }, get session() { return session; } };
renderHome();
