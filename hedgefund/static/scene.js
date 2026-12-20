// The hero object: two isometric clay towers on one rounded plinth. The fund tower stands on the left,
// buy-and-hold on the right; each tower's height is its equity at the scrubbed moment. The fund's cap wears the
// verdict colour (coral behind, green ahead), hold's cap is porcelain, as their lines in the timeline. The value
// plaques under the plinth are HTML that app.js places at the screen points this module projects (anchors()).
//
// Camera and light follow blender/make_icons.py, so the plinth sits in the same clay world as the icons:
// orthographic, 48 degrees yaw, 35.264 degrees elevation, one soft key from the upper left. Every clay is
// flat-shaded from three tones (top, lit left face, shaded right face) blended by the surface normal, so big
// faces stay flat and clean like the R09/R10 renders, rounded corners shade smoothly, and up-facing bevels
// catch a thin rim. The light theme adds the R10 line art: a 1 px silhouette (inverted hull) and edge lines.
// Renders on demand: a frame is drawn only when something changed.
// Without WebGL the same projection draws flat-shaded faces into an SVG (createTowers(..., { webgl: false })).
import * as THREE from './vendor/three.module.min.js';

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch (e) { return false; }
}

// ------------------------------------------------------------------ palettes (dark = R09 slate clay, light = R10 white clay + line art)
const CAP_BV_D = 0.06;   // cap bevel (dark); the light theme uses 0.45x, as make_icons tightens bevels for Freestyle
const SLAB_BV_D = 0.07;  // plinth bevel (dark)
// The make_icons.py palette and rig, used as they are, so the diorama and the icons come from one hand:
// albedos (clay, clay_dark, teal; light: white clay and deep teal) lit by the icon rig's flat ambient + one key
// (radiance = albedo x (amb + sun x max(0, n.key))): the lit -Z..+Z face renders at the albedo, the top ~0.81x
// and the shaded +X face ~0.615x in linear light (dark). blender/scene_gt.py renders this same diorama with the
// rig itself; cook/lab/matdelta.mjs compares the two region by region.
// the warm back light (upper right, behind): the fresnel rim on the silhouettes turned to it
const BACK_DIR = new THREE.Vector3(0.75, 0.42, -0.52).normalize();
const RIGS = {
  // make_icons KEY_DIR / KEY_DIR_LIGHT, Blender (x, y, z) -> three.js (x, z, -y); amb = FLAT + WORLD, sun = SUN / pi
  dark: { key: new THREE.Vector3(-0.30, 0.43, 0.85).normalize(), amb: 0.42, sun: 2.0 / Math.PI, rim: 0.3 },
  light: { key: new THREE.Vector3(-0.25, 0.83, 0.50).normalize(), amb: 0.86 + 0.06, sun: 0.36 / Math.PI, rim: 0 },
};
const PALETTES = {
  dark: {
    // R09: towers in clay, the plinth one step down the ramp (clay_dark, the engraved-panel slate) so the
    // towers stay the subject, the leader's cap in the one matte teal; rim lines on key-facing bevels
    slab: '#3c4749', tower: '#a3b4b6', cap: '#219b97', capRim: 0.55, lose: '#e46f5f', dim: 0.92,
    rim: '#ffffff', edge: '#e4f1f1', edgeA: 0.55, slabEdgeA: 0, hull: null, lineA: 0, linePx: 0, topLift: 0.2,
    win: '#2fb886', holdCap: '#dbe5e6', warm: '#ffc58f', ambCol: '#cfe0ff', keyCol: '#fff0dc',
    near: 0.85, fres: 1.6, spec: 0.1, fall: 0.42, pool: 0.3, contactAO: 0.62, groove: 0.35, slabFall: 0.55, refl: 0.2, reflFade: 2.2,
    contact: 0.3, ground: 0.42, ao: 0.3, seamA: 0.3, capBv: CAP_BV_D, slabBv: SLAB_BV_D,
  },
  light: {
    // R10: white clay lit mostly from above (outlines, not shading, carry the form), deep teal solids, thin
    // grey Freestyle-weight outlines (#97a2a4) on every silhouette and crease, a soft drop shadow under the slab
    slab: '#f4f6f6', tower: '#eef3f3', cap: '#1f5a5e', capRim: 0, lose: '#d66a60', dim: 0.97,
    rim: '#ffffff', edge: '#8e9b9d', edgeA: 1, slabEdgeA: 1, hull: '#8e9b9d', lineA: 1, linePx: 1.3, topLift: 0.06, sideTint: '#dfe8ec',
    win: '#2f8a62', holdCap: '#56666e', warm: '#ffe2c4',
    fres: 0.18, spec: 0.05, fall: 0.12, pool: 0.03, contactAO: 0.32, groove: 0.0, slabFall: 0.1, refl: 0.08, reflFade: 3,
    contact: 0.18, ground: 0.3, ao: 0.16, capBv: CAP_BV_D * 0.45, slabBv: SLAB_BV_D * 0.45,
  },
};
/** Face tones of an albedo under a rig (top, lit +Z, shaded +X), sRGB hex: the SVG fallback's flat faces. */
function tones(hex, rig) {
  const lit = (n) => '#' + new THREE.Color(hex).multiplyScalar(rig.amb + rig.sun * Math.max(0, n.dot(rig.key))).getHexString();
  return { alb: hex, top: lit(new THREE.Vector3(0, 1, 0)), left: lit(new THREE.Vector3(0, 0, 1)), right: lit(new THREE.Vector3(1, 0, 0)) };
}

