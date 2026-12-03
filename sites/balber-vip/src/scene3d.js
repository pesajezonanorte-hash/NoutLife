// Escena 3D de BALBER VIP: techo de luces hexagonales (los colores del local, atenuados) y el sillón rojo.
// Un solo contexto WebGL en un lienzo fijo detrás de la página; cada cuadro dibuja dos ventanas:
// la portada (la cámara baja del techo al sillón con el scroll) y el escenario de servicios (el sillón gira
// y la luz cambia de temperatura al elegir). Se pausa fuera de pantalla y con la pestaña oculta.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const CEILING_Y = 3.2;
const HEX = 0.62; // centro a vértice, en metros
const RINGS = 7;
const GRID_Z = -1.2; // el techo sigue hacia el fondo del local
const WARM = new THREE.Color('#ffb46e');
const COOL = new THREE.Color('#cadcff');
const NEUTRAL = new THREE.Color('#ffe2bd');

const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const damp = (current, target, rate, dt) => current + (target - current) * (1 - Math.exp(-rate * dt));

function ceiling() {
  // Seis tubos por hexágono (con separación, como en la página) y una franja de resplandor aditiva debajo.
  const edges = [];
  for (let q = -RINGS; q <= RINGS; q++) {
    for (let r = Math.max(-RINGS, -q - RINGS); r <= Math.min(RINGS, -q + RINGS); r++) {
      const cx = HEX * 1.5 * q, cz = GRID_Z + HEX * Math.sqrt(3) * (r + q / 2);
      const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(-q - r));
      for (let i = 0; i < 6; i++) {
        const a0 = (Math.PI / 3) * i, a1 = (Math.PI / 3) * (i + 1);
        const s = HEX * 0.9;
        const x0 = cx + s * Math.cos(a0), z0 = cz + s * Math.sin(a0), x1 = cx + s * Math.cos(a1), z1 = cz + s * Math.sin(a1);
        edges.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, len: Math.hypot(x1 - x0, z1 - z0), angle: Math.atan2(z1 - z0, x1 - x0), ring, cx, cz });
      }
    }
  }
  const count = edges.length;
  const color = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
  const tubeGeo = new THREE.BoxGeometry(1, 0.022, 0.026);
  const glowGeo = new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2);
  for (const g of [tubeGeo, glowGeo]) {
    g.setAttribute('aColor', new THREE.InstancedBufferAttribute(color, 3));
    g.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
  }
  const tmp = new THREE.Color();
  edges.forEach((e, i) => {
    // Los colores del local (arcoíris), con poca saturación: la luz manda, no el color.
    const hue = (Math.atan2(e.cz - GRID_Z, e.cx) / (Math.PI * 2) + 0.83) % 1; // ámbar sobre la cámara, fríos al fondo
    tmp.setHSL(hue, 0.28, 0.42);
    tmp.lerp(new THREE.Color(0.55, 0.42, 0.22), 0.35); // un poco hacia el oro de la marca
    color.set([tmp.r, tmp.g, tmp.b], i * 3);
    phase[i] = e.ring * 0.9 + (i % 6) * 0.05;
  });
  const shared = { uTime: { value: 0 }, uLevel: { value: 0 } };
  const vertex = /* glsl */`
    attribute vec3 aColor; attribute float aPhase;
    uniform float uTime; uniform float uLevel;
    varying vec3 vColor; varying vec2 vUv;
    void main() {
      float breath = 0.68 + 0.32 * sin(uTime * 0.74 - aPhase);
      vColor = aColor * breath * uLevel;
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    }`;
  const tubes = new THREE.InstancedMesh(tubeGeo, new THREE.ShaderMaterial({
    uniforms: shared, vertexShader: vertex,
    fragmentShader: 'varying vec3 vColor; void main() { gl_FragColor = vec4(vColor * 1.1 + vec3(0.03), 1.0); }',
  }), count);
  const glow = new THREE.InstancedMesh(glowGeo, new THREE.ShaderMaterial({
    uniforms: shared, vertexShader: vertex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    fragmentShader: 'varying vec3 vColor; varying vec2 vUv; void main() { float d = abs(vUv.y - 0.5) * 2.0; float a = pow(1.0 - d, 2.6) * 0.3; gl_FragColor = vec4(vColor * a, a); }',
  }), count);
  edges.forEach((e, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -e.angle);
    m.compose(p.set(e.x, CEILING_Y - 0.03, e.z), q, sc.set(e.len, 1, 1));
    tubes.setMatrixAt(i, m);
    m.compose(p.set(e.x, CEILING_Y - 0.06, e.z), q, sc.set(e.len * 1.02, 1, 0.16));
    glow.setMatrixAt(i, m);
  });
  tubes.frustumCulled = false;
  glow.frustumCulled = false;
  return { tubes, glow, uniforms: shared };
}

function contactShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.75)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  mesh.position.y = 0.002;
  return mesh;
}

export async function mountScene({ canvas, escena, sillon }) {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, coarse ? 1.25 : 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0e0b09, 6, 14);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.32;

  // Sala: techo negro, piso oscuro, pared del fondo. El color lo ponen las luces.
  const roomMat = (color, rough) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30).rotateX(-Math.PI / 2), roomMat(0x110d0a, 0.6));
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(30, 30).rotateX(Math.PI / 2), roomMat(0x070605, 0.9));
  roof.position.y = CEILING_Y;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(30, 8), roomMat(0x0d0a08, 0.85));
  wall.position.set(0, 3, -4.2);
  scene.add(floor, roof, wall, contactShadow());

  const lights = ceiling();
  scene.add(lights.tubes, lights.glow);

  const hemi = new THREE.HemisphereLight(0xffe7c4, 0x0b0907, 0.28);
  const key = new THREE.SpotLight(NEUTRAL.clone(), 38, 12, Math.PI / 5, 0.55, 1.6);
  key.position.set(0.6, CEILING_Y - 0.1, 1.4);
  key.target.position.set(0, 0.6, 0);
  const rim = new THREE.PointLight(0xb7c6ff, 6, 6, 1.8);
  rim.position.set(-1.6, 2.2, -1.6);
  scene.add(hemi, key, key.target, rim);

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(new URL('assets/3d/balber.glb', document.baseURI).href);
  const chair = gltf.scene.getObjectByName('Sillon');
  const tools = gltf.scene.getObjectByName('Herramientas');
  if (!chair) throw new Error('El modelo no trae el sillón');
  const pivot = new THREE.Group();
  pivot.add(chair);
  scene.add(pivot);
  if (tools) scene.add(tools);
  for (const obj of [chair, tools]) obj?.traverse((o) => { if (o.material) o.material.envMapIntensity = 1; });

  const heroCam = new THREE.PerspectiveCamera(52, 1, 0.05, 40);
  const chairCam = new THREE.PerspectiveCamera(34, 1, 0.05, 40);
  const heroEl = escena.closest('.hero') ?? escena;
  const lookHero = new THREE.Vector3();

  const state = { rot: Math.PI - 0.55, rotTarget: Math.PI - 0.55, light: NEUTRAL.clone(), lightTarget: NEUTRAL.clone(), level: 0, levelTarget: 1, seen: [], t: 0, last: performance.now() };

  const onServices = (e) => {
    const { count, light } = e.detail;
    if (count > (state.count ?? 0)) state.rotTarget += 0.62;
    state.count = count;
    state.lightTarget.copy(light === 'calida' ? WARM : light === 'fria' ? COOL : NEUTRAL);
  };
  let dimTimer = 0;
  const onConfirmed = () => { state.levelTarget = 0.4; clearTimeout(dimTimer); dimTimer = setTimeout(() => { state.levelTarget = 1; }, 9000); };
  document.addEventListener('bv:servicios', onServices);
  document.addEventListener('bv:confirmada', onConfirmed);

  // Solo trabaja mientras alguna de las dos ventanas está a la vista y la pestaña está abierta.
  const visible = new Set();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? visible.add(e.target) : visible.delete(e.target);
    wake();
  }, { rootMargin: '80px 0px' });
  io.observe(heroEl);
  if (sillon) io.observe(sillon);

  let raf = 0, running = false;
  const wake = () => {
    const should = visible.size > 0 && !document.hidden;
    if (should && !running) { running = true; state.last = performance.now(); raf = requestAnimationFrame(frame); }
    if (!should && running) { running = false; cancelAnimationFrame(raf); }
  };
  document.addEventListener('visibilitychange', wake);

  const size = new THREE.Vector2();
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.getSize(size);
    if (size.x !== w || size.y !== h) renderer.setSize(w, h, false);
  }

  function drawView(el, camera, aim) {
    const r = el.getBoundingClientRect();
    const H = canvas.clientHeight, W = canvas.clientWidth;
    if (r.bottom <= 0 || r.top >= H || r.width < 2 || r.height < 2) return;
    const left = Math.max(0, r.left), right = Math.min(W, r.right), top = Math.max(0, r.top), bottom = Math.min(H, r.bottom);
    renderer.setViewport(r.left, H - r.bottom, r.width, r.height);
    renderer.setScissor(left, H - bottom, right - left, bottom - top);
    camera.aspect = r.width / r.height;
    camera.updateProjectionMatrix();
    aim(r);
    renderer.render(scene, camera);
  }

  let frames = 0, slowStart = performance.now();
  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.05, Math.max(0, (now - state.last) / 1000)); // dt nunca negativo
    state.last = now;
    state.t += dt;
    state.rot = damp(state.rot, state.rotTarget, 1.6, dt);
    state.level = damp(state.level, state.levelTarget, state.levelTarget < state.level ? 1.6 : 1.1, dt);
    state.light.r = damp(state.light.r, state.lightTarget.r, 1.4, dt);
    state.light.g = damp(state.light.g, state.lightTarget.g, 1.4, dt);
    state.light.b = damp(state.light.b, state.lightTarget.b, 1.4, dt);
    pivot.rotation.y = state.rot;
    key.color.copy(state.light);
    lights.uniforms.uTime.value = state.t;
    lights.uniforms.uLevel.value = state.level;

    resize();
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    drawView(heroEl, heroCam, (r) => {
      // La bajada: arriba se mira el techo; al terminar la portada, el sillón.
      const p = ease(Math.min(1, Math.max(0, -r.top / Math.max(1, r.height))));
      const tall = r.width / r.height < 0.8; // en celular vertical se abre el lente para ver más techo
      if (heroCam.fov !== (tall ? 66 : 52)) { heroCam.fov = tall ? 66 : 52; heroCam.updateProjectionMatrix(); }
      heroCam.position.set(lerp(0.0, 0.2, p), lerp(1.55, 1.2, p), lerp(3.9, 3.3, p));
      lookHero.set(lerp(0, 0.05, p), lerp(4.1, 0.8, p), lerp(-1.2, 0, p));
      heroCam.lookAt(lookHero);
    });
    if (sillon) {
      drawView(sillon, chairCam, (r) => {
        const wide = r.width / r.height > 1;
        chairCam.position.set(wide ? 1.55 : 1.2, wide ? 1.3 : 1.35, wide ? 2.9 : 3.2);
        chairCam.lookAt(wide ? 0.25 : 0.12, 0.72, 0);
      });
    }
    renderer.setScissorTest(false);

    // Equipos lentos: si los primeros 90 cuadros van por debajo de 40 fps, vuelve la imagen fija.
    if (frames < 90 && ++frames === 90) {
      const fps = 90 / ((performance.now() - slowStart) / 1000);
      if (fps < 40) { dispose(); return; }
    }
    raf = requestAnimationFrame(frame);
  }

  function dispose() {
    running = false;
    cancelAnimationFrame(raf);
    io.disconnect();
    document.removeEventListener('visibilitychange', wake);
    document.removeEventListener('bv:servicios', onServices);
    document.removeEventListener('bv:confirmada', onConfirmed);
    escena.classList.remove('con-3d');
    sillon?.classList.remove('con-3d');
    canvas.classList.remove('visible');
    scene.traverse((o) => {
      o.geometry?.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const mat of mats) { for (const v of Object.values(mat)) if (v?.isTexture) v.dispose(); mat.dispose(); }
    });
    envRT.dispose();
    pmrem.dispose();
    renderer.dispose();
  }
  addEventListener('pagehide', dispose, { once: true });

  // Lienzo fijo detrás del contenido; las ventanas (portada y sillón) lo dejan ver.
  canvas.classList.add('lienzo-fijo');
  document.body.prepend(canvas);
  resize();
  escena.classList.add('con-3d');
  sillon?.classList.add('con-3d');
  requestAnimationFrame(() => canvas.classList.add('visible'));
  wake();
  return { dispose };
}
