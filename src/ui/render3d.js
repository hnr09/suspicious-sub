// 3D 렌더러 (Three.js): 로우폴리 + 저해상도 픽셀 업스케일, 비스듬한 탑다운 카메라.
// 2D 렌더러(render.js)와 같은 인터페이스: draw(scene, t), resize(), setQuality(q)
// 좌표: 게임 px → 월드 단위 (1타일 = 1)
import * as THREE from 'three';
import { TILE, COLS, ROWS, ROOMS, STATIONS, BUTTON, LIGHTS_PANEL, isFloor, tileCenter } from '../core/map.js';
import { COLORS } from '../core/game.js';

const W2 = (px) => px / TILE;
const WALL_H = 1.4;
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, metalness: 0.05, ...extra });

function textSprite(text, color = '#ffffff', size = 28) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  g.font = `bold ${size}px sans-serif`;
  const w = Math.ceil(g.measureText(text).width) + 16;
  c.width = w; c.height = size + 14;
  g.font = `bold ${size}px sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = '#000';
  g.strokeText(text, w / 2, c.height / 2);
  g.fillStyle = color;
  g.fillText(text, w / 2, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(w / 70, c.height / 70, 1);
  s.renderOrder = 10;
  return s;
}

// 로우폴리 물고기 승무원
function makeCrew(colorIdx) {
  const col = new THREE.Color(COLORS[colorIdx] ?? '#ccc');
  const g = new THREE.Group();
  const body = new THREE.Group();
  const bm = mat(col, { emissive: col.clone().multiplyScalar(0.18) });
  const torso = new THREE.Mesh(new THREE.IcosahedronGeometry(0.36, 1), bm);
  torso.scale.set(1.15, 0.95, 0.9);
  torso.position.y = 0.48;
  const belly = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24, 1), mat(col.clone().offsetHSL(0, -0.1, 0.18)));
  belly.position.set(0.05, 0.38, 0.12);
  belly.scale.set(1, 0.7, 0.8);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.38, 4), mat(col.clone().offsetHSL(0, 0, -0.12)));
  tail.rotation.z = Math.PI / 2;
  tail.position.set(-0.52, 0.5, 0);
  const fin = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.22, 3), mat(col.clone().offsetHSL(0, 0, -0.1)));
  fin.position.set(-0.05, 0.86, 0);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), new THREE.MeshStandardMaterial({ color: 0xa8d8ff, transparent: true, opacity: 0.45, roughness: 0.1, metalness: 0.3 }));
  helmet.position.set(0.24, 0.6, 0);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.04, 5, 12), mat(0xc8a050, { metalness: 0.7, roughness: 0.3 }));
  rim.position.set(0.18, 0.6, 0);
  rim.rotation.y = Math.PI / 2;
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 4), new THREE.MeshBasicMaterial({ color: 0x111111 }));
  eye.position.set(0.36, 0.64, 0.09);
  body.add(torso, belly, tail, fin, helmet, rim, eye);
  const legs = [-0.12, 0.12].map((z) => {
    const l = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.22, 0.1), mat(col.clone().offsetHSL(0, 0, -0.2)));
    l.position.set(0, 0.11, z);
    g.add(l);
    return l;
  });
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.34, 12), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.01;
  g.add(body, shadow);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.scale.setScalar(1.25);
  return { group: g, body, tail, legs, shadow, colorIdx, mats: [] };
}

export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x03070c);
  scene.fog = new THREE.Fog(0x03070c, 10, 22);
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 80);
  let quality = { pixel: 2, fancy: true };

  // ── 조명 ──
  scene.add(new THREE.HemisphereLight(0x8ab0d0, 0x1a2430, 1.25));
  scene.add(new THREE.AmbientLight(0x404858, 0.6));
  const sun = new THREE.DirectionalLight(0x9ac8ff, 0.35);
  sun.position.set(-10, 20, 8);
  scene.add(sun);
  const lamp = new THREE.PointLight(0xffd8a0, 40, 9, 1.3); // 내 주변 시야 (따뜻한 손전등 빛)
  scene.add(lamp);
  const alarm = new THREE.PointLight(0xff2010, 0, 30, 1);    // 정전 경보
  scene.add(alarm);

  // ── 맵: 바닥/벽은 인스턴스로 한 번에 ──
  const floorTiles = [], wallTiles = [];
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    if (isFloor(tx, ty)) floorTiles.push([tx, ty]);
    else {
      let near = false;
      for (let j = -1; j <= 1 && !near; j++) for (let i = -1; i <= 1; i++) if (isFloor(tx + i, ty + j)) { near = true; break; }
      if (near) wallTiles.push([tx, ty]);
    }
  }
  const roomOf = (tx, ty) => ROOMS.find(({ rect: [x, y, w, h] }) => tx >= x && ty >= y && tx < x + w && ty < y + h);
  const floorMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.1, 1), mat(0xffffff, { roughness: 0.95 }), floorTiles.length);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  floorTiles.forEach(([tx, ty], i) => {
    m4.makeTranslation(tx + 0.5, -0.05, ty + 0.5);
    floorMesh.setMatrixAt(i, m4);
    const r = roomOf(tx, ty);
    c.set(r ? r.color : '#1e2a33').offsetHSL(0, 0, (tx + ty) % 2 ? 0.02 : -0.01);
    floorMesh.setColorAt(i, c);
  });
  floorMesh.receiveShadow = true;
  scene.add(floorMesh);
  // 카메라 쪽(남쪽) 벽은 낮게: 방 안이 가려지지 않는 단면도 느낌
  const wallMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat(0x3c4a55), wallTiles.length);
  const wallH = ([tx, ty]) => (isFloor(tx, ty - 1) && !isFloor(tx, ty + 1) ? 0.35 : WALL_H);
  const s3 = new THREE.Vector3(), q0 = new THREE.Quaternion(), p3 = new THREE.Vector3();
  wallTiles.forEach(([tx, ty], i) => {
    const h = wallH([tx, ty]);
    m4.compose(p3.set(tx + 0.5, h / 2, ty + 0.5), q0, s3.set(1, h, 1));
    wallMesh.setMatrixAt(i, m4);
    c.set((tx * 7 + ty * 3) % 5 === 0 ? '#46545f' : '#3a4651');
    wallMesh.setColorAt(i, c);
  });
  wallMesh.castShadow = true;
  scene.add(wallMesh);
  // 벽 윗면 철판 덮개
  const capMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.02, 0.06, 1.02), mat(0x5a6a76, { metalness: 0.4, roughness: 0.5 }), wallTiles.length);
  wallTiles.forEach(([tx, ty], i) => { m4.makeTranslation(tx + 0.5, wallH([tx, ty]) + 0.03, ty + 0.5); capMesh.setMatrixAt(i, m4); });
  scene.add(capMesh);

  // 방 이름 (바닥에 눕힌 글자)
  for (const r of ROOMS) {
    const [x, y, w, h] = r.rect;
    const s = textSprite(r.name, '#ffffff55', 40);
    s.material.depthTest = true;
    s.position.set(x + w / 2, 0.05, y + h / 2);
    s.scale.multiplyScalar(1.4);
    scene.add(s);
  }
  // 회의 테이블 + 긴급 버튼
  const bt = tileCenter(BUTTON.tile);
  const table = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.12, 16), mat(0x8a7a66));
  table.position.set(W2(bt.x), 0.62, W2(bt.y));
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.5, 0.6, 8), mat(0x5a4a3a));
  leg.position.set(W2(bt.x), 0.3, W2(bt.y));
  const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.16, 12), mat(0xe8302a, { emissive: 0x5a0000 }));
  btn.position.set(W2(bt.x), 0.76, W2(bt.y));
  scene.add(table, leg, btn);
  // 임무 장치
  const stationMesh = {};
  for (const s of STATIONS) {
    const p = tileCenter(s.tile);
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.8, 0.5), mat(0x2a333b));
    base.position.y = 0.4;
    const scr = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.05), new THREE.MeshStandardMaterial({ color: 0x1a6a5a, emissive: 0x0a4a3a }));
    scr.position.set(0, 0.72, 0.24);
    scr.rotation.x = -0.4;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 16), new THREE.MeshBasicMaterial({ color: 0xffd84a, transparent: true, opacity: 0, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    g.add(base, scr, ring);
    g.position.set(W2(p.x), 0, W2(p.y));
    scene.add(g);
    stationMesh[s.id] = { ring, scr };
  }
  // 전기실 차단기
  const lp = tileCenter(LIGHTS_PANEL.tile);
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.0, 0.3), mat(0x2a2a1a));
  panel.position.set(W2(lp.x), 0.5, W2(lp.y));
  const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.05), new THREE.MeshStandardMaterial({ color: 0xf2c14e, emissive: 0x6a5000 }));
  bolt.position.set(W2(lp.x), 0.65, W2(lp.y) + 0.16);
  const panelRing = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.68, 16), new THREE.MeshBasicMaterial({ color: 0xff4030, transparent: true, opacity: 0, side: THREE.DoubleSide }));
  panelRing.rotation.x = -Math.PI / 2;
  panelRing.position.set(W2(lp.x), 0.03, W2(lp.y));
  scene.add(panel, bolt, panelRing);

  // ── 캐릭터 / 시체 캐시 ──
  const crews = new Map();   // id → { crew, label, name }
  const bodies = new Map();  // id → group
  function crewFor(p) {
    let e = crews.get(p.id);
    if (!e || e.crew.colorIdx !== p.color || e.name !== p.name || e.traitor !== !!p.traitor) {
      if (e) { scene.remove(e.crew.group); scene.remove(e.label); }
      const crew = makeCrew(p.color);
      const label = textSprite(p.name, p.traitor ? '#ff5a4a' : '#ffffff', 26);
      scene.add(crew.group, label);
      e = { crew, label, name: p.name, traitor: !!p.traitor };
      crews.set(p.id, e);
    }
    return e;
  }
  function bodyFor(b) {
    let g = bodies.get(b.id);
    if (!g) {
      const crew = makeCrew(b.color);
      crew.group.rotation.z = Math.PI / 2;
      crew.group.position.y = 0.3;
      g = new THREE.Group();
      const pool = new THREE.Mesh(new THREE.CircleGeometry(0.55, 10), new THREE.MeshBasicMaterial({ color: 0x6a0808 }));
      pool.rotation.x = -Math.PI / 2;
      pool.position.y = 0.012;
      g.add(pool, crew.group);
      scene.add(g);
      bodies.set(b.id, g);
    }
    return g;
  }

  let Wpx = 1, Hpx = 1;
  function resize() {
    Wpx = canvas.clientWidth; Hpx = canvas.clientHeight;
    renderer.setSize(Math.max(1, Math.floor(Wpx / quality.pixel)), Math.max(1, Math.floor(Hpx / quality.pixel)), false);
    camera.aspect = Wpx / Hpx;
    camera.fov = Wpx / Hpx < 0.8 ? 56 : 46;
    camera.updateProjectionMatrix();
    renderer.shadowMap.enabled = quality.fancy;
  }
  window.addEventListener('resize', resize);
  function setQuality(q) {
    quality = q.fancy === false ? { pixel: 3, fancy: false } : { pixel: 2, fancy: true };
    resize();
  }
  resize();

  const camTarget = new THREE.Vector3(COLS / 2, 0, ROWS / 2);
  function draw(sc, t) {
    const me = sc.me;
    if (me) camTarget.lerp(new THREE.Vector3(W2(me.x), 0, W2(me.y)), 0.2);
    const portrait = Wpx / Hpx < 0.8;
    camera.position.set(camTarget.x, camTarget.y + (portrait ? 10 : 8.2), camTarget.z + (portrait ? 5 : 5.6));
    camera.lookAt(camTarget.x, 0, camTarget.z - 0.5);

    // 시야: 내 머리 위 조명. 정전이면 좁아지고 붉은 경보가 깜빡인다
    const vis = sc.visionR;
    lamp.position.set(camTarget.x, 2.6, camTarget.z);
    lamp.distance = vis ? W2(vis) * 1.25 : 40;
    lamp.intensity = vis ? (vis < 150 ? 16 : 40) : 45;
    scene.fog.near = vis ? W2(vis) * 0.7 : 30;
    scene.fog.far = vis ? W2(vis) * 1.25 + 8 : 60;
    alarm.position.set(camTarget.x, 6, camTarget.z);
    alarm.intensity = sc.lightsTarget ? (Math.sin(t * 6) > 0 ? 3 : 0.5) : 0;

    // 임무 표시
    const hl = new Set(sc.highlight || []);
    for (const [id, m] of Object.entries(stationMesh)) {
      m.ring.material.opacity = hl.has(id) ? 0.55 + Math.sin(t * 4) * 0.35 : 0;
      m.scr.material.emissive.setHex(hl.has(id) ? 0x3a8a3a : 0x0a4a3a);
    }
    panelRing.material.opacity = sc.lightsTarget ? 0.6 + Math.sin(t * 6) * 0.4 : 0;

    // 캐릭터
    const seen = new Set();
    for (const p of sc.players) {
      const e = crewFor(p);
      seen.add(p.id);
      const hidden = vis && p.id !== me?.id && p.alive && me?.alive && Math.hypot(p.x - me.x, p.y - me.y) > vis + 10;
      e.crew.group.visible = e.label.visible = !hidden;
      if (hidden) continue;
      const bob = p.moving ? Math.abs(Math.sin(t * 12)) * 0.08 : Math.sin(t * 2) * 0.02;
      e.crew.group.position.set(W2(p.x), 0, W2(p.y));
      e.crew.body.position.y = bob;
      e.crew.group.rotation.y = p.dir < 0 ? Math.PI : 0;
      e.crew.tail.rotation.x = Math.sin(t * 9) * 0.4;
      e.crew.legs[0].position.y = 0.11 + (p.moving ? Math.max(0, Math.sin(t * 12)) * 0.08 : 0);
      e.crew.legs[1].position.y = 0.11 + (p.moving ? Math.max(0, -Math.sin(t * 12)) * 0.08 : 0);
      const ghost = !p.alive;
      e.crew.group.traverse((o) => { if (o.isMesh && o.material) { o.material.transparent = ghost || o.material.opacity < 1; if (ghost) o.material.opacity = 0.4; } });
      e.crew.legs.forEach((l) => { l.visible = !ghost; });
      e.crew.shadow.visible = !ghost;
      if (ghost) e.crew.group.position.y = 0.3 + Math.sin(t * 2) * 0.08;
      e.label.position.set(W2(p.x), 1.35 + (ghost ? 0.3 : 0), W2(p.y));
    }
    for (const [id, e] of crews) if (!seen.has(id)) { scene.remove(e.crew.group); scene.remove(e.label); crews.delete(id); }
    // 시체
    const bseen = new Set();
    for (const b of sc.bodies || []) { const g = bodyFor(b); g.position.set(W2(b.x), 0, W2(b.y)); bseen.add(b.id); }
    for (const [id, g] of bodies) if (!bseen.has(id)) { scene.remove(g); bodies.delete(id); }

    renderer.render(scene, camera);
  }

  return { draw, resize, setQuality };
}