// ------------------------------------------------------------------ fixed geometry (world units)
const DEG = Math.PI / 180;
const BASE_YAW = 48;
const ELEV = 35.264;
const RIGHT = new THREE.Vector3(Math.cos(BASE_YAW * DEG), 0, -Math.sin(BASE_YAW * DEG)); // screen-horizontal at rest
const FWD = new THREE.Vector3(Math.sin(BASE_YAW * DEG), 0, Math.cos(BASE_YAW * DEG));    // toward the viewer, on the ground
const TW = 0.9;          // tower footprint
const TR = 0.15;         // tower corner radius
const CAP_H = 0.26;      // cap slab height (the colour carrier: fund in the verdict colour, hold in porcelain)
const SLAB_T = 0.22;     // plinth thickness
const H_MIN = 0.3;       // tower height at the bottom of the money domain
const H_SPAN = 3.4;      // tower height across the money domain
// a round plinth just big enough for the two towers: no empty corners, the same footprint from any turn
const LAYOUTS = {
  wide: { d: 0.8, R: 1.64, span: H_SPAN * 0.88 },
  stacked: { d: 0.8, R: 1.64, span: H_SPAN * 0.7 },
};

function camDir(yawDeg, elevDeg = ELEV) {
  const y = yawDeg * DEG, e = elevDeg * DEG;
  return new THREE.Vector3(Math.sin(y) * Math.cos(e), Math.sin(e), Math.cos(y) * Math.cos(e));
}

// ------------------------------------------------------------------ geometry helpers
function rrShape(w, d, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -d / 2;
  r = Math.min(r, w / 2, d / 2);
  if (Math.abs(w - d) < 1e-6 && r >= w / 2 - 1e-6) { s.absarc(0, 0, w / 2, 0, Math.PI * 2, false); return s; } // a true circle
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r); s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
/** The outline of a rounded rectangle on the ground plane at height y (a closed loop of points). */
function rrLoop(w, d, r, y, seg = 8) {
  return rrShape(w, d, r).getPoints(seg).map((q) => new THREE.Vector3(q.x, y, -q.y));
}

