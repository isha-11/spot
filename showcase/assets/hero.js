// Spot in glazed ceramic, holding two slips. Draws only while something is moving.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { NAMES, calm, usd } from './site.js';

const MOODS = {
  //           brow height, brow slant, ear swing, eye height, mouth bend, head tilt
  flat:       { brow: 0.34, slant: 0, ear: 0.16, eye: 1, mouth: 0, tilt: 0 },
  pleased:    { brow: 0.56, slant: -0.24, ear: 0.62, eye: 1.2, mouth: 0.32, tilt: 0.13 },
  unimpressed:{ brow: 0.27, slant: 0.46, ear: -0.1, eye: 0.42, mouth: -0.32, tilt: -0.09 },
};
const phone = matchMedia('(max-width: 760px)'); // the same breakpoint as home.css
const ease = (t) => 1 - (1 - t) ** 3;

export async function makeSpot(canvas, queries, { onPull, onHover = () => {} }) {
  await Promise.all(['400 25px "Martian Mono"', '600 48px "Martian Mono"'].map((f) => document.fonts.load(f)));
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 60);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.5;
  const lamp = new THREE.DirectionalLight('#ffe6c4', 3.4);
  lamp.position.set(-4, 7, 7);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  Object.assign(lamp.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 24 });
  Object.assign(lamp.shadow, { radius: 6, bias: -0.0004, normalBias: 0.02 });
  const rim = new THREE.DirectionalLight('#8fffd4', 1.6);
  rim.position.set(6, 3, -5);
  scene.add(lamp, rim);

  // --- the dog ---
  const glaze = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08, ...o });
  const ink = glaze('#14211d', { roughness: 0.15 });
  const ball = new THREE.SphereGeometry(1, 48, 32);
  const dog = new THREE.Group();
  scene.add(dog);
  const put = (parent, geo, mat, [x, y, z], scale, rot) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (scale) m.scale.set(...scale);
    if (rot) m.rotation.set(...rot);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  put(dog, new RoundedBoxGeometry(2.5, 2.4, 2, 10, 0.98), glaze('#e3cba0'), [0, 0, 0]);
  const ears = [-1, 1].map((side) => {
    const hinge = new THREE.Group();
    hinge.position.set(side * 1.16, 0.62, -0.05);
    put(hinge, ball, glaze('#0f5a41'), [side * 0.16, -0.78, 0], [0.36, 0.92, 0.55]);
    dog.add(hinge);
    return hinge;
  });
  put(dog, ball, glaze('#d2511f'), [0.6, 0.32, 0.74], [0.44, 0.5, 0.29], [0, 0.18, 0]);
  const eyes = [-0.6, 0.6].map((x) => put(dog, ball, ink, [x, 0.12, x > 0 ? 1 : 0.93], [0.14, 0.14, 0.09]));
  const brows = [-0.6, 0.6].map((x) => put(dog, new RoundedBoxGeometry(0.56, 0.11, 0.16, 4, 0.05), ink, [x, 0.34, x > 0 ? 1.04 : 0.96]));
  put(dog, ball, glaze('#ead6b0'), [0, -0.42, 0.82], [0.72, 0.42, 0.42]);
  put(dog, ball, ink, [0, -0.24, 1.2], [0.25, 0.17, 0.13]);
  const lips = [-1, 1].map((side) => {
    const hinge = new THREE.Group();
    hinge.position.set(0, -0.6, 1.2);
    put(hinge, new RoundedBoxGeometry(0.6, 0.085, 0.16, 4, 0.04), ink, [side * 0.27, 0, -0.03]);
    dog.add(hinge);
    return hinge;
  });

  // --- the slips ---
  function drawSlip(ctx, q, open) {
    const g = ctx, size = (w, px) => { g.font = `${w} ${px}px "Martian Mono"`; };
    g.fillStyle = '#fbf7ec'; g.fillRect(0, 0, 614, 900);
    g.fillStyle = '#38433e'; size(500, 32); g.fillText('Someone searched', 48, 112);
    size(600, 47);
    let y = 205, line = [];
    const flush = () => {
      let x = 48;
      for (const w of line) {
        const width = g.measureText(w + ' ').width;
        if (w === 'free') { g.fillStyle = '#ffab80'; g.fillRect(x - 9, y - 47, width - 13, 63); }
        g.fillStyle = '#1c2623'; g.fillText(w, x, y); x += width;
      }
      y += 72; line = [];
    };
    for (const w of q.text.split(' ')) { if (g.measureText([...line, w].join(' ')).width > 520) flush(); line.push(w); }
    flush();
    g.strokeStyle = '#1c262366'; g.lineWidth = 2; g.setLineDash([8, 10]); g.beginPath(); g.moveTo(48, 690); g.lineTo(566, 690); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#38433e'; size(500, 32); g.fillText('You paid', 48, 756); g.fillText('Leads', 410, 756);
    g.fillStyle = '#1c2623'; size(600, 45); g.fillText(usd(q.costCents), 48, 818); g.fillText(open ? String(q.qualifiedLeads) : '?', 410, 818);
    if (open) {
      const good = q.verdict === 'keep';
      g.save(); g.translate(330, 575); g.rotate(-0.12); g.globalAlpha = 0.9;
      g.strokeStyle = g.fillStyle = good ? '#0f5a41' : '#c03f12'; g.lineWidth = 9;
      const text = NAMES[q.verdict].toUpperCase(); size(600, 84);
      const w = g.measureText(text).width; g.strokeRect(-w / 2 - 28, -66, w + 56, 120); g.fillText(text, -w / 2, 26); g.restore();
    }
  }
  const slips = queries.map((q, i) => {
    const page = document.createElement('canvas');
    page.width = 614; page.height = 900;
    const ctx = page.getContext('2d');
    drawSlip(ctx, q, false);
    const map = new THREE.CanvasTexture(page);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const w = 1.5, h = 2.2, geo = new THREE.PlaneGeometry(w, h, 12, 32), p = geo.attributes.position;
    for (let n = 0; n < p.count; n++) {
      const v = Math.max(0, (h / 2 - p.getY(n)) / h), x = p.getX(n) / w;
      p.setZ(n, 0.5 * v ** 2.4 - 0.1 * Math.cos(x * 3) * v + 0.02 * Math.sin(v * 17));
    }
    geo.translate(0, -h / 2, 0);
    geo.computeVertexNormals();
    const pivot = new THREE.Group();
    pivot.position.set(i ? 0.72 : -0.72, -0.6, 1.24 + i * 0.03);
    pivot.rotation.z = i ? 0.1 : -0.1;
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map, color: '#e9e2d3', roughness: 0.9, envMapIntensity: 0.5, side: THREE.DoubleSide }));
    mesh.castShadow = mesh.receiveShadow = true;
    pivot.add(mesh);
    dog.add(pivot);
    return { i, pivot, mesh, home: pivot.position.clone(), tiltZ: pivot.rotation.z, lift: 0, show(open) { drawSlip(ctx, q, open); map.needsUpdate = true; } };
  });

  // --- motion ---
  const now = { ...MOODS.flat, yaw: 0, pitch: 0 };
  const goal = { ...now };
  let turn = 0, look = { x: 0, y: 0 }, out = null, busy = false, hover = -1, gesture = null;
  const tweens = new Set();
  const tween = (ms, step) => new Promise((done) => {
    if (calm.matches) { step(1); wake(); done(); return; }
    tweens.add({ start: performance.now(), ms, step, done });
    wake();
  });
  let running = false, visible = true, last = 0, slow = 0, frames = 0, dropped = false;
  const stats = { frames: [], idle: true };
  const fullRatio = () => Math.min(devicePixelRatio, 2);

  function pose() {
    dog.rotation.set(now.pitch, now.yaw, now.tilt);
    ears.forEach((e, i) => { e.rotation.z = (i ? 1 : -1) * now.ear; });
    eyes.forEach((e) => { e.scale.y = 0.14 * now.eye; });
    brows.forEach((b, i) => { b.position.y = now.brow; b.rotation.z = (i ? 1 : -1) * now.slant; });
    lips.forEach((l, i) => { l.rotation.z = (i ? 1 : -1) * now.mouth; });
    slips.forEach((s) => { if (s !== out) { s.pivot.rotation.x = -s.lift * 0.16; s.pivot.position.y = s.home.y - s.lift * 0.09; } });
  }
  function frame(t) {
    if (!visible || document.hidden) { running = false; stats.idle = true; return; }
    const dt = Math.min(50, t - last || 16);
    if (last) { stats.frames.push(t - last); if (stats.frames.length > 600) stats.frames.shift(); }
    last = t;
    for (const w of [...tweens]) {
      const k = Math.min(1, Math.max(0, (t - w.start) / w.ms));
      w.step(ease(k));
      if (k === 1) { tweens.delete(w); w.done(); }
    }
    let moving = tweens.size > 0;
    const pull = calm.matches ? 1 : 1 - Math.exp(-dt / 110);
    goal.yaw = turn + look.x * 0.2;
    goal.pitch = look.y * 0.07;
    let addYaw = 0, addPitch = 0;
    if (gesture) {
      const k = (t - gesture.start) / gesture.ms;
      if (k >= 1 || calm.matches) gesture = null;
      else {
        const swing = Math.sin(k * Math.PI * 2 * gesture.times) * (1 - k);
        if (gesture.kind === 'shake') addYaw = swing * 0.34; else addPitch = swing * 0.17;
        moving = true;
      }
    }
    for (const k in goal) { const d = goal[k] - now[k]; if (Math.abs(d) > 0.0006) { now[k] += d * pull; moving = true; } else now[k] = goal[k]; }
    for (const s of slips) { const d = (hover === s.i || s.tug ? 1 : 0) - s.lift; if (Math.abs(d) > 0.002) { s.lift += d * pull; moving = true; } }
    pose();
    dog.rotation.y += addYaw; dog.rotation.x += addPitch;
    // If this machine cannot keep up, draw fewer pixels while moving and all of them once still.
    frames += 1;
    if (frames > 8 && !dropped) { slow = slow * 0.85 + dt * 0.15; if (slow > 24) { dropped = true; renderer.setPixelRatio(1); size(); } }
    renderer.render(scene, camera);
    if (moving) requestAnimationFrame(frame);
    else {
      if (dropped) { dropped = false; slow = 0; frames = 0; renderer.setPixelRatio(fullRatio()); size(); renderer.render(scene, camera); }
      running = false; last = 0; stats.idle = true;
    }
  }
  function wake() { if (running || !visible) return; running = true; stats.idle = false; last = 0; frames = 0; requestAnimationFrame(frame); }

  let half = 4;
  /** Beside the text on wide windows, further right as they get squarer. Centred on phones. */
  const homeX = () => (phone.matches ? 0 : 1.05 + Math.max(0, 4.88 - half) * 0.6);
  function size() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const narrow = phone.matches, tan = Math.tan(THREE.MathUtils.degToRad(13));
    const dist = Math.max(narrow ? 10.9 : 13.2, (narrow ? 2.65 : 4.5) / (tan * camera.aspect));
    const y = narrow ? -0.78 : -1.12;
    camera.position.set(0, y, dist);
    camera.lookAt(0, y, 0);
    camera.updateProjectionMatrix();
    half = Math.tan(THREE.MathUtils.degToRad(13)) * dist * camera.aspect;
    dog.position.set(narrow && out ? -0.36 : homeX(), 0, 0);
    if (out) out.pivot.position.copy(shownAt());
  }
  /** Where a pulled slip rests: beside the dog and always wholly inside the canvas. */
  function shownAt() { return new THREE.Vector3(Math.min(dog.position.x + 2.55, half * 0.86 - 0.6), 0.62 + (phone.matches ? 0.55 : Math.max(0, 4.88 - half) * 1.2), 1.1); }

  async function pull(i) {
    if (busy) return false;
    if (out?.i === i) return true;
    busy = true; hover = -1; onHover(-1);
    if (out) await putBack(true);
    const s = slips[i], bad = queries[i].verdict !== 'keep';
    slips.forEach((x) => { x.tug = false; });
    const start = s.pivot.position.clone();
    await tween(240, (k) => { s.pivot.position.set(start.x, start.y - 0.2 * k, start.z + 0.16 * k); });
    out = s;
    scene.attach(s.pivot);
    s.show(true);
    onPull(i);
    Object.assign(goal, bad ? MOODS.pleased : MOODS.unimpressed);
    const p = s.pivot.position.clone(), r = s.pivot.rotation.clone(), narrow = phone.matches;
    await tween(620, (k) => {
      if (narrow) dog.position.x = -0.36 * k;
      s.pivot.position.lerpVectors(p, shownAt(), k);
      s.pivot.position.y += Math.sin(k * Math.PI) * 0.3;
      s.pivot.scale.setScalar(1 - 0.3 * k);
      s.pivot.rotation.set(r.x * (1 - k), r.y * (1 - k), r.z * (1 - k) + 0.05 * k);
    });
    gesture = { kind: bad ? 'nod' : 'shake', times: bad ? 2 : 2.5, ms: bad ? 900 : 1300, start: performance.now() };
    wake();
    busy = false;
    return true;
  }
  async function putBack(inner = false) {
    if (!out || (busy && !inner)) return false;
    busy = true;
    const s = out;
    Object.assign(goal, MOODS.flat);
    dog.attach(s.pivot);
    const p = s.pivot.position.clone(), r = s.pivot.rotation.clone(), k0 = s.pivot.scale.x, x0 = dog.position.x, x1 = homeX();
    await tween(420, (k) => {
      dog.position.x = x0 + (x1 - x0) * k;
      s.pivot.position.lerpVectors(p, s.home, k);
      s.pivot.scale.setScalar(k0 + (1 - k0) * k);
      s.pivot.rotation.set(r.x * (1 - k), r.y * (1 - k), r.z + (s.tiltZ - r.z) * k);
    });
    s.show(false);
    out = null;
    wake();
    if (!inner) busy = false;
    return true;
  }

  // --- pointer ---
  const ray = new THREE.Raycaster();
  let drag = null;
  const hit = (e) => {
    const b = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), camera);
    const h = ray.intersectObjects(slips.map((s) => s.mesh))[0];
    return h ? slips.findIndex((s) => s.mesh === h.object) : -1;
  };
  canvas.addEventListener('pointermove', (e) => {
    const b = canvas.getBoundingClientRect();
    if (drag) turn = Math.max(-1.1, Math.min(1.1, drag.turn + (e.clientX - drag.x) / 260));
    else if (e.pointerType === 'mouse') look = { x: ((e.clientX - b.left) / b.width) * 2 - 1, y: ((e.clientY - b.top) / b.height) * 2 - 1 };
    const h = hit(e);
    if (h !== hover) { hover = h; onHover(h); canvas.style.cursor = h >= 0 ? 'pointer' : 'grab'; }
    wake();
  });
  canvas.addEventListener('pointerleave', () => { hover = -1; onHover(-1); look = { x: 0, y: 0 }; wake(); });
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, turn, slip: hit(e) }; });
  addEventListener('pointerup', (e) => {
    if (!drag) return;
    const { slip, x, y } = drag;
    drag = null;
    if (slip >= 0 && Math.hypot(e.clientX - x, e.clientY - y) < 8) (out?.i === slip ? putBack().then((ok) => ok && onPull(-1)) : pull(slip));
  });
  addEventListener('pointercancel', () => { drag = null; });

  new ResizeObserver(() => { renderer.setPixelRatio(fullRatio()); size(); if (!running) { pose(); renderer.render(scene, camera); } }).observe(canvas);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) wake(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  renderer.setPixelRatio(fullRatio());
  size(); pose();
  renderer.render(scene, camera);

  // Until someone acts, Spot nudges one slip forward now and then.
  let nudges = 0;
  const nudge = () => {
    if (out || busy || nudges >= 4 || calm.matches) return;
    if (visible && !document.hidden && hover < 0) {
      const s = slips[nudges % 2];
      nudges += 1; s.tug = true; goal.brow = 0.46; goal.eye = 1.1; wake();
      setTimeout(() => { s.tug = false; if (!out && !busy) Object.assign(goal, MOODS.flat); wake(); }, 700);
    }
    setTimeout(nudge, 5200);
  };
  setTimeout(nudge, 1300);

  return { pull, putBack: () => putBack(), stats, get out() { return out?.i ?? -1; }, snapshot: () => { renderer.render(scene, camera); return canvas.toDataURL('image/webp', 0.86); }, dispose: () => renderer.dispose() };
}
