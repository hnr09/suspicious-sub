// 온라인 세션: 방장(host)은 게임 규칙을 실행하고 모두에게 화면 정보를 보낸다. 참가자(guest)는 입력만 보낸다.
// hub/link 인터페이스는 peer.js (PeerJS) 와 테스트용 가짜 연결이 똑같이 구현한다.
//
// 메시지
//  참가자 → 방장: {t:'hello', name} · {t:'pos', x, y, dir, moving} · {t:'act', a, ...}
//  방장 → 참가자: {t:'view', view} (상태가 바뀔 때 + 1초마다) · {t:'snap', p:[[id,x,y,dir,moving],...]} (초당 10번) · {t:'ev', events} · {t:'err', reason}
import * as G from '../core/game.js';

const SNAP_MS = 100;
const TICK_MS = 50;

const ACTIONS = {
  kill: (g, id, m) => G.kill(g, id, m.target),
  report: (g, id) => G.report(g, id),
  emergency: (g, id) => G.emergency(g, id),
  vote: (g, id, m) => G.vote(g, id, m.target),
  chat: (g, id, m) => G.chat(g, id, m.text),
  task: (g, id, m) => G.completeTask(g, id, m.station),
  sabotage: (g, id) => G.sabotage(g, id),
  fix: (g, id) => G.fixLights(g, id),
  color: (g, id, m) => G.setColor(g, id, m.color),
  // 방장만
  start: (g, id) => (id === g.order[0] ? G.startGame(g) : { ok: false, reason: '방장만 시작할 수 있다' }),
  settings: (g, id, m) => (id === g.order[0] ? G.setSettings(g, m.settings || {}) : { ok: false, reason: '방장만 바꿀 수 있다' }),
  lobby: (g, id) => (id === g.order[0] ? G.backToLobby(g) : { ok: false, reason: '방장만 할 수 있다' }),
};

// 이벤트를 누구에게 보낼지 (처치는 당사자만 안다)
const eventFor = (e, id) => (e.type === 'kill' ? e.by === id || e.target === id : true);

export function createHost({ hub, name, onView, onSnap, onEvents, onError }) {
  const g = G.createGame();
  const HOST = 'host';
  G.addPlayer(g, HOST, name);
  const peers = new Set();
  let sentVersion = -1;
  let last = performance.now();
  const lastPos = {};

  const sendView = () => {
    for (const id of peers) hub.send(id, { t: 'view', view: G.viewFor(g, id) });
    onView?.(G.viewFor(g, HOST));
    sentVersion = g.version;
  };
  const sendEvents = (events) => {
    if (!events?.length) return;
    for (const id of peers) { const ev = events.filter((e) => eventFor(e, id)); if (ev.length) hub.send(id, { t: 'ev', events: ev }); }
    const mine = events.filter((e) => eventFor(e, HOST));
    if (mine.length) onEvents?.(mine);
  };
  const apply = (id, m) => {
    const fn = ACTIONS[m?.a];
    if (!fn) return;
    const r = fn(g, id, m);
    if (!r.ok) { if (id === HOST) onError?.(r.reason); else hub.send(id, { t: 'err', reason: r.reason }); return; }
    sendEvents(r.events);
    if (g.version !== sentVersion) sendView();
  };

  hub.onJoin((id) => { peers.add(id); });
  hub.onLeave((id) => {
    peers.delete(id);
    const r = G.removePlayer(g, id);
    sendEvents(r.events);
    sendView();
  });
  hub.onMessage((id, m) => {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') {
      if (g.players[id]) return;
      const r = G.addPlayer(g, id, m.name);
      if (!r.ok) { hub.send(id, { t: 'err', reason: r.reason, fatal: true }); return; }
      sendView();
    } else if (m.t === 'pos') {
      const now = performance.now();
      G.setPosition(g, id, +m.x, +m.y, m.dir, m.moving, (now - (lastPos[id] ?? now - 100)) / 1000);
      lastPos[id] = now;
    } else if (m.t === 'act') apply(id, m);
  });

  const snap = () => g.order.map((id) => { const p = g.players[id]; return [id, Math.round(p.x), Math.round(p.y), p.dir, p.moving ? 1 : 0]; });
  const tickTimer = setInterval(() => {
    const now = performance.now();
    const dt = Math.min(0.5, (now - last) / 1000);
    last = now;
    const events = G.tick(g, dt);
    sendEvents(events);
    if (g.version !== sentVersion) sendView();
  }, TICK_MS);
  let n = 0;
  const snapTimer = setInterval(() => {
    if (g.phase !== 'play') return;
    const s = snap();
    // 산 사람에게는 유령 위치를 보내지 않는다
    for (const id of peers) {
      const me = g.players[id];
      const vis = me && !me.alive ? s : s.filter(([pid]) => g.players[pid].alive || pid === id);
      hub.send(id, { t: 'snap', p: vis });
    }
    onSnap?.(g.players[HOST].alive ? s.filter(([pid]) => g.players[pid].alive || pid === HOST) : s);
    if (++n % 10 === 0) sendView(); // 1초마다 전체 화면 정보 (타이머/쿨타임)
  }, SNAP_MS);

  queueMicrotask(sendView);
  return {
    id: HOST,
    game: g,
    pos(x, y, dir, moving) { G.setPosition(g, HOST, x, y, dir, moving, 0.2); },
    act(m) { apply(HOST, m); },
    close() { clearInterval(tickTimer); clearInterval(snapTimer); hub.close?.(); },
  };
}

export function createGuest({ link, name, onView, onSnap, onEvents, onError, onClosed }) {
  let id = null;
  link.onMessage((m) => {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'view' && m.view) { id = m.view.me; onView?.(m.view); }
    else if (m.t === 'snap' && Array.isArray(m.p)) onSnap?.(m.p);
    else if (m.t === 'ev' && Array.isArray(m.events)) onEvents?.(m.events);
    else if (m.t === 'err') onError?.(String(m.reason || '오류'), !!m.fatal);
  });
  link.onClose?.(() => onClosed?.());
  link.send({ t: 'hello', name });
  let lastSent = 0;
  return {
    get id() { return id; },
    pos(x, y, dir, moving) {
      const now = performance.now();
      if (now - lastSent < 66) return; // 초당 15번까지
      lastSent = now;
      link.send({ t: 'pos', x: Math.round(x), y: Math.round(y), dir, moving: !!moving });
    },
    act(m) { link.send({ t: 'act', ...m }); },
    close() { link.close?.(); },
  };
}