/** Area-weighted smooth normals within an angle, so bevels shade round while big faces stay flat. */
function smoothNormals(geo, angleDeg = 50) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position;
  const n = pos.count;
  const fn = new Float32Array(n * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), cb = new THREE.Vector3();
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    cb.subVectors(c, b); ab.subVectors(a, b); cb.cross(ab);
    for (let k = 0; k < 3; k++) { fn[(i + k) * 3] = cb.x; fn[(i + k) * 3 + 1] = cb.y; fn[(i + k) * 3 + 2] = cb.z; }
  }
  const groups = new Map();
  const key = (i) => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
  for (let i = 0; i < n; i++) { const k = key(i); (groups.get(k) || groups.set(k, []).get(k)).push(i); }
  const cos = Math.cos(angleDeg * DEG);
  const out = new Float32Array(n * 3);
  const unit = (i) => { const x = fn[i * 3], y = fn[i * 3 + 1], z = fn[i * 3 + 2]; const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  for (const list of groups.values()) {
    for (const i of list) {
      const ui = unit(i);
      let sx = 0, sy = 0, sz = 0;
      for (const j of list) {
        const uj = unit(j);
        if (ui[0] * uj[0] + ui[1] * uj[1] + ui[2] * uj[2] >= cos) { sx += fn[j * 3]; sy += fn[j * 3 + 1]; sz += fn[j * 3 + 2]; }
      }
      const l = Math.hypot(sx, sy, sz);
      if (l > 1e-12) { out[i * 3] = sx / l; out[i * 3 + 1] = sy / l; out[i * 3 + 2] = sz / l; } else { out[i * 3 + 1] = 1; }
    }
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return g;
}

/** Rounded, bevelled block with its base at y = 0 (footprint w x d, height h). */
function block(w, d, h, r, bevel, curveSegments = 10) {
  const bv = Math.min(bevel, h / 2 - 1e-3);
  const geo = new THREE.ExtrudeGeometry(rrShape(w - 2 * bv, d - 2 * bv, Math.max(0.002, r - bv)), {
    depth: Math.max(1e-3, h - 2 * bv), bevelEnabled: bv > 0, bevelThickness: bv, bevelSize: bv,
    bevelSegments: 5, curveSegments,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, bv, 0);
  const g = smoothNormals(geo);
  g.computeBoundingBox();
  return g;
}

/** Soft rounded-rect shadow as an alpha map (no canvas filters, so it is identical everywhere). */
function blurTexture(wFrac, dFrac, radiusFrac, blurFrac, size = 256) {
  const data = new Uint8Array(size * size * 4);
  const hw = (wFrac * size) / 2, hd = (dFrac * size) / 2, r = radiusFrac * size, b = Math.max(1, blurFrac * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const px = Math.abs(i + 0.5 - size / 2) - (hw - r), py = Math.abs(j + 0.5 - size / 2) - (hd - r);
      const dist = Math.hypot(Math.max(px, 0), Math.max(py, 0)) + Math.min(Math.max(px, py), 0) - r;
      const t = Math.min(1, Math.max(0, 0.5 - dist / (2 * b)));
      const a = Math.round(255 * t * t * (3 - 2 * t));
      const o = (j * size + i) * 4;
      data[o] = data[o + 1] = data[o + 2] = a; data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
function shadowPlane(size, tex, opacity, order = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({
    color: 0x000000, alphaMap: tex, transparent: true, opacity, depthWrite: false,
  }));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = order;
  return m;
}

// ------------------------------------------------------------------ clay material: three tones blended by the normal
// The icon rig in one fragment: every face gets its measured tone (top / lit +Z / shaded +X), blended by the
// normal so bevels and rounded corners shade smoothly; the slab top also takes the key light's cast shadows of
// the towers (the GT's long, crisp-edged bands, widening with distance like the 8 degree sun), and up-facing
// bevels that face the key catch make_icons' thin rim (dark theme only).
const VS = `
varying vec3 vN; varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FS = `
uniform vec3 uAlb; uniform vec3 uRimCol; uniform vec3 uKey; uniform vec3 uSideTint; uniform vec3 uView; uniform vec3 uBack; uniform vec3 uWarm; uniform vec3 uAmbCol; uniform vec3 uKeyCol;
uniform float uAmb, uSun, uRim, uFloor, uAO, uShadow, uDiscR, uTopLift, uSideK, uTopY, uFall, uFres, uSpec, uPool, uContact, uGroove, uNear;
uniform vec3 uKeyPos;
uniform vec4 uTw[2];   // per tower: x, z, height above the slab top, footprint half-size
varying vec3 vN; varying vec3 vW;
vec3 enc(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float sdRound(vec2 p, float a, float r) { vec2 q = abs(p) - vec2(a - r); return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
// 1 where tower t blocks the key: march up the ray toward the key and test the footprint at each height
float towerShadow(vec2 p, vec4 t) {
  vec2 L = uKey.xz / uKey.y;
  float s = 0.0;
  for (int k = 0; k <= 24; k++) {
    float h = t.z * float(k) / 24.0;
    float pen = 0.012 + h * 0.07;     // the 8 degree sun: the penumbra widens with distance from the caster
    s = max(s, 1.0 - smoothstep(-pen, pen, sdRound(p - t.xy + L * h, t.w, 0.12)));
  }
  return s;
}
void main() {
  vec3 n = normalize(vN);
  // the key is a large near lamp up and to the left: faces turn and fall off across their width, not flat fills
  vec3 Lp = uKeyPos - vW;
  float dl = length(Lp);
  float att = pow(length(uKeyPos - vec3(0.0, 1.4, 0.0)) / dl, 2.0);
  float ndl = max(dot(n, uKey), 0.0) * mix(1.0, att * (0.55 + 0.45 * max(dot(n, Lp / dl), 0.0) / max(dot(n, uKey), 0.2)), uNear);
  float side = 1.0 - abs(n.y);
  float h = vW.y - uFloor;
  // light falls off down a wall (the key pools near the top) and the foot of a wall is occluded by what it stands on
  float ao = mix(1.0 - uAO, 1.0, smoothstep(0.0, 0.5, h));
  float fall = mix(1.0 - uFall, 1.0, smoothstep(0.0, max(0.4, uTopY - uFloor), h));
  float amb = uAmb * mix(1.0, ao * fall, side);
  float sunK = mix(1.0, ao * fall, side);
  float mul = 1.0;
  if (uShadow > 0.5 && n.y > 0.9 && length(vW.xz) < uDiscR) {
    // the towers' cast shadows on the slab top (clipped to the disc: the ground never takes the key)
    ndl *= 1.0 - max(towerShadow(vW.xz, uTw[0]), towerShadow(vW.xz, uTw[1]));
    // contact occlusion hugging each tower's foot, so the towers stand on the slab instead of floating over it
    float d = min(sdRound(vW.xz - uTw[0].xy, uTw[0].w, 0.12), sdRound(vW.xz - uTw[1].xy, uTw[1].w, 0.12));
    float c = exp(-max(d, 0.0) / 0.07);
    amb *= 1.0 - uContact * c; ndl *= 1.0 - uContact * 0.7 * c;
    // a pool of light at the centre of the slab, falling off toward the rim
    float r = length(vW.xz) / uDiscR;
    mul *= mix(1.0 + uPool, 1.0 - uPool, smoothstep(0.1, 1.0, r));
    // an engraved ring near the rim: a dark cut with a lit lip on the side away from the key
    float g = length(vW.xz) - (uDiscR - 0.17);
    mul *= 1.0 - uGroove * (1.0 - smoothstep(0.0, 0.012, abs(g + 0.006)));
    mul *= 1.0 + uGroove * 0.8 * (1.0 - smoothstep(0.0, 0.01, abs(g - 0.014)));
  }
  // make_icons' rim: a bevel (above or below) facing the key lifts its colour halfway to white and glows a little
  float m = max(abs(n.x), max(abs(n.y), abs(n.z)));
  float k = uRim * smoothstep(0.03, 0.35, 1.0 - m) * smoothstep(0.05, 0.3, abs(n.y)) * smoothstep(-0.05, 0.35, dot(n, uKey));
  vec3 alb = mix(uAlb, (uAlb + uRimCol) * 0.5, k);
  // a cool cast on the walls (light theme), and the top face lifted above the lit wall, as in the R09 badge
  alb = mix(alb, alb * uSideTint, uSideK * side);
  float top = smoothstep(0.75, 0.98, n.y);
  // a cool sky fill and a warm key, so the lit and shaded faces differ in hue as well as value
  vec3 col = alb * (amb * uAmbCol + 0.9 * k + uSun * ndl * sunK * uKeyCol + uTopLift * top) * mul;
  // the warm back light: a narrow fresnel rim on the silhouettes turned toward it (the R05 gold edge), strongest up high
  float fr = pow(1.0 - clamp(dot(n, uView), 0.0, 1.0), 2.4);
  col += uWarm * uFres * fr * smoothstep(0.76, 0.92, dot(n, uBack)) * mix(0.3, 1.0, fall) * side;
  // satin: a soft key highlight on the lit faces
  vec3 H = normalize(uKey + uView);
  col += uWarm * uSpec * pow(max(dot(n, H), 0.0), 36.0);
  gl_FragColor = vec4(enc(col), 1.0);
}`;
// The glossy slab: each tower drawn once more, mirrored in the slab plane, as a faint reflection. Orthographic, so a
// point moved along the view direction keeps its pixel: every mirrored vertex is slid up the view ray onto the slab
// plane, which gives it the plane's depth (the towers in front still hide it) and the point it reflects at (so the
// fragment can clip to the slab's top face and fade with the distance below the plane).
const RVS = `
uniform vec3 uView; uniform float uPlane;
varying vec3 vQ; varying float vD; varying vec3 vN;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vD = uPlane - w.y;
  vec3 q = w.xyz + uView * (vD / max(uView.y, 1e-3));
  vQ = q;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * vec4(q + uView * 0.002, 1.0);
}`;
const RFS = `
uniform vec3 uCol; uniform float uK, uDiscR, uFade;
varying vec3 vQ; varying float vD; varying vec3 vN;
vec3 enc(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  float r = length(vQ.xz);
  if (r > uDiscR || vD < -1e-3) discard;
  float a = uK * exp(-vD * uFade) * (1.0 - smoothstep(uDiscR - 0.22, uDiscR, r));
  float shade = 0.55 + 0.45 * clamp(abs(vN.z) * 0.6 + abs(vN.y) * 0.9, 0.0, 1.0);
  gl_FragColor = vec4(enc(uCol * shade), a);
}`;
function reflMat(hex, k, discR, fade) {
  return new THREE.ShaderMaterial({
    vertexShader: RVS, fragmentShader: RFS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uCol: { value: new THREE.Color(hex) }, uK: { value: k }, uDiscR: { value: discR }, uFade: { value: fade },
      uView: { value: new THREE.Vector3(0, 1, 0) }, uPlane: { value: SLAB_T } },
  });
}
function clay(hex, pal, rim, extra = {}) {
  const rig = pal.rig;
  return new THREE.ShaderMaterial({
    vertexShader: VS, fragmentShader: FS,
    uniforms: {
      uAlb: { value: new THREE.Color(hex) }, uRimCol: { value: new THREE.Color(pal.rim) }, uKey: { value: rig.key.clone() },
      uAmb: { value: rig.amb }, uSun: { value: rig.sun }, uRim: { value: rig.rim * rim },
      uFloor: { value: -10 }, uAO: { value: 0 }, uShadow: { value: 0 }, uDiscR: { value: 0 },
      uTopLift: { value: pal.topLift || 0 }, uSideTint: { value: new THREE.Color(pal.sideTint || '#ffffff') }, uSideK: { value: pal.sideTint ? 0.35 : 0 },
      uTw: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      uView: { value: new THREE.Vector3(0, 1, 0) }, uBack: { value: BACK_DIR.clone() }, uWarm: { value: new THREE.Color(pal.warm || '#ffffff') },
      uTopY: { value: 1 }, uFall: { value: 0 }, uFres: { value: 0 }, uSpec: { value: pal.spec || 0 },
      uPool: { value: 0 }, uContact: { value: 0 }, uGroove: { value: 0 },
      uKeyPos: { value: new THREE.Vector3(-3.2, 6.0, 4.4) }, uNear: { value: pal.near || 0 },
      uAmbCol: { value: new THREE.Color(pal.ambCol || '#ffffff') }, uKeyCol: { value: new THREE.Color(pal.keyCol || '#ffffff') },
      ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, { value: v }])),
    },
  });
}
function setClay(mat, hex, pal, rim) {
  mat.uniforms.uAlb.value.set(hex);
  mat.uniforms.uRim.value = pal.rig.rim * rim;
}

// ------------------------------------------------------------------ shared core: camera, layout, domain, anchors
class Core {
  constructor(container) {
    this.container = container;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    this.size = { w: 1, h: 1 };
    this.pad = { t: 0, r: 0, b: 0, l: 0 };
    this.theme = 'dark';
    this.mode = null;
    this.vals = { f: 1, h: 1 };
    this.frac = 1;
    this.dom = { lo: 0, hi: 1, start: 1, step: 1, max: 1 };
    this.k = 1;
    this.yaw = 0;
    this.pitch = 0;
    this.leader = null;
    this.dirty = true;
    this.setView(0, 0);
  }
  get L() { return LAYOUTS[this.mode || 'wide']; }
  setView(yaw, pitch = 0) {
    this.yaw = yaw; this.pitch = pitch;
    this.camera.position.copy(camDir(BASE_YAW + yaw, ELEV + pitch)).multiplyScalar(30);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.dirty = true;
  }
  towerPos(id) { return RIGHT.clone().multiplyScalar((id === 'fund' ? -1 : 1) * this.L.d); }
  H(v) { return SLAB_T + H_MIN + (v - this.dom.lo) * this.k; }
  project(v) {
    const p = v.clone().project(this.camera);
    return { x: ((p.x + 1) / 2) * this.size.w, y: ((1 - p.y) / 2) * this.size.h };
  }
  setMode(mode) {
    if (mode === this.mode) return false;
    this.mode = mode;
    if (this.dom) this.setDomain(this.dom);
    return true;
  }
  setDomain(dom) {
    this.dom = dom;
    this.k = this.L.span / Math.max(1e-9, dom.hi - dom.lo);
    this.dirty = true;
  }
  /** The plinth's rim as world points at height y. */
  rim(y, n = 48) {
    const R = this.L.R, out = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push(new THREE.Vector3(Math.cos(a) * R, y, Math.sin(a) * R)); }
    return out;
  }
  /** Frame the plinth and the tallest tower of the series inside the box, with pixel padding (at rest). */
  fit() {
    const ky = this.yaw, kp = this.pitch;
    if (ky || kp) this.setView(0, 0);
    const top = this.H(this.dom.max);
    const pts = [...this.rim(0, 32), ...this.rim(SLAB_T, 32)];
    for (const id of ['fund', 'hold']) {
      const t = this.towerPos(id);
      for (const x of [-TW / 2, TW / 2]) for (const z of [-TW / 2, TW / 2]) pts.push(new THREE.Vector3(t.x + x, top, t.z + z));
    }
    const inv = this.camera.matrixWorldInverse;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { p.applyMatrix4(inv); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const { w, h } = this.size, pad = this.pad;
    const aw = Math.max(40, w - pad.l - pad.r), ah = Math.max(40, h - pad.t - pad.b);
    const u = Math.max((x1 - x0) / aw, (y1 - y0) / ah);
    const cx = (x0 + x1) / 2;
    const cam = this.camera;
    // centred horizontally; vertically the scene sits on the bottom padding, so spare room stays above the towers
    cam.left = cx - (pad.l + aw / 2) * u; cam.right = cam.left + w * u;
    cam.bottom = y0 - pad.b * u; cam.top = cam.bottom + h * u;
    cam.updateProjectionMatrix();
    this.upp = u;
    if (ky || kp) this.setView(ky, kp);
    this.applyLines && this.applyLines();
    this.dirty = true;
  }
  computeLeader(f, h) {
    const diffPct = ((f - h) / (this.dom.start || 1)) * 100;
    return Math.abs(diffPct) < 0.005 ? null : f > h ? 'fund' : 'hold';
  }
  /** A tower's four vertical edges as screen points at height y, sorted left to right. */
  edges(id, y) {
    const t = this.towerPos(id), a = TW / 2 - TR * 0.3;
    return [[-a, -a], [a, -a], [a, a], [-a, a]].map(([x, z]) => this.project(new THREE.Vector3(t.x + x, y, t.z + z))).sort((p, q) => p.x - q.x);
  }
  /** Screen points for the HTML overlay, for the current values and view. */
  anchors() {
    const P = (x, y, z) => this.project(new THREE.Vector3(x, y, z));
    const tf = this.towerPos('fund'), th = this.towerPos('hold');
    const hf = this.H(this.vals.f), hh = this.H(this.vals.h);
    const leader = this.leader;
    const topF = P(tf.x, hf, tf.z), topH = P(th.x, hh, th.z);
    // the plinth's silhouette: its lowest screen point under any x (the name labels hang just below it)
    const ring = [...this.rim(0, 72)].map((p) => this.project(p));
    let left = Infinity, right = -Infinity, bottom = -Infinity, top = Infinity;
    for (const p of ring) { left = Math.min(left, p.x); right = Math.max(right, p.x); bottom = Math.max(bottom, p.y); }
    for (const p of this.rim(SLAB_T, 72)) top = Math.min(top, this.project(p).y);
    const under = (x) => {
      let y = -Infinity;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        if ((a.x - x) * (b.x - x) <= 0 && a.x !== b.x) y = Math.max(y, a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y));
      }
      return y === -Infinity ? bottom : y;
    };
    const baseF = P(tf.x, SLAB_T, tf.z), baseH = P(th.x, SLAB_T, th.z);
    // the gap: measured on the trailing tower, from its own top up to the leader's height (the dashed "hold level" box)
    const trail = leader === 'fund' ? 'hold' : leader === 'hold' ? 'fund' : null;
    let gap = null;
    if (trail) {
      const lo = trail === 'fund' ? hf : hh, hi = trail === 'fund' ? hh : hf;
      const eLo = this.edges(trail, lo), eHi = this.edges(trail, hi), lead = this.edges(leader, hi);
      const outer = trail === 'fund' ? 0 : 3; // the trailing tower's outside edge, away from the leader
      const inner = trail === 'fund' ? 3 : 0;
      gap = {
        side: trail === 'fund' ? -1 : 1,
        lo: eLo[outer], hi: eHi[outer],
        // the level line: from the dashed box's inner top corner to the leader's facing top corner
        lvlA: eHi[inner], lvlB: lead[trail === 'fund' ? 0 : 3],
      };
    }
    // the axis break: the towers start from a cut money axis, so each wears a broken-axis gap low on its
    // visible faces (left edge, front corner, right edge), the chart convention for "not drawn from zero"
    const cut = (id) => {
      const e = this.edges(id, SLAB_T + H_MIN * 0.5);
      const mid = e[1].y > e[2].y ? e[1] : e[2];
      return [e[0], mid, e[3]];
    };
    return {
      leader, topF, topH, baseF, baseH, gap, cuts: [cut('fund'), cut('hold')],
      footF: { x: baseF.x, y: under(baseF.x) }, footH: { x: baseH.x, y: under(baseH.x) },
      slab: { left, right, bottom, top },
      trophy: leader === 'fund' ? topF : leader === 'hold' ? topH : null,
      upp: this.upp,
    };
  }
}

// ------------------------------------------------------------------ the stage light, painted in the canvas
// The card's radial pool of light (and the warm key from the upper left) is drawn here too, in the card's own
// coordinates, with a fixed per-pixel dither: the canvas is opaque and only changes when the scene does. A CSS
// gradient under a transparent canvas is re-dithered by the compositor on every raster, so a still scene shimmered.
const BG_VS = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';
const BG_FS = `
uniform vec2 uOff; uniform float uDpr, uH, uMid;
uniform vec4 uG; uniform vec4 uW; uniform vec4 uWarm;
uniform vec3 uHi, uLo, uEnd;
void main() {
  vec2 css = vec2(gl_FragCoord.x / uDpr, uH - gl_FragCoord.y / uDpr) + uOff;
  float t = length((css - uG.xy) / uG.zw);
  vec3 c = t < uMid ? mix(uHi, uLo, t / uMid) : mix(uLo, uEnd, clamp((t - uMid) / (1.0 - uMid), 0.0, 1.0));
  float tw = length((css - uW.xy) / uW.zw);
  c = mix(c, uWarm.rgb, uWarm.a * (1.0 - clamp(tw / 0.7, 0.0, 1.0)));
  c += (fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}`;

/** The canvas's pixel ratio: the screen's own up to 3x (a phone's canvas is small), capped at 2x once it is large. */
function canvasDpr(w, h) {
  const d = window.devicePixelRatio || 1;
  return w * h * d * d <= 2.6e6 ? Math.min(3, d) : Math.min(2, d);
}

// ------------------------------------------------------------------ WebGL renderer
class GLTowers extends Core {
  constructor(container) {
    super(container);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.dpr = canvasDpr(0, 0);
    this.renderer.setPixelRatio(this.dpr);
    this.canvas = this.renderer.domElement;
    this.canvas.setAttribute('aria-hidden', 'true');
    container.prepend(this.canvas);
    this.scene = new THREE.Scene();
    this.root = null;
    this.hulls = [];
    this.bg = null;
  }
  /** The card's light behind the scene (see BG_FS); null hands the background back to the page. */
  setBackdrop(b) {
    if (!b) { if (this.bg) this.bg.on = false; this.dirty = true; return; }
    if (!this.bg) {
      const u = {
        uOff: { value: new THREE.Vector2() }, uDpr: { value: 1 }, uH: { value: 1 }, uMid: { value: 0.58 },
        uG: { value: new THREE.Vector4() }, uW: { value: new THREE.Vector4() }, uWarm: { value: new THREE.Vector4() },
        uHi: { value: new THREE.Vector3() }, uLo: { value: new THREE.Vector3() }, uEnd: { value: new THREE.Vector3() },
      };
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: BG_VS, fragmentShader: BG_FS, uniforms: u, depthTest: false, depthWrite: false }));
      mesh.frustumCulled = false;
      const scene = new THREE.Scene();
      scene.add(mesh);
      this.bg = { scene, cam: new THREE.Camera(), u, on: false };
    }
    const u = this.bg.u;
    u.uOff.value.set(b.off[0], b.off[1]);
    u.uDpr.value = this.dpr; u.uH.value = this.size.h; u.uMid.value = b.mid;
    u.uG.value.set(b.at[0] * b.stage[0], b.at[1] * b.stage[1], b.r[0] * b.stage[0], b.r[1] * b.stage[1]);
    u.uW.value.set(b.warmAt[0] * b.stage[0], b.warmAt[1] * b.stage[1], b.warmR[0] * b.stage[0], b.warmR[1] * b.stage[1]);
    u.uWarm.value.set(b.warm[0], b.warm[1], b.warm[2], b.warm[3]);
    u.uHi.value.set(...b.hi); u.uLo.value.set(...b.lo); u.uEnd.value.set(...b.end);
    this.bg.on = true;
    this.dirty = true;
  }
  /** R10 line art: an inverted hull a pixel wider than the mesh, drawn on its back faces in the line colour. */
  addHull(mesh, axes) {
    const pal = this.pal;
    if (!pal.hull) return;
    const h = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: pal.hull, side: THREE.BackSide }));
    mesh.add(h);
    this.hulls.push({ mesh, h, axes });
  }
  applyLines() {
    const off = (this.upp || 0.01) * (this.pal.linePx || 1);
    for (const { mesh, h, axes } of this.hulls) {
      const bb = mesh.geometry.boundingBox, c = new THREE.Vector3(), s = new THREE.Vector3();
      bb.getCenter(c); bb.getSize(s);
      const k = (i, size, scale) => (axes.includes(i) ? 1 + (2 * off) / Math.max(1e-6, size * scale) : 1);
      h.scale.set(k('x', s.x, mesh.scale.x), k('y', s.y, mesh.scale.y), k('z', s.z, mesh.scale.z));
      h.position.set(c.x * (1 - h.scale.x), c.y * (1 - h.scale.y), c.z * (1 - h.scale.z));
    }
    this.dirty = true;
  }
  line(points, color, opacity, loop = true) {
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const mat = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
    return loop ? new THREE.LineLoop(geo, mat) : new THREE.LineSegments(geo, mat);
  }
  build() {
    const pal = { ...PALETTES[this.theme], rig: RIGS[this.theme] };
    this.pal = pal;
    if (this.root) {
      this.scene.remove(this.root);
      const seen = new Set();
      this.root.traverse((o) => {
        if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
        if (o.material) { if (o.material.alphaMap) o.material.alphaMap.dispose(); o.material.dispose(); }
      });
    }
    this.hulls = [];
    const root = (this.root = new THREE.Group());
    this.scene.add(root);
    const L = this.L, D = L.R * 2, SBV = pal.slabBv, CBV = pal.capBv;

    // the plinth: a flat round slab, a thin lit bevel, the towers' cast shadows on its top, a soft ground shadow
    this.clays = [];
    this.refls = [];
    const mk = (hex, rim, extra) => { const m = clay(hex, pal, rim, extra); this.clays.push(m); return m; };
    this.slabMat = mk(pal.slab, 0.6, { uShadow: 1, uDiscR: L.R - SBV * 0.5, uPool: pal.pool, uContact: pal.contactAO, uGroove: pal.groove,
      uFloor: 0, uTopY: SLAB_T, uFall: pal.slabFall, uFres: pal.fres * 0.5 });
    const slab = new THREE.Mesh(block(D, D, SLAB_T, L.R, SBV, 72), this.slabMat);
    root.add(slab);
    this.addHull(slab, 'xyz');
    // dark: make_icons' overhead contact light (a tight shadow straight below); light: R10's drop shadow,
    // the slab hovering over the ground so the shadow spreads and falls toward the viewer, below-right
    // (the light rig's contact light is soft and 53 degrees up, so the towers' share of the shadow stretches it
    // toward the viewer: the plane turns to the iso axes and is longer along FWD)
    const lightTheme = this.theme === 'light';
    const gs = lightTheme
      ? shadowPlane(D * 1.5, blurTexture(0.6, 0.66, 0.3, 0.08), pal.ground, -1)
      : shadowPlane(D * 1.7, blurTexture(0.66, 0.62, 0.31, 0.09), pal.ground, -1);
    // a tight contact shadow right under the slab's edge, so the slab sits on the ground instead of hovering
    const cs = shadowPlane(D * 1.12, blurTexture(0.9, 0.9, 0.45, 0.025), lightTheme ? 0.22 : 0.6, -1);
    cs.position.set(0, -0.001, 0);
    root.add(cs);
    if (lightTheme) gs.rotation.z = BASE_YAW * DEG;
    gs.position.set((lightTheme ? 0.14 : 0.22) * FWD.x - (lightTheme ? 0 : 0.18) * RIGHT.x, -0.002, (lightTheme ? 0.14 : 0.22) * FWD.z - (lightTheme ? 0 : 0.18) * RIGHT.z);
    root.add(gs);
    if (pal.slabEdgeA) {
      // R10: Freestyle outlines the crease where the slab top meets its bevel
      const rimLoop = this.line(rrLoop(D - 2 * SBV, D - 2 * SBV, L.R - SBV, SLAB_T + 0.002, 72), pal.edge, pal.slabEdgeA);
      rimLoop.renderOrder = 2;
      root.add(rimLoop);
      // and the crease at the foot of the side band, where the lower bevel turns under
      root.add(this.line(rrLoop(D + 0.004, D + 0.004, L.R + 0.002, SBV, 96), pal.edge, pal.slabEdgeA));
    }

    // the two towers
    this.towers = {};
    for (const id of ['fund', 'hold']) {
      const p = this.towerPos(id);
      const g = new THREE.Group();
      g.position.set(p.x, SLAB_T, p.z);
      // a faint contact darkening hugging the base (the rig's sky occlusion); the key's cast shadow is in the slab shader
      const contact = shadowPlane(TW * 1.5, blurTexture(0.68, 0.68, 0.14, 0.05), pal.contact, 1);
      contact.position.y = 0.003;
      const walls = { uFloor: SLAB_T, uFall: pal.fall, uFres: pal.fres };
      const bodyMat = mk(pal.tower, 1, { ...walls, uAO: pal.ao });
      const body = new THREE.Mesh(block(TW, TW, 1, TR, 0, 12), bodyMat);
      const capMat = mk(pal.tower, 1, walls);
      const cap = new THREE.Mesh(block(TW, TW, CAP_H, TR, CBV, 12), capMat);
      // the cap's top edge: the R10 outline (light); dark draws no line, the shader rim carries the edge
      const capLine = this.line(rrLoop(TW - 2 * CBV, TW - 2 * CBV, Math.max(0.01, TR - CBV), CAP_H + 0.002, 6), pal.edge, pal.edgeA);
      capLine.visible = pal.edgeA > 0;
      cap.add(capLine);
      // the cap seam: an R10 outline (light); in the dark the rim catches the seam's lower edge as a thin light line
      if (pal.lineA) {
        // Freestyle draws both: the crease where the cap wall starts above its lower bevel, and the seam on the body
        cap.add(this.line(rrLoop(TW + 0.006, TW + 0.006, TR, CBV, 6), pal.edge, pal.lineA));
        cap.add(this.line(rrLoop(TW + 0.006, TW + 0.006, TR, 0.0, 6), pal.edge, pal.lineA));
      }
      let seam = null;
      if (!pal.lineA && pal.seamA) { seam = this.line(rrLoop(TW + 0.004, TW + 0.004, TR, 0.004, 6), pal.rim, pal.seamA); cap.add(seam); }
      g.add(contact, body, cap);
      this.addHull(body, 'xz');
      this.addHull(cap, 'xyz');
      if (pal.lineA) {
        // R10 line art: the foot where the tower meets the slab (a crease Freestyle draws); the rounded
        // vertical corners are smooth, so like the GT they get no line, only the silhouette
        body.add(this.line(rrLoop(TW, TW, TR, 0.004, 6), pal.edge, pal.lineA));
      }
      root.add(g);
      // its reflection in the slab: the same meshes mirrored in the slab plane (see RVS)
      let refl = null;
      if (pal.refl) {
        const rg = new THREE.Group();
        rg.position.set(p.x, SLAB_T, p.z);
        rg.scale.y = -1;
        rg.position.y = SLAB_T;
        const rb = new THREE.Mesh(body.geometry, reflMat(pal.tower, pal.refl, L.R - SBV * 1.5, pal.reflFade));
        const rc = new THREE.Mesh(cap.geometry, reflMat(pal.tower, pal.refl * 1.1, L.R - SBV * 1.5, pal.reflFade));
        rb.renderOrder = rc.renderOrder = 0.5;
        rg.add(rb, rc);
        root.add(rg);
        this.refls.push(rb.material, rc.material);
        refl = { rb, rc };
      }
      this.towers[id] = { g, body, cap, capMat, bodyMat, capLine, seam, contact, refl };
    }
    this.built = this.mode + '|' + this.theme;
    this.viewUniforms();
    this.apply();
    this.applyLines();
  }
  applyDomain() { this.dirty = true; }
  /** The view direction for the fresnel rim and the highlight (orthographic: one direction for the whole frame). */
  viewUniforms() {
    if (!this.clays) return;
    const v = camDir(BASE_YAW + this.yaw, ELEV + this.pitch);
    for (const m of this.clays) m.uniforms.uView.value.copy(v);
    for (const m of this.refls || []) m.uniforms.uView.value.copy(v);
  }
  apply() {
    if (!this.towers) return;
    this.viewUniforms();
    const pal = this.pal, { f, h } = this.vals;
    const tops = { fund: this.H(f), hold: this.H(h) };
    const leader = (this.leader = this.computeLeader(f, h));
    for (const [id, t] of Object.entries(this.towers)) {
      const top = tops[id] - SLAB_T;
      // the body runs up into the cap's lower bevel, so a grey cap meets its tower without a groove (no "lid")
      t.body.scale.y = Math.max(0.05, top - CAP_H + pal.capBv + 0.004);
      t.cap.position.y = top - CAP_H;
      // the fund's cap carries the verdict colour (coral behind, green ahead), hold's cap is porcelain: the same
      // two colours as the Fund and Hold lines of the timeline, so the towers need no legend of their own
      const trailing = leader && leader !== id;
      const capHex = id === 'hold' ? pal.holdCap : leader === 'fund' ? pal.win : leader === 'hold' ? pal.lose : pal.tower;
      setClay(t.capMat, capHex, pal, id === 'fund' && leader ? pal.capRim || 0.4 : 1);
      const bodyHex = '#' + new THREE.Color(pal.tower).multiplyScalar(trailing ? pal.dim : 1).getHexString();
      t.bodyMat.uniforms.uAlb.value.set(bodyHex);
      // the wall falloff runs from the slab to this tower's own top
      t.bodyMat.uniforms.uTopY.value = tops[id]; t.capMat.uniforms.uTopY.value = tops[id];
      if (t.seam) t.seam.visible = false;
      if (t.refl) {
        t.refl.rb.scale.y = t.body.scale.y; t.refl.rc.position.y = t.cap.position.y;
        t.refl.rb.material.uniforms.uCol.value.set(bodyHex);
        t.refl.rc.material.uniforms.uCol.value.set(capHex);
      }
    }
    // the slab shader's casters: each tower's position, height above the slab top and footprint half-size
    for (const [k, id] of ['fund', 'hold'].entries()) {
      const p = this.towerPos(id);
      this.slabMat.uniforms.uTw.value[k].set(p.x, p.z, tops[id] - SLAB_T, TW / 2);
    }
    if (this.hulls.length) this.applyLines();
    this.dirty = true;
  }
  resize(w, h) {
    this.size = { w, h };
    const dpr = canvasDpr(w, h);
    if (dpr !== this.dpr) { this.dpr = dpr; this.renderer.setPixelRatio(dpr); }
    this.renderer.setSize(w, h, false);
    this.dirty = true;
  }
  render() {
    if (!this.dirty || !this.root) return;
    if (this.bg && this.bg.on) {
      this.renderer.autoClear = false;
      this.renderer.clear();
      this.renderer.render(this.bg.scene, this.bg.cam);
      this.renderer.render(this.scene, this.camera);
      this.renderer.autoClear = true;
    } else this.renderer.render(this.scene, this.camera);
    this.dirty = false;
  }
  dispose() { this.renderer.dispose(); this.canvas.remove(); }
}

// ------------------------------------------------------------------ SVG renderer (no WebGL): the same projection, flat faces
const SVGNS = 'http://www.w3.org/2000/svg';
class SVGTowers extends Core {
  constructor(container) {
    super(container);
    this.svg = document.createElementNS(SVGNS, 'svg');
    this.svg.setAttribute('class', 'fallback');
    this.svg.setAttribute('aria-hidden', 'true');
    container.prepend(this.svg);
  }
  build() {
    const P = PALETTES[this.theme], rig = RIGS[this.theme];
    this.pal = { ...P, rig, slab: tones(P.slab, rig), tower: tones(P.tower, rig), win: tones(P.win, rig), lose: tones(P.lose, rig), holdCap: tones(P.holdCap, rig) };
    this.towers = true; this.built = this.mode + '|' + this.theme; this.apply(); }
  applyDomain() { this.dirty = true; }
  apply() { this.leader = this.computeLeader(this.vals.f, this.vals.h); this.dirty = true; }
  resize(w, h) { this.size = { w, h }; this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`); this.dirty = true; }
  render() {
    if (!this.dirty || !this.pal) return;
    this.dirty = false;
    const pal = this.pal;
    const P = (v) => { const p = this.project(v); return `${p.x.toFixed(1)},${p.y.toFixed(1)}`; };
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const stroke = pal.hull ? ` stroke="${pal.hull}" stroke-width="1" stroke-linejoin="round"` : '';
    const quad = (a, b, c, d, fill, extra = stroke) => `<polygon points="${P(a)} ${P(b)} ${P(c)} ${P(d)}" fill="${fill}"${extra}/>`;
    let out = '';
    // plinth: the side band (lower rim, then the upper rim) and the top disc
    out += `<polygon points="${this.rim(0, 64).map(P).join(' ')}" fill="${pal.slab.left}"${stroke}/>`;
    out += `<polygon points="${this.rim(SLAB_T, 64).map(P).join(' ')}" fill="${pal.slab.top}"${stroke}/>`;
    // towers
    const { f, h } = this.vals;
    const tops = { fund: this.H(f), hold: this.H(h) };
    const a = TW / 2;
    for (const id of ['fund', 'hold']) {
      const t = this.towerPos(id), x = t.x, z = t.z, top = tops[id];
      const capCol = id === 'hold' ? pal.holdCap : this.leader === 'fund' ? pal.win : this.leader === 'hold' ? pal.lose : pal.tower;
      out += quad(V(x - a, SLAB_T, z + a), V(x + a, SLAB_T, z + a), V(x + a, top, z + a), V(x - a, top, z + a), pal.tower.left);
      out += quad(V(x + a, SLAB_T, z + a), V(x + a, SLAB_T, z - a), V(x + a, top, z - a), V(x + a, top, z + a), pal.tower.right);
      const cb = top - CAP_H;
      out += quad(V(x - a, cb, z + a), V(x + a, cb, z + a), V(x + a, top, z + a), V(x - a, top, z + a), capCol.left);
      out += quad(V(x + a, cb, z + a), V(x + a, cb, z - a), V(x + a, top, z - a), V(x + a, top, z + a), capCol.right);
      out += quad(V(x - a, top, z + a), V(x + a, top, z + a), V(x + a, top, z - a), V(x - a, top, z - a), capCol.top);
    }
    this.svg.innerHTML = out;
  }
  dispose() { this.svg.remove(); }
}

/**
 * Create the towers in `container`. API: setTheme(name), layout(mode, pad, w, h), setDomain({lo, hi, start, step, max}),
 * setValues(fund, hold, frac), setView(yawDeg, pitchDeg), anchors(), render(), dispose().
 */
export function createTowers(container, options) {
  const opts = Object.assign({ webgl: true, theme: 'dark' }, options);
  const T = opts.webgl ? new GLTowers(container) : new SVGTowers(container);
  T.theme = opts.theme;
  return {
    get mode() { return T.mode; },
    get canvas() { return T.canvas || null; },
    get leader() { return T.leader; },
    get yaw() { return T.yaw; },
    get pitch() { return T.pitch; },
    setTheme(name) { if (name !== T.theme) { T.theme = name; if (T.mode) T.build(); } },
    layout(mode, pad, w, h) {
      const changed = T.setMode(mode);
      T.pad = pad;
      T.resize(w, h);
      if (changed || !T.towers || T.built !== T.mode + '|' + T.theme) T.build();
      T.fit();
    },
    setDomain(dom) { T.setDomain(dom); if (T.towers) { T.applyDomain(); T.apply(); } if (T.mode) T.fit(); },
    setValues(f, h, frac) {
      T.vals = { f, h }; T.frac = frac;
      if (T.towers) T.apply();
    },
    setStart() { /* the start level is drawn by the timeline strip now */ },
    setView(yaw, pitch) { T.setView(yaw, pitch || 0); if (T.towers && T.apply) T.apply(); },
    setBackdrop(b) { if (T.setBackdrop) T.setBackdrop(b); },
    setYaw(deg) { T.setView(deg, T.pitch); },
    anchors() { return T.mode && T.towers ? T.anchors() : null; },
    render() { T.render(); },
    dispose() { T.dispose(); },
  };
}
