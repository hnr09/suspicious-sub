// 캔버스 렌더러: 위에서 내려다보는 2D + 입체감(벽 높이, 그림자, 시야 어둠).
// 고정된 맵은 한 번만 그려 두고(오프스크린), 매 프레임엔 캐릭터/시체/시야만 그린다 → 배터리 절약.
import { TILE, COLS, ROWS, ROOMS, STATIONS, BUTTON, LIGHTS_PANEL, isFloor, tileCenter } from '../core/map.js';
import { COLORS } from '../core/game.js';

const WALL_H = 18; // 벽 앞면 높이(px)

function buildMapCanvas() {
  const c = document.createElement('canvas');
  c.width = COLS * TILE;
  c.height = ROWS * TILE + WALL_H;
  const g = c.getContext('2d');
  g.fillStyle = '#05080c';
  g.fillRect(0, 0, c.width, c.height);
  const roomOf = (tx, ty) => ROOMS.find(({ rect: [x, y, w, h] }) => tx >= x && ty >= y && tx < x + w && ty < y + h);
  // 바닥
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    if (!isFloor(tx, ty)) continue;
    const r = roomOf(tx, ty);
    g.fillStyle = r ? r.color : '#1e2a33';
    g.fillRect(tx * TILE, ty * TILE, TILE, TILE);
    g.fillStyle = (tx + ty) % 2 ? '#ffffff08' : '#00000010';
    g.fillRect(tx * TILE, ty * TILE, TILE, TILE);
    g.strokeStyle = '#00000030';
    g.strokeRect(tx * TILE + 0.5, ty * TILE + 0.5, TILE - 1, TILE - 1);
  }
  // 벽: 바닥과 맞닿은 칸에 윗면 + (아래가 바닥이면) 앞면
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    if (isFloor(tx, ty)) continue;
    let near = false;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (isFloor(tx + i, ty + j)) near = true;
    if (!near) continue;
    const x = tx * TILE, y = ty * TILE;
    g.fillStyle = '#3c4a55';
    g.fillRect(x, y, TILE, TILE);
    g.fillStyle = '#4c5c68';
    g.fillRect(x + 2, y + 2, TILE - 4, TILE - 8);
    if (isFloor(tx, ty + 1)) {
      const grd = g.createLinearGradient(0, y + TILE, 0, y + TILE + WALL_H);
      grd.addColorStop(0, '#26313a');
      grd.addColorStop(1, '#141b21');
      g.fillStyle = grd;
      g.fillRect(x, y + TILE, TILE, WALL_H);
      g.fillStyle = '#6a7a86';
      g.fillRect(x + 5, y + TILE + 5, 3, 3); // 리벳
      g.fillRect(x + TILE - 8, y + TILE + 5, 3, 3);
      g.fillStyle = '#00000040';
      g.fillRect(x, y + TILE + WALL_H, TILE, 6); // 벽 그림자
    }
  }
  // 둥근 창(현창)
  for (const r of ROOMS) {
    const [x, y, w] = r.rect;
    for (let i = 2; i < w - 1; i += 4) {
      const cx = (x + i) * TILE, cy = (y - 1) * TILE + TILE / 2;
      g.fillStyle = '#0a2a44';
      g.beginPath(); g.arc(cx, cy, 9, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#c8a050'; g.lineWidth = 3; g.stroke();
      g.fillStyle = '#4ab0ff44'; g.beginPath(); g.arc(cx - 3, cy - 3, 3, 0, Math.PI * 2); g.fill();
    }
  }
  // 방 이름
  g.font = 'bold 22px sans-serif';
  g.textAlign = 'center';
  for (const r of ROOMS) {
    const [x, y, w, h] = r.rect;
    g.fillStyle = '#ffffff22';
    g.fillText(r.name, (x + w / 2) * TILE, (y + h / 2) * TILE + 8);
  }
  // 회의 테이블 + 긴급 버튼
  const b = tileCenter(BUTTON.tile);
  g.fillStyle = '#00000050'; g.beginPath(); g.ellipse(b.x, b.y + 14, 70, 26, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#6a5a4a'; g.beginPath(); g.ellipse(b.x, b.y + 6, 66, 40, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#8a7a66'; g.beginPath(); g.ellipse(b.x, b.y, 66, 40, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#5a1010'; g.beginPath(); g.ellipse(b.x, b.y + 3, 16, 11, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#e8302a'; g.beginPath(); g.ellipse(b.x, b.y, 15, 10, 0, 0, Math.PI * 2); g.fill();
  // 임무 장치 (모두 같은 모양 — 누구 임무인지는 화면에서 따로 표시)
  for (const s of STATIONS) {
    const p = tileCenter(s.tile);
    g.fillStyle = '#00000050'; g.fillRect(p.x - 13, p.y + 8, 26, 6);
    g.fillStyle = '#2a333b'; g.fillRect(p.x - 12, p.y - 14, 24, 24);
    g.fillStyle = '#3a4650'; g.fillRect(p.x - 12, p.y - 14, 24, 6);
    g.fillStyle = '#1a6a5a'; g.fillRect(p.x - 8, p.y - 6, 16, 10);
  }
  // 전기실 차단기
  const l = tileCenter(LIGHTS_PANEL.tile);
  g.fillStyle = '#2a2a1a'; g.fillRect(l.x - 12, l.y - 16, 24, 28);
  g.fillStyle = '#f2c14e'; g.beginPath(); g.moveTo(l.x + 2, l.y - 12); g.lineTo(l.x - 5, l.y); g.lineTo(l.x, l.y); g.lineTo(l.x - 2, l.y + 8); g.lineTo(l.x + 6, l.y - 3); g.lineTo(l.x + 1, l.y - 3); g.fill();
  return c;
}

// 물고기 승무원: 둥근 몸통 + 꼬리 + 잠수 헬멧
export function drawCrew(g, x, y, colorIdx, dir, t, moving, { ghost = false, dead = false, scale = 1 } = {}) {
  const col = COLORS[colorIdx] ?? '#ccc';
  g.save();
  g.translate(x, y);
  g.scale(scale * (dir < 0 ? -1 : 1), scale);
  if (ghost) g.globalAlpha = 0.45;
  if (dead) {
    g.rotate(Math.PI / 2);
    g.translate(0, -6);
  }
  const bob = moving && !dead ? Math.sin(t * 14) * 2 : Math.sin(t * 2) * 0.8;
  if (!ghost && !dead) { g.fillStyle = '#00000055'; g.beginPath(); g.ellipse(0, 14, 15, 5, 0, 0, Math.PI * 2); g.fill(); }
  // 다리
  if (!ghost && !dead) {
    const step = moving ? Math.sin(t * 14) * 4 : 0;
    g.fillStyle = shade(col, -40);
    g.fillRect(-7 + step, 6 + bob * 0.3, 5, 8);
    g.fillRect(2 - step, 6 + bob * 0.3, 5, 8);
  }
  g.translate(0, -bob);
  // 꼬리
  g.fillStyle = shade(col, -25);
  g.beginPath(); g.moveTo(-12, -2); g.lineTo(-22, -10 + Math.sin(t * 8) * 2); g.lineTo(-22, 6 + Math.sin(t * 8) * 2); g.closePath(); g.fill();
  // 몸통
  g.fillStyle = col;
  g.beginPath(); g.ellipse(0, -2, 15, 13, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = shade(col, 30);
  g.beginPath(); g.ellipse(-3, 4, 9, 5, 0, 0, Math.PI * 2); g.fill();
  // 지느러미
  g.fillStyle = shade(col, -20);
  g.beginPath(); g.moveTo(-2, -14); g.lineTo(6, -20); g.lineTo(8, -12); g.fill();
  // 헬멧
  g.fillStyle = '#a8d8ff88';
  g.beginPath(); g.arc(6, -6, 9, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#c8a050'; g.lineWidth = 2.5; g.stroke();
  g.fillStyle = '#ffffffcc'; g.beginPath(); g.arc(9, -9, 2.5, 0, Math.PI * 2); g.fill();
  // 눈
  g.fillStyle = dead ? '#000' : '#111';
  if (dead) { g.font = 'bold 9px sans-serif'; g.fillText('x', 5, -3); }
  else { g.beginPath(); g.arc(8, -5, 2.2, 0, Math.PI * 2); g.fill(); }
  g.restore();
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, v + amt));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

export function createRenderer(canvas) {
  const g = canvas.getContext('2d');
  const map = buildMapCanvas();
  const fog = document.createElement('canvas');
  const fg = fog.getContext('2d');
  let quality = { dpr: Math.min(2, window.devicePixelRatio || 1), fancy: true };
  let W = 0, H = 0, zoom = 1;

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * quality.dpr);
    canvas.height = Math.round(h * quality.dpr);
    fog.width = Math.round(w * quality.dpr * (quality.fancy ? 0.5 : 0.25));
    fog.height = Math.round(h * quality.dpr * (quality.fancy ? 0.5 : 0.25));
    W = w; H = h;
    // 화면 짧은 쪽에 약 640px의 게임 공간이 보이도록
    zoom = Math.max(0.55, Math.min(1.6, Math.min(w, h) / 560));
  }
  window.addEventListener('resize', resize);
  resize();

  function setQuality(q) { quality = { ...quality, ...q }; resize(); }

  // scene: { me, players:[{id,x,y,dir,moving,color,alive,name,traitor}], bodies, view, highlight:Set(stationId), vision }
  function draw(scene, t) {
    const { me } = scene;
    const camX = me ? me.x : COLS * TILE / 2, camY = me ? me.y : ROWS * TILE / 2;
    g.setTransform(quality.dpr, 0, 0, quality.dpr, 0, 0);
    g.fillStyle = '#05080c';
    g.fillRect(0, 0, W, H);
    g.save();
    g.translate(W / 2, H / 2);
    g.scale(zoom, zoom);
    g.translate(-camX, -camY);
    // 보이는 부분만 맵에서 잘라 그린다
    const vw = W / zoom, vh = H / zoom;
    const sx = Math.max(0, camX - vw / 2 - 40), sy = Math.max(0, camY - vh / 2 - 40);
    const sw = Math.min(map.width - sx, vw + 80), sh = Math.min(map.height - sy, vh + 80);
    g.drawImage(map, sx, sy, sw, sh, sx, sy, sw, sh);

    // 내 임무 표시 (노란 빛)
    for (const id of scene.highlight || []) {
      const s = STATIONS.find((x) => x.id === id);
      if (!s) continue;
      const p = tileCenter(s.tile);
      g.strokeStyle = `rgba(255,216,74,${0.5 + Math.sin(t * 4) * 0.3})`;
      g.lineWidth = 3;
      g.strokeRect(p.x - 15, p.y - 17, 30, 30);
    }
    if (scene.lightsTarget) {
      const p = tileCenter(LIGHTS_PANEL.tile);
      g.strokeStyle = `rgba(255,80,60,${0.5 + Math.sin(t * 6) * 0.4})`;
      g.lineWidth = 3;
      g.strokeRect(p.x - 16, p.y - 19, 32, 34);
    }
    // 시체
    for (const b of scene.bodies || []) drawCrew(g, b.x, b.y, b.color, 1, t, false, { dead: true });
    // 캐릭터 (아래쪽이 앞에 오도록 y 정렬)
    const list = [...scene.players].sort((a, b) => a.y - b.y);
    for (const p of list) {
      if (scene.visionR && p.id !== me?.id && p.alive && me?.alive && Math.hypot(p.x - camX, p.y - camY) > scene.visionR + 10) continue;
      drawCrew(g, p.x, p.y, p.color, p.dir, t, p.moving, { ghost: !p.alive });
      g.font = 'bold 12px sans-serif';
      g.textAlign = 'center';
      g.lineWidth = 3;
      g.strokeStyle = '#000';
      g.fillStyle = p.traitor ? '#ff5a4a' : '#fff';
      g.strokeText(p.name, p.x, p.y - 26);
      g.fillText(p.name, p.x, p.y - 26);
    }
    g.restore();

    // 시야: 어둠을 깔고 내 주변만 동그랗게 비춘다
    if (scene.visionR && me) {
      const k = fog.width / W;
      fg.setTransform(1, 0, 0, 1, 0, 0);
      fg.globalCompositeOperation = 'source-over';
      fg.clearRect(0, 0, fog.width, fog.height);
      fg.fillStyle = 'rgba(2,6,12,0.94)';
      fg.fillRect(0, 0, fog.width, fog.height);
      fg.globalCompositeOperation = 'destination-out';
      const r = scene.visionR * zoom * k;
      const cx = (W / 2) * k, cy = (H / 2) * k;
      const grd = fg.createRadialGradient(cx, cy, r * 0.55, cx, cy, r);
      grd.addColorStop(0, 'rgba(0,0,0,1)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      fg.fillStyle = grd;
      fg.beginPath(); fg.arc(cx, cy, r, 0, Math.PI * 2); fg.fill();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.imageSmoothingEnabled = true;
      g.drawImage(fog, 0, 0, canvas.width, canvas.height);
    }
  }

  return { draw, resize, setQuality };
}
