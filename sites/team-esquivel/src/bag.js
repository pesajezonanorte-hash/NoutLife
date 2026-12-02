// The hero's heavy bag: a real-time 3D saco that hangs from the ceiling, sways, and swings when you hit it.
// Built from code (lathe profile + canvas-printed leather), so there is no model to download.
// Loaded lazily by main.js only with WebGL, motion allowed and no data saver.
import {
  WebGLRenderer, Scene, PerspectiveCamera, LatheGeometry, Vector2, Vector3, MeshPhysicalMaterial, MeshStandardMaterial,
  Mesh, Group, TorusGeometry, InstancedMesh, Object3D, DirectionalLight, PMREMGenerator, CanvasTexture,
  SRGBColorSpace, ACESFilmicToneMapping, Raycaster, CylinderGeometry, HemisphereLight,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const BAG_H = 2.64, BAG_R = 0.52, PIVOT_Y = 5.2, SWIVEL_Y = 2.55;

function leatherCanvas(name) {
  const W = 2048, H = 1024;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  // red leather with a soft vertical light falloff
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#a3121a'); grad.addColorStop(0.5, '#b8161f'); grad.addColorStop(1, '#9a1018');
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  // grain
  const img = g.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 14;
    img.data[i] += n; img.data[i + 1] += n * 0.4; img.data[i + 2] += n * 0.4;
  }
  g.putImageData(img, 0, 0);
  // black bands top and bottom (canvas y grows downward: top of the bag = small y)
  g.fillStyle = '#16171a';
  g.fillRect(0, 0, W, H * 0.13);
  g.fillRect(0, H * 0.885, W, H * 0.115);
  // white band with the gym's name, twice around
  g.fillStyle = '#eeede7';
  g.fillRect(0, H * 0.43, W, H * 0.15);
  g.fillStyle = '#0e2350';
  g.font = `900 ${H * 0.118}px "Sofia Sans Extra Condensed", Impact, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const u of [0.25, 0.75]) g.fillText(name, W * u, H * 0.507);
  // panel seams and stitching
  g.strokeStyle = 'rgba(0,0,0,.35)';
  g.lineWidth = 4;
  for (let i = 0; i < 8; i++) {
    const x = (i / 8) * W;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
  }
  g.setLineDash([10, 9]);
  g.strokeStyle = 'rgba(255,255,255,.35)';
  g.lineWidth = 2.5;
  for (const y of [H * 0.13 + 7, H * 0.885 - 7, H * 0.43 - 7, H * 0.58 + 7]) {
    g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
  }
  return c;
}

function bumpCanvas() {
  const W = 1024, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 128 + (Math.random() - 0.5) * 60;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.filter = 'blur(0.6px)';
  g.drawImage(c, 0, 0);
  g.filter = 'none';
  g.strokeStyle = 'rgb(60,60,60)';
  g.lineWidth = 5;
  for (let i = 0; i < 8; i++) {
    const x = (i / 8) * W;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
  }
  return c;
}

function bagGeometry() {
  const prof = [
    [0.0, -1.32], [0.18, -1.315], [0.32, -1.296], [0.42, -1.258], [0.48, -1.2], [0.507, -1.11], [0.515, -0.96],
    [0.52, -0.6], [0.524, -0.2], [0.524, 0.2], [0.52, 0.6], [0.515, 0.96], [0.507, 1.11], [0.48, 1.2], [0.42, 1.258],
    [0.32, 1.296], [0.18, 1.315], [0.0, 1.32],
  ].map(([r, y]) => new Vector2(r * (BAG_R / 0.52), y * (BAG_H / 2.64)));
  const geo = new LatheGeometry(prof, 112);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const th = Math.atan2(z, x);
    const crease = Math.pow(Math.abs(Math.cos(th * 4)), 80) * 0.012; // eight stitched panels
    const k = 1 - crease * Math.min(1, Math.abs(y) < 1.1 ? 1 : 0.4);
    pos.setXYZ(i, x * k, y, z * k);
    uv.setY(i, (y + BAG_H / 2) / BAG_H); // v by height, so the printed bands stay level
  }
  geo.computeVertexNormals();
  return geo;
}

function chainLinks(pairs, linkLen = 0.15) {
  const placements = [];
  for (const [a, b] of pairs) {
    const dir = new Vector3().subVectors(b, a);
    const len = dir.length();
    dir.normalize();
    const n = Math.max(2, Math.round(len / linkLen));
    for (let i = 0; i < n; i++) placements.push({ p: new Vector3().copy(a).addScaledVector(dir, (i + 0.5) * (len / n)), dir: dir.clone(), alt: i % 2 });
  }
  return placements;
}

export async function mountBag(canvas, { name = 'TEAM ESQUIVEL', onHit } = {}) {
  try { await document.fonts.load('900 120px "Sofia Sans Extra Condensed"'); } catch { /* fallback font prints */ }

  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const dpr = () => Math.min(window.devicePixelRatio || 1, coarse ? 1.25 : 1.5);
  renderer.setPixelRatio(dpr());

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const camera = new PerspectiveCamera(26, 1, 0.1, 60);

  const key = new DirectionalLight('#fff1e2', 2.4);
  key.position.set(-3, 5, 4);
  const rim = new DirectionalLight('#9fb8ff', 2.6);
  rim.position.set(4, 2.5, -3);
  const lamp = new DirectionalLight('#ffffff', 1.2);
  lamp.position.set(0, 8, 1.5);
  scene.add(key, rim, lamp, new HemisphereLight('#3a5bb0', '#0a1430', 0.5));

  const map = new CanvasTexture(leatherCanvas(name));
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const bump = new CanvasTexture(bumpCanvas());
  const leather = new MeshPhysicalMaterial({
    map, bumpMap: bump, bumpScale: 1.4, roughness: 0.46, clearcoat: 0.45, clearcoatRoughness: 0.32,
    sheen: 0.35, sheenRoughness: 0.55, sheenColor: '#ff9a8a', envMapIntensity: 0.75,
  });
  const steel = new MeshStandardMaterial({ color: '#a9afb8', metalness: 1, roughness: 0.3, envMapIntensity: 1.1 });

  const pivot = new Group();
  pivot.position.set(0, PIVOT_Y, 0);
  scene.add(pivot);
  const rig = new Group();
  rig.position.set(0, -PIVOT_Y, 0);
  pivot.add(rig);

  const bag = new Mesh(bagGeometry(), leather);
  bag.rotation.y = -Math.PI / 2; // printed name faces the camera
  rig.add(bag);

  // chains: four from the top rim to the swivel, one from the swivel up to the ceiling
  const top = BAG_H / 2 + 0.02, rimR = BAG_R * 0.62;
  const swivel = new Vector3(0, SWIVEL_Y, 0);
  const pairs = [0, 1, 2, 3].map((i) => {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    return [new Vector3(Math.cos(a) * rimR, top, Math.sin(a) * rimR), swivel];
  });
  pairs.push([new Vector3(0, SWIVEL_Y + 0.12, 0), new Vector3(0, PIVOT_Y + 0.5, 0)]);
  const links = chainLinks(pairs);
  const linkGeo = new TorusGeometry(0.062, 0.019, 8, 18);
  linkGeo.scale(1, 1.55, 1);
  const chain = new InstancedMesh(linkGeo, steel, links.length);
  const o = new Object3D(), up = new Vector3(0, 1, 0);
  links.forEach((l, i) => {
    o.position.copy(l.p);
    o.quaternion.setFromUnitVectors(up, l.dir);
    o.rotateY(l.alt ? Math.PI / 2 : 0);
    o.updateMatrix();
    chain.setMatrixAt(i, o.matrix);
  });
  rig.add(chain);
  const ring = new Mesh(new TorusGeometry(0.11, 0.028, 10, 24), steel);
  ring.position.copy(swivel);
  ring.rotation.x = Math.PI / 2;
  const swivelBody = new Mesh(new CylinderGeometry(0.045, 0.045, 0.2, 14), steel);
  swivelBody.position.set(0, SWIVEL_Y + 0.08, 0);
  rig.add(ring, swivelBody);
  for (const [a] of pairs.slice(0, 4)) {
    const d = new Mesh(new TorusGeometry(0.05, 0.016, 8, 16), steel);
    d.position.copy(a);
    d.lookAt(swivel);
    rig.add(d);
  }

  // ---------------------------------------------------------------- physics
  const st = { ax: 0, az: 0, vx: 0, vz: 0, tw: 0, vt: 0, squash: 0 };
  const K = 14, C = 0.75, KT = 7, CT = 1.1;
  let t0 = performance.now(), elapsed = 0, shake = 0;

  function step(dt) {
    elapsed += dt;
    const sway = 0.012 * Math.sin(elapsed * 0.8), swayZ = 0.008 * Math.sin(elapsed * 0.55 + 1);
    st.vx += (-K * Math.sin(st.ax - sway) - C * st.vx) * dt;
    st.vz += (-K * Math.sin(st.az - swayZ) - C * st.vz) * dt;
    st.vt += (-KT * st.tw - CT * st.vt) * dt;
    st.ax += st.vx * dt; st.az += st.vz * dt; st.tw += st.vt * dt;
    st.squash *= Math.exp(-dt * 14);
    shake *= Math.exp(-dt * 18);
    pivot.rotation.set(st.ax, 0, st.az);
    rig.rotation.y = st.tw;
    bag.scale.set(1 + st.squash * 0.9, 1 - st.squash * 0.6, 1 + st.squash * 0.9);
  }

  // ---------------------------------------------------------------- camera framing
  function frame() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    renderer.setPixelRatio(dpr());
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // keep the bag (plus a bit of chain) filling ~78% of the height, or of the width on very narrow canvases
    const needH = BAG_H * 1.92, needW = BAG_R * 2 * 2.8;
    const vfov = (camera.fov * Math.PI) / 180;
    const distH = needH / (2 * Math.tan(vfov / 2));
    const distW = needW / (2 * Math.tan(vfov / 2) * camera.aspect);
    camera.position.set(0, 0.4, Math.max(distH, distW));
    camera.lookAt(0, 0.22, 0);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(frame);
  ro.observe(canvas);
  frame();

  // ---------------------------------------------------------------- hits
  const ray = new Raycaster(), ndc = new Vector2();
  function pick(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.intersectObject(bag, false)[0];
  }
  let hits = 0;
  function punch(hit) {
    const local = bag.worldToLocal(hit.point.clone());
    const side = Math.max(-1, Math.min(1, -local.z / BAG_R)); // bag is turned: local -z is screen right
    const power = 0.62 + Math.random() * 0.18;
    st.vx += power * (1 - Math.abs(side) * 0.4);
    st.vz -= side * power * 0.35;
    st.vt += side * power * 1.6;
    st.squash = Math.min(0.06, st.squash + 0.045);
    shake = 1;
    hits += 1;
    onHit?.(hits, hit);
  }
  canvas.addEventListener('pointerdown', (e) => {
    const hit = pick(e.clientX, e.clientY);
    if (hit) { e.preventDefault(); punch(hit); }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    canvas.style.cursor = pick(e.clientX, e.clientY) ? 'pointer' : '';
  });

  // ---------------------------------------------------------------- loop, only while visible
  let visible = true, raf = 0;
  const camBase = new Vector3();
  function loop(now) {
    raf = requestAnimationFrame(loop);
    // the first frame after a long task can carry a timestamp older than t0: never step backwards
    const dt = Math.max(0, Math.min(1 / 30, (now - t0) / 1000));
    t0 = now;
    step(dt);
    if (shake > 0.01) {
      camBase.copy(camera.position);
      camera.position.x += (Math.random() - 0.5) * 0.03 * shake;
      camera.position.y += (Math.random() - 0.5) * 0.03 * shake;
      renderer.render(scene, camera);
      camera.position.copy(camBase);
    } else renderer.render(scene, camera);
  }
  const start = () => { if (!raf && visible && !document.hidden) { t0 = performance.now(); raf = requestAnimationFrame(loop); } };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; visible ? start() : stop(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));

  // first frame before revealing the canvas
  step(0);
  renderer.render(scene, camera);
  start();

  return {
    /** small swing from scrolling (pixels per second) */
    nudge(v) { st.vx += Math.max(-0.5, Math.min(0.5, v * 0.00004)); },
    /** entrance: the bag drops in from above and settles */
    drop() { st.ax = -0.11; st.vx = 0; st.az = 0.035; },
    dispose() { stop(); ro.disconnect(); renderer.dispose(); },
  };
}
