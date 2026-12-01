// 입력: 키보드(WASD/방향키) + 터치 가상 조이스틱. 결과는 -1..1 방향 벡터.
export function createInput(stickEl) {
  const keys = new Set();
  const stick = { active: false, id: null, ox: 0, oy: 0, dx: 0, dy: 0 };
  const knob = stickEl.querySelector('i');
  const typing = () => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  window.addEventListener('keydown', (e) => { if (!typing()) keys.add(e.key.toLowerCase()); });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => keys.clear());

  // 조이스틱: 화면 왼쪽 아래 영역 어디를 눌러도 그 자리에 생긴다
  const zone = stickEl.parentElement;
  zone.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || stick.active) return;
    stick.active = true; stick.id = e.pointerId; stick.ox = e.clientX; stick.oy = e.clientY; stick.dx = stick.dy = 0;
    stickEl.style.left = `${e.clientX}px`; stickEl.style.top = `${e.clientY}px`;
    stickEl.classList.add('on');
    zone.setPointerCapture(e.pointerId);
  });
  zone.addEventListener('pointermove', (e) => {
    if (!stick.active || e.pointerId !== stick.id) return;
    const R = 50;
    let dx = e.clientX - stick.ox, dy = e.clientY - stick.oy;
    const d = Math.hypot(dx, dy);
    if (d > R) { dx = (dx / d) * R; dy = (dy / d) * R; }
    stick.dx = dx / R; stick.dy = dy / R;
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
  });
  const end = (e) => {
    if (e.pointerId !== stick.id) return;
    stick.active = false; stick.dx = stick.dy = 0;
    knob.style.transform = '';
    stickEl.classList.remove('on');
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);

  return {
    dir() {
      let x = 0, y = 0;
      if (keys.has('a') || keys.has('arrowleft')) x -= 1;
      if (keys.has('d') || keys.has('arrowright')) x += 1;
      if (keys.has('w') || keys.has('arrowup')) y -= 1;
      if (keys.has('s') || keys.has('arrowdown')) y += 1;
      if (stick.active) { x += stick.dx; y += stick.dy; }
      const m = Math.hypot(x, y);
      return m > 1 ? { x: x / m, y: y / m } : m < 0.15 ? { x: 0, y: 0 } : { x, y };
    },
    clear() { keys.clear(); },
  };
}
