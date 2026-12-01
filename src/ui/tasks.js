// 임무 미니게임 4종. 터치와 마우스 모두 '탭'만으로 할 수 있게 만든다.
// openTask(kind, title, onDone) → 화면에 띄우고, 성공하면 onDone()
const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

export function openTask(root, kind, title, onDone, onClose) {
  const wrap = document.createElement('div');
  wrap.className = 'task-wrap';
  wrap.innerHTML = `<div class="task"><div class="task-head"><b>${title}</b><button class="x" aria-label="닫기">✕</button></div><div class="task-body"></div><p class="task-hint"></p></div>`;
  root.appendChild(wrap);
  const body = wrap.querySelector('.task-body');
  const hint = wrap.querySelector('.task-hint');
  let closed = false;
  const close = () => { if (closed) return; closed = true; wrap.remove(); onClose?.(); };
  const win = () => { hint.textContent = '완료!'; wrap.classList.add('done'); setTimeout(() => { if (!closed) { onDone(); close(); } }, 450); };
  wrap.querySelector('.x').onclick = close;
  wrap.addEventListener('pointerdown', (e) => { if (e.target === wrap) close(); });
  ({ wires, valve, dial, code }[kind] || code)(body, hint, win);
  return close;
}

// 배선: 왼쪽 색을 누르고 같은 색 오른쪽을 누른다
function wires(body, hint, win) {
  const cols = ['#e8443a', '#3a7be8', '#f2c14e', '#3ec45a'];
  const right = shuffle(cols.map((_, i) => i));
  let pick = null, done = 0;
  body.innerHTML = `<div class="wires"><div class="col l">${cols.map((c, i) => `<button data-i="${i}" style="--c:${c}"></button>`).join('')}</div>
    <svg class="lines"></svg><div class="col r">${right.map((i) => `<button data-i="${i}" style="--c:${cols[i]}"></button>`).join('')}</div></div>`;
  hint.textContent = '왼쪽 전선을 누르고, 같은 색 오른쪽 단자를 누르자';
  const svg = body.querySelector('svg');
  body.querySelectorAll('.l button').forEach((b) => { b.onclick = () => { if (b.disabled) return; body.querySelectorAll('.l button').forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); pick = b; }; });
  body.querySelectorAll('.r button').forEach((b) => {
    b.onclick = () => {
      if (!pick || b.disabled) return;
      if (pick.dataset.i !== b.dataset.i) { b.classList.add('bad'); setTimeout(() => b.classList.remove('bad'), 300); return; }
      const box = body.querySelector('.wires').getBoundingClientRect();
      const a = pick.getBoundingClientRect(), c = b.getBoundingClientRect();
      svg.insertAdjacentHTML('beforeend', `<line x1="${a.right - box.left}" y1="${a.top + a.height / 2 - box.top}" x2="${c.left - box.left}" y2="${c.top + c.height / 2 - box.top}" stroke="${cols[pick.dataset.i]}" stroke-width="8" stroke-linecap="round"/>`);
      pick.disabled = b.disabled = true;
      pick.classList.remove('sel');
      pick = null;
      if (++done === cols.length) win();
    };
  });
}

// 밸브: 버튼을 누르고 있으면 게이지가 찬다 (떼면 줄어든다)
function valve(body, hint, win) {
  body.innerHTML = '<div class="valve"><div class="gauge"><i></i></div><button class="wheel">⟳</button></div>';
  hint.textContent = '핸들을 꾹 누르고 있자';
  const bar = body.querySelector('.gauge i');
  const wheel = body.querySelector('.wheel');
  let v = 0, holding = false, angle = 0, last = performance.now(), finished = false;
  const set = (h) => (e) => { e.preventDefault(); holding = h; };
  wheel.addEventListener('pointerdown', set(true));
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => wheel.addEventListener(ev, set(false)));
  const loop = (now) => {
    if (!body.isConnected || finished) return;
    const dt = (now - last) / 1000; last = now;
    v = Math.max(0, Math.min(1, v + (holding ? 0.55 : -0.3) * dt));
    if (holding) angle += dt * 400;
    bar.style.width = `${v * 100}%`;
    wheel.style.transform = `rotate(${angle}deg)`;
    if (v >= 1) { finished = true; win(); return; }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// 다이얼: 바늘을 초록 구간에 맞추고 확인
function dial(body, hint, win) {
  const target = 15 + Math.floor(Math.random() * 70);
  body.innerHTML = `<div class="dial"><div class="scale"><span class="zone" style="left:${target - 6}%;width:12%"></span><span class="needle"></span></div>
    <input type="range" min="0" max="100" value="${target > 50 ? 5 : 95}"><button class="ok">확인</button></div>`;
  hint.textContent = '바늘을 초록 구간에 맞추고 확인을 누르자';
  const input = body.querySelector('input'), needle = body.querySelector('.needle');
  const sync = () => { needle.style.left = `${input.value}%`; };
  input.oninput = sync; sync();
  body.querySelector('.ok').onclick = () => {
    if (Math.abs(input.value - target) <= 6) win();
    else { hint.textContent = '조금 더! 초록 구간 안으로'; body.querySelector('.scale').classList.add('bad'); setTimeout(() => body.querySelector('.scale')?.classList.remove('bad'), 300); }
  };
}

// 코드: 1부터 순서대로 누르기
function code(body, hint, win) {
  const nums = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  let next = 1;
  body.innerHTML = `<div class="code">${nums.map((n) => `<button data-n="${n}">${n}</button>`).join('')}</div>`;
  hint.textContent = '1부터 9까지 순서대로 누르자';
  body.querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      if (Number(b.dataset.n) === next) { b.classList.add('ok'); b.disabled = true; if (++next > 9) win(); }
      else { next = 1; body.querySelectorAll('button').forEach((x) => { x.classList.remove('ok'); x.disabled = false; }); hint.textContent = '틀렸다! 처음부터'; }
    };
  });
}
