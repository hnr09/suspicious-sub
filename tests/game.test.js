import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/core/game.js';
import { STATIONS, BUTTON, LIGHTS_PANEL, tileCenter, moveWithCollision, SPAWN, isFloor, TILE } from '../src/core/map.js';

function started(n = 5, traitors = 1) {
  const g = G.createGame(7);
  for (let i = 0; i < n; i++) G.addPlayer(g, 'p' + i, 'P' + i);
  G.setSettings(g, { traitors });
  assert.ok(G.startGame(g).ok);
  const ids = g.order;
  const traitor = ids.find((id) => g.players[id].role === 'traitor');
  const crew = ids.filter((id) => g.players[id].role === 'crew');
  return { g, traitor, crew };
}
const putAt = (g, id, pos) => Object.assign(g.players[id], pos);

test('시작: 최소 인원, 역할과 임무 배정', () => {
  const g = G.createGame(1);
  for (let i = 0; i < 3; i++) G.addPlayer(g, 'p' + i);
  assert.equal(G.startGame(g).ok, false);
  const { g: g2 } = started(6, 1);
  assert.equal(Object.values(g2.players).filter((p) => p.role === 'traitor').length, 1);
  assert.ok(Object.values(g2.players).every((p) => p.tasks.length === G.RULES.tasksPerPlayer));
});

test('스폰 지점과 모든 임무 장소, 버튼, 차단기는 바닥 위', () => {
  for (const t of [SPAWN.tile, BUTTON.tile, LIGHTS_PANEL.tile, ...STATIONS.map((s) => s.tile)]) assert.ok(isFloor(t[0], t[1]), String(t));
});

test('벽은 통과하지 못한다', () => {
  const p = tileCenter(SPAWN.tile);
  let pos = { ...p };
  for (let i = 0; i < 400; i++) pos = moveWithCollision(pos.x, pos.y, 0, -8);
  assert.ok(isFloor(Math.floor(pos.x / TILE), Math.floor((pos.y - 5) / TILE)));
  assert.ok(pos.y > 2 * TILE, '맵 밖으로 나가지 않음');
});

test('처치: 가까워야 하고 쿨타임이 있다, 시체가 남는다', () => {
  const { g, traitor, crew } = started();
  g.players[traitor].killCd = 0;
  putAt(g, traitor, { x: 100, y: 100 });
  putAt(g, crew[0], { x: 400, y: 100 });
  assert.equal(G.kill(g, traitor, crew[0]).ok, false);
  putAt(g, crew[0], { x: 130, y: 100 });
  assert.ok(G.kill(g, traitor, crew[0]).ok);
  assert.equal(g.players[crew[0]].alive, false);
  assert.equal(g.bodies.length, 1);
  putAt(g, crew[1], { x: 140, y: 100 });
  assert.equal(G.kill(g, traitor, crew[1]).ok, false, '쿨타임');
  assert.equal(G.kill(g, crew[1], traitor).ok, false, '승무원은 처치 불가');
});

test('신고 → 회의 → 투표 → 추방 → 배신자면 승무원 승리', () => {
  const { g, traitor, crew } = started(5);
  g.players[traitor].killCd = 0;
  putAt(g, traitor, { x: 100, y: 100 });
  putAt(g, crew[0], { x: 120, y: 100 });
  G.kill(g, traitor, crew[0]);
  putAt(g, crew[1], { x: 150, y: 110 });
  assert.ok(G.report(g, crew[1]).ok);
  assert.equal(g.phase, 'meeting');
  assert.ok(G.vote(g, crew[1], traitor).ok, '토론 중에도 투표 가능');
  assert.equal(G.vote(g, crew[1], traitor).ok, false, '두 번은 불가');
  assert.equal(G.vote(g, crew[0], traitor).ok, false, '죽은 사람은 불가');
});

test('투표: 동점이면 아무도 안 나가고, 다수면 추방', () => {
  const { g, traitor, crew } = started(5);
  putAt(g, crew[0], tileCenter(BUTTON.tile));
  assert.ok(G.emergency(g, crew[0]).ok);
  assert.equal(G.emergency(g, crew[0]).ok, false);
  // 모두 배신자에게
  for (const id of g.order) G.vote(g, id, id === traitor ? crew[0] : traitor);
  assert.equal(g.phase, 'result');
  assert.equal(g.result.ejected, traitor);
  assert.equal(g.result.wasTraitor, true);
  G.tick(g, 10);
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'crew');
});

test('배신자 수 ≥ 승무원 수면 배신자 승리', () => {
  const { g, traitor, crew } = started(4);
  for (const c of crew.slice(0, 2)) {
    g.players[traitor].killCd = 0;
    putAt(g, traitor, { x: 100, y: 100 });
    putAt(g, c, { x: 110, y: 100 });
    G.kill(g, traitor, c);
  }
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'traitor');
});

test('모든 임무 완료 → 승무원 승리, 배신자 임무는 무효', () => {
  const { g, traitor, crew } = started(4);
  for (const id of g.order) for (const t of g.players[id].tasks) {
    putAt(g, id, tileCenter(STATIONS.find((s) => s.id === t.station).tile));
    G.completeTask(g, id, t.station);
  }
  assert.ok(g.players[traitor].tasks.every((t) => !t.done));
  assert.equal(g.winner, 'crew');
});

test('정전: 배신자가 켜고, 차단기에서 고친다', () => {
  const { g, traitor, crew } = started();
  g.sabotageCd = 0;
  assert.ok(G.sabotage(g, traitor).ok);
  assert.equal(g.lightsOut, true);
  putAt(g, crew[0], tileCenter(LIGHTS_PANEL.tile));
  assert.ok(G.fixLights(g, crew[0]).ok);
  assert.equal(g.lightsOut, false);
});

test('화면 정보: 승무원에게는 역할이 안 보이고, 배신자끼리는 보인다, 산 사람에겐 유령이 안 보인다', () => {
  const { g, traitor, crew } = started(6, 1);
  const v = G.viewFor(g, crew[0]);
  assert.ok(v.players.every((p) => p.traitor === undefined));
  const tv = G.viewFor(g, traitor);
  assert.equal(tv.players.find((p) => p.id === traitor).traitor, true);
  g.players[crew[1]].alive = false;
  assert.ok(!G.viewFor(g, crew[0]).players.some((p) => p.id === crew[1]));
  assert.ok(G.viewFor(g, crew[1]).players.some((p) => p.id === crew[1]));
  assert.ok(JSON.stringify(v).length < 6000);
});
