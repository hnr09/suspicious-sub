// 잠수함 맵: 방과 복도를 타일 사각형으로 정의하고, 바닥/벽 격자를 만든다.
export const TILE = 32;
export const COLS = 72;
export const ROWS = 46;

// [x, y, w, h] 타일 단위
export const ROOMS = [
  { id: 'galley', name: '식당', rect: [28, 4, 16, 11], color: '#2e4a5c' },
  { id: 'bridge', name: '조타실', rect: [58, 16, 12, 12], color: '#2c3e5a' },
  { id: 'engine', name: '기관실', rect: [2, 16, 12, 13], color: '#4a3a2e' },
  { id: 'electric', name: '전기실', rect: [16, 31, 11, 9], color: '#4a4528' },
  { id: 'lab', name: '연구실', rect: [46, 31, 12, 10], color: '#2e4a40' },
  { id: 'oxygen', name: '산소실', rect: [46, 4, 10, 8], color: '#284a4a' },
  { id: 'medbay', name: '의무실', rect: [16, 4, 10, 8], color: '#4a2e3a' },
  { id: 'storage', name: '창고', rect: [30, 31, 12, 12], color: '#3a3a3a' },
];

const CORRIDORS = [
  [26, 7, 2, 3],    // 의무실-식당
  [44, 7, 2, 3],    // 식당-산소실
  [34, 15, 4, 16],  // 식당-창고 (세로 중앙)
  [8, 13, 3, 3],    // 기관실 위
  [8, 11, 20, 3],   // 기관실-식당 위쪽 통로
  [14, 22, 20, 3],  // 기관실-중앙
  [38, 22, 20, 3],  // 중앙-조타실
  [20, 25, 3, 6],   // 중앙-전기실
  [27, 35, 3, 3],   // 전기실-창고
  [42, 35, 4, 3],   // 창고-연구실
  [56, 12, 3, 4],   // 산소실-조타실 위
  [52, 25, 3, 6],   // 조타실 통로-연구실
];

// 임무 장소 (픽셀 좌표는 tileCenter로 계산)
export const STATIONS = [
  { id: 'wires_engine', task: 'wires', name: '배선 수리', room: 'engine', tile: [4, 18] },
  { id: 'valve_engine', task: 'valve', name: '밸브 조절', room: 'engine', tile: [10, 26] },
  { id: 'wires_electric', task: 'wires', name: '배선 수리', room: 'electric', tile: [24, 33] },
  { id: 'sonar_bridge', task: 'dial', name: '소나 맞추기', room: 'bridge', tile: [66, 19] },
  { id: 'code_bridge', task: 'code', name: '항로 입력', room: 'bridge', tile: [61, 25] },
  { id: 'sample_lab', task: 'code', name: '표본 분류', room: 'lab', tile: [49, 33] },
  { id: 'dial_lab', task: 'dial', name: '현미경 초점', room: 'lab', tile: [55, 38] },
  { id: 'valve_oxygen', task: 'valve', name: '산소 밸브', room: 'oxygen', tile: [50, 6] },
  { id: 'scan_medbay', task: 'code', name: '건강 검진', room: 'medbay', tile: [19, 6] },
  { id: 'crates_storage', task: 'wires', name: '화물 정리', room: 'storage', tile: [33, 40] },
  { id: 'trash_galley', task: 'valve', name: '쓰레기 배출', room: 'galley', tile: [41, 12] },
  { id: 'dial_storage', task: 'dial', name: '압력계 확인', room: 'storage', tile: [39, 33] },
];
export const BUTTON = { tile: [36, 9] };          // 긴급 회의 버튼 (식당 중앙 테이블)
export const LIGHTS_PANEL = { tile: [18, 33] };    // 전기실 차단기 (정전 복구)
export const SPAWN = { tile: [36, 12] };

export const tileCenter = ([tx, ty]) => ({ x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE });

// 0 = 벽/바깥, 1 = 바닥
export function buildGrid() {
  const g = new Uint8Array(COLS * ROWS);
  const fill = ([x, y, w, h]) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (i >= 0 && j >= 0 && i < COLS && j < ROWS) g[j * COLS + i] = 1;
  };
  ROOMS.forEach((r) => fill(r.rect));
  CORRIDORS.forEach(fill);
  return g;
}
export const GRID = buildGrid();
export const isFloor = (tx, ty) => tx >= 0 && ty >= 0 && tx < COLS && ty < ROWS && GRID[ty * COLS + tx] === 1;

export function roomAt(x, y) {
  const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
  const r = ROOMS.find(({ rect: [rx, ry, rw, rh] }) => tx >= rx && ty >= ry && tx < rx + rw && ty < ry + rh);
  return r ? r.name : '복도';
}

export const PLAYER_R = 13;
// 원(플레이어)이 벽과 겹치지 않게 축별로 이동을 해결한다
export function moveWithCollision(x, y, dx, dy) {
  const free = (px, py) => {
    const pts = [[px - PLAYER_R, py - PLAYER_R * 0.4], [px + PLAYER_R, py - PLAYER_R * 0.4], [px - PLAYER_R, py + PLAYER_R], [px + PLAYER_R, py + PLAYER_R]];
    return pts.every(([qx, qy]) => isFloor(Math.floor(qx / TILE), Math.floor(qy / TILE)));
  };
  let nx = x + dx, ny = y;
  if (!free(nx, ny)) nx = x;
  ny = y + dy;
  if (!free(nx, ny)) ny = y;
  return { x: nx, y: ny };
}
