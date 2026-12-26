// The hero object: two isometric clay towers on one rounded plinth. The fund tower stands on the left,
// buy-and-hold on the right; each tower's height is its equity at the scrubbed moment, measured from zero at the
// slab top (no cut axis: a 6% gap is drawn as a 6% gap). The fund tower is the one teal solid (the R09 accent),
// hold is porcelain clay, as their lines in the timeline. The gap itself carries the verdict colour: behind, a
// coral glass slice fills the fund tower up to hold's level (the value it is missing); ahead, the fund tower's
// own top above hold's level turns green. The value plaques under the plinth are HTML that app.js places at the
// screen points this module projects (anchors()).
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
const CAP_BV_D = 0.085; // tower top bevel (dark); the light theme uses 0.45x, as make_icons tightens bevels for Freestyle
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
  light: { key: new THREE.Vector3(-0.30, 0.62, 0.72).normalize(), amb: 0.6, sun: 1.9 / Math.PI, rim: 0.3 },
};
const PALETTES = {
  dark: {
    // R09: the fund tower in the one teal, hold in porcelain clay, the plinth a dark graphite slab so the towers stay
    // the subject; rim lines on key-facing bevels; the gap in a coral glass with a frosted top (hold's level)
    slab: '#343e40', tower: '#c2cdcf', fund: '#1c958b', fundRim: 0.7, lose: '#ff806d', glassA: 0.2, glassTop: 0.2, glassEdge: '#ff8a76',
    rim: '#ffffff', edge: '#e4f1f1', edgeA: 0.55, slabEdgeA: 0, hull: null, lineA: 0, linePx: 0, topLift: 0.2,
    win: '#35c48d', warm: '#ffc58f', hot: 0.5, grain: 0.7, ambCol: '#cfe0ff', keyCol: '#fff0dc', fundAmb: '#bfe9e3', soft: 0.32,
    near: 0.85, fres: 1.6, spec: 0.1, fall: 0.42, pool: 0.3, contactAO: 0.62, groove: 0.35, slabFall: 0.55, refl: 0.34, reflFade: 1.7,
    contact: 0.36, ground: 0.42, ao: 0.32, capBv: CAP_BV_D, slabBv: SLAB_BV_D,
  },
  light: {
    // R10: white clay lit mostly from above (outlines, not shading, carry the form), deep teal solids, thin
    // grey Freestyle-weight outlines (#97a2a4) on every silhouette and crease, a soft drop shadow under the slab
    // r20: the slab's walls fall off further and every outline is one step darker, so the white plinth keeps its
    // edge on the mint card; the hold tower is a cooler grey with a little more satin, less chalk
    slab: '#c6d2d5', tower: '#b3c1c8', fund: '#21908a', fundRim: 0, lose: '#ffbdb3', glassA: 0.24, glassTop: 0.2, glassEdge: '#d0544c',
    rim: '#ffffff', edge: '#ffffff', edgeA: 0.5, slabEdgeA: 0, hull: '#a9b6b9', lineA: 0, linePx: 0.6, topLift: 0.08, sideTint: '#97a7b0',
    win: '#2f8a62', warm: '#ffe2c4', soft: 0.62, hot: 0.4, grain: 0.4,
    fres: 0.5, spec: 0.2, fall: 0.3, pool: 0.08, contactAO: 0.7, groove: 0.3, slabFall: 0.42, refl: 0.42, reflFade: 1.9,
    contact: 0.34, ground: 0.46, ao: 0.24, capBv: CAP_BV_D, slabBv: SLAB_BV_D,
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
const TW = 0.98;         // tower footprint
const TR = 0.2;          // tower corner radius
const TOWER_H0 = 0.6;    // the tower mesh's own height before it is stretched (see STRETCH)
const TOWER_MIN = 0.3;   // the shortest a tower is drawn (its top bevel needs the room)
const SLAB_T = 0.22;     // plinth thickness
const H_MIN = 0;         // zero money stands at the slab top: heights are proportional to value
const H_SPAN = 3.4;      // tower height across the money domain
// a round plinth just big enough for the two towers: no empty corners, the same footprint from any turn
const LAYOUTS = {
  wide: { d: 0.84, R: 1.72, span: H_SPAN * 0.74 },
  stacked: { d: 0.84, R: 1.72, span: H_SPAN * 0.6 },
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
// Each tower is ONE mesh (a rounded block with a bevelled top), set to any height by sliding the vertices above
// uCut up by uStretch: the walls lengthen, the top bevel keeps its shape, and there is no cap, lid or seam.
const STRETCH = `
uniform float uCut, uStretch;
vec3 stretched() { vec3 p = position; if (p.y > uCut) p.y += uStretch; return p; }`;
const VS = STRETCH + `
varying vec3 vN; varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(stretched(), 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FS = `
uniform vec3 uAlb; uniform vec3 uRimCol; uniform vec3 uKey; uniform vec3 uSideTint; uniform vec3 uView; uniform vec3 uBack; uniform vec3 uWarm; uniform vec3 uAmbCol; uniform vec3 uKeyCol;
uniform float uAmb, uSun, uRim, uFloor, uAO, uShadow, uDiscR, uTopLift, uSideK, uTopY, uFall, uFres, uSpec, uPool, uContact, uGroove, uNear;
uniform vec3 uKeyPos; uniform vec3 uSplitAlb; uniform float uSplit; uniform vec2 uCenter; uniform float uSoft;
uniform float uHot, uGrain;
uniform vec4 uTw[2];   // per tower: x, z, height above the slab top, footprint half-size
varying vec3 vN; varying vec3 vW;
vec3 enc(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float sdRound(vec2 p, float a, float r) { vec2 q = abs(p) - vec2(a - r); return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h21(vec2(i, 7.0)), h21(vec2(i + 1.0, 7.0)), f); }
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
  // a tower ahead of hold: its own top above hold's level wears the verdict colour, with a fine lit seam at the level
  float above = step(uSplit, vW.y);
  vec3 alb0 = mix(uAlb, uSplitAlb, above);
  vec3 alb = mix(alb0, (alb0 + uRimCol) * 0.5, k);
  mul *= 1.0 + 0.5 * side * (1.0 - smoothstep(0.0, 0.01, abs(vW.y - uSplit)));
  // a cool cast on the walls (light theme), and the top face lifted above the lit wall, as in the R09 badge
  alb = mix(alb, alb * uSideTint, uSideK * side);
  float top = smoothstep(0.75, 0.98, n.y);
  // a cool sky fill and a warm key, so the lit and shaded faces differ in hue as well as value
  vec3 col = alb * (amb * uAmbCol + 0.9 * k + uSun * ndl * sunK * uKeyCol + uTopLift * top) * mul;
  // the warm back light: a narrow fresnel rim on the silhouettes turned toward it (the R05 gold edge), strongest up high
  float fr = pow(1.0 - clamp(dot(n, uView), 0.0, 1.0), 2.4);
  col += uWarm * uFres * fr * smoothstep(0.76, 0.92, dot(n, uBack)) * mix(0.3, 1.0, fall) * side;
  // a studio softbox reflected in each wall: a broad, soft vertical band a third of the way across the face, fading
  // toward the foot, so a wall reads as a satin surface with depth rather than a flat fill
  if (uSoft > 0.0 && side > 0.9) {
    vec3 tg = normalize(cross(vec3(0.0, 1.0, 0.0), n));
    float s = dot(vW.xz - uCenter, tg.xz) / 0.5;
    float band = exp(-pow((s + 0.3) / 0.3, 2.0)) * smoothstep(0.1, 1.0, fall) * max(dot(n, uKey), 0.25);
    col += uKeyCol * uSoft * band * alb;
    // brushed metal: fine vertical grain, and a warm lamp pooled near the top of the lit face that falls away down it
    col *= 1.0 + uGrain * (0.05 * (vn(s * 46.0) - 0.5) + 0.07 * (vn(s * 190.0 + 3.0) - 0.5) + 0.06 * (h21(floor(vec2(s * 210.0, vW.y * 150.0))) - 0.5));
    float dn = uTopY - vW.y;
    col += (alb * 0.75 + 0.25) * uWarm * uHot * max(dot(n, uKey), 0.12) * exp(-pow((s + 0.12) / 0.5, 2.0) - pow((dn - 0.5) / 1.0, 2.0));
  }
  // satin: a soft key highlight on the lit faces
  vec3 H = normalize(uKey + uView);
  col += uWarm * uSpec * pow(max(dot(n, H), 0.0), 36.0);
  gl_FragColor = vec4(enc(col), 1.0);
}`;
// The glossy slab: each tower drawn once more, mirrored in the slab plane, as a faint reflection. Orthographic, so a
// point moved along the view direction keeps its pixel: every mirrored vertex is slid up the view ray onto the slab
// plane, which gives it the plane's depth (the towers in front still hide it) and the point it reflects at (so the
// fragment can clip to the slab's top face and fade with the distance below the plane).
const RVS = STRETCH + `
uniform vec3 uView; uniform float uPlane;
varying vec3 vQ; varying float vD; varying vec3 vN;
void main() {
  vec4 w = modelMatrix * vec4(stretched(), 1.0);
  vD = uPlane - w.y;
  vec3 q = w.xyz + uView * (vD / max(uView.y, 1e-3));
  vQ = q;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * vec4(q + uView * 0.002, 1.0);
}`;
const RFS = `
uniform vec3 uCol; uniform float uK, uDiscR, uFade; uniform vec2 uMid; uniform vec3 uView;
varying vec3 vQ; varying float vD; varying vec3 vN;
vec3 enc(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  float r = length(vQ.xz);
  if (r > uDiscR || vD < -1e-3) discard;
  float a = uK * exp(-vD * uFade) * (1.0 - smoothstep(uDiscR - 0.22, uDiscR, r));
  // satin, not a mirror: the sides of the reflection are crisp at the tower's foot and blur out with the distance below it
  float s = abs(dot(vQ.xz - uMid, normalize(vec2(uView.z, -uView.x)))) / 0.61;
  float blur = mix(0.03, 1.0, smoothstep(0.0, 0.9, vD));
  a *= 1.0 - smoothstep(1.0 - blur, 1.0, s);
  float shade = 0.55 + 0.45 * clamp(abs(vN.z) * 0.6 + abs(vN.y) * 0.9, 0.0, 1.0);
  gl_FragColor = vec4(enc(uCol * shade), a);
}`;
function reflMat(hex, k, discR, fade, src) {
  return new THREE.ShaderMaterial({
    vertexShader: RVS, fragmentShader: RFS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uCol: { value: new THREE.Color(hex) }, uK: { value: k }, uDiscR: { value: discR }, uFade: { value: fade }, uMid: { value: new THREE.Vector2() },
      uView: { value: new THREE.Vector3(0, 1, 0) }, uPlane: { value: SLAB_T },
      // the reflected tower stretches with its tower: the same uniform objects
      uCut: src ? src.uniforms.uCut : { value: 1e3 }, uStretch: src ? src.uniforms.uStretch : { value: 0 } },
  });
}
// the R10 outline hull of a stretched tower: its back faces in the line colour, stretched with it
const HFS = 'uniform vec3 uColor; void main() { gl_FragColor = vec4(uColor, 1.0); }';
const HVS = STRETCH + '\nvoid main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(stretched(), 1.0); }';
// The gap glass: the value the fund is missing, drawn as a tinted glass slice from the fund's top to hold's level.
// Thin walls read by their fresnel; the top face (hold's level) and the top edge of each wall catch a bright line.
const GVS = `
varying vec3 vN; varying vec3 vW; varying vec3 vL;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz; vL = position;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const GFS = `
uniform vec3 uCol; uniform vec3 uEdgeCol; uniform vec3 uView; uniform float uA, uTopA, uY1, uHalf, uR, uBack;
varying vec3 vN; varying vec3 vW; varying vec3 vL;
vec3 enc(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float sdRound(vec2 p, float a, float r) { vec2 q = abs(p) - vec2(a - r); return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
void main() {
  vec3 n = normalize(vN);
  float fr = pow(1.0 - abs(dot(n, uView)), 1.6);
  float e;
  float a = uA * mix(1.0, 0.55, uBack) + 0.16 * fr;
  // r21: the gap is an empty volume, not a lid: the top face (hold's level) is clear glass with a crisp rim, so the
  // fund's own teal top reads below it and the missing value is seen as missing
  if (n.y > 0.9) { e = 1.0 - smoothstep(0.0, 0.03, -sdRound(vL.xz, uHalf, uR)); a = uTopA; }
  else {
    // the wall's top edge (hold's level) is a solid rim; the rounded vertical corners are dashed, a measuring mark
    float corner = smoothstep(uHalf - uR * 0.9, uHalf - uR * 0.15, min(abs(vL.x), abs(vL.z)));
    float dash = step(0.45, fract((uY1 - vW.y) * 22.0));
    e = max(1.0 - smoothstep(0.0, 0.014, uY1 - vW.y), 0.8 * corner * dash) * (1.0 - uBack);
  }
  vec3 c = mix(uCol, uEdgeCol, clamp(0.3 * fr + e, 0.0, 1.0));
  gl_FragColor = vec4(enc(c), clamp(a + 0.7 * e, 0.0, 0.96));
}`;
function glassMat(pal, back) {
  return new THREE.ShaderMaterial({
    vertexShader: GVS, fragmentShader: GFS, transparent: true, depthWrite: false, side: back ? THREE.BackSide : THREE.FrontSide,
    uniforms: { uCol: { value: new THREE.Color(pal.lose) }, uEdgeCol: { value: new THREE.Color(pal.glassEdge) }, uView: { value: new THREE.Vector3(0, 1, 0) },
      uA: { value: pal.glassA }, uTopA: { value: pal.glassTop }, uY1: { value: 1 }, uHalf: { value: TW / 2 }, uR: { value: TR }, uBack: { value: back ? 1 : 0 } },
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
      uCut: { value: 1e3 }, uStretch: { value: 0 },
      uSplit: { value: 1e3 }, uSplitAlb: { value: new THREE.Color(pal.win || '#ffffff') }, uCenter: { value: new THREE.Vector2() }, uSoft: { value: 0 }, uHot: { value: 0 }, uGrain: { value: pal.grain == null ? 1 : pal.grain },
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
    // centred in the padded box both ways (the towers are framed at the period's tallest value, so the replay never
    // leaves it): no band of empty room above the towers on a tall phone box
    const spare = Math.max(0, ah - (y1 - y0) / u);
    cam.left = cx - (pad.l + aw / 2) * u; cam.right = cam.left + w * u;
    cam.bottom = y0 - (pad.b + spare / 2) * u; cam.top = cam.bottom + h * u;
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
    // the gap, on the fund tower: its outside (left) silhouette edge from the lower top to the higher one
    let gap = null;
    if (leader) {
      const lo = Math.min(hf, hh), hi = Math.max(hf, hh);
      const eLo = this.edges('fund', lo), eHi = this.edges('fund', hi);
      gap = { lo: eLo[0], hi: eHi[0], dir: leader === 'fund' ? 'up' : 'down' };
    }
    return {
      leader, topF, topH, baseF, baseH, gap,
      footF: { x: baseF.x, y: under(baseF.x) }, footH: { x: baseH.x, y: under(baseH.x) },
      slab: { left, right, bottom, top },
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
  const d = Math.max(2, window.devicePixelRatio || 1); // a 1x screen draws at 2x and scales down: clean edges on the round plinth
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
    const u = mesh.material.uniforms;
    const mat = u && u.uCut
      ? new THREE.ShaderMaterial({ vertexShader: HVS, fragmentShader: HFS, side: THREE.BackSide,
        uniforms: { uColor: { value: new THREE.Color(pal.hull).convertLinearToSRGB() }, uCut: u.uCut, uStretch: u.uStretch } })
      : new THREE.MeshBasicMaterial({ color: pal.hull, side: THREE.BackSide });
    const h = new THREE.Mesh(mesh.geometry, mat);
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
    this.slabMat = mk(pal.slab, 1.3, { uShadow: 1, uDiscR: L.R - SBV * 0.5, uPool: pal.pool, uContact: pal.contactAO, uGroove: pal.groove,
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
    const cs = shadowPlane(D * 1.12, blurTexture(0.9, 0.9, 0.45, 0.025), lightTheme ? 0.16 : 0.6, -1);
    cs.position.set(0, -0.001, 0);
    root.add(cs);
    if (lightTheme) gs.rotation.z = BASE_YAW * DEG;
    gs.position.set((lightTheme ? 0.14 : 0.22) * FWD.x - (lightTheme ? 0 : 0.18) * RIGHT.x, -0.002, (lightTheme ? 0.14 : 0.22) * FWD.z - (lightTheme ? 0 : 0.18) * RIGHT.z);
    root.add(gs);
    if (pal.slabEdgeA) {
      // R10 outlines the slab's silhouette (the hull); the crease line round the top face is left out: drawn behind
      // the towers it read as a stray ellipse, and the bevel's shading already marks that edge.
      // The crease at the foot of the side band, where the lower bevel turns under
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
      const walls = { uFloor: SLAB_T, uFall: pal.fall, uFres: pal.fres * (id === 'fund' ? 0.35 : 1), uCenter: new THREE.Vector2(p.x, p.z), uSoft: pal.soft || 0, uHot: pal.hot || 0 };
      const own = id === 'fund' ? pal.fund : pal.tower;
      const tint = id === 'fund' && pal.fundAmb ? { uAmbCol: new THREE.Color(pal.fundAmb) } : {};
      // one mesh: a rounded block TOWER_H0 tall with a bevelled top; its lower bevel sits under the slab top, hidden
      const mat = mk(own, id === 'fund' ? pal.fundRim : 1, { ...walls, ...tint, uAO: pal.ao, uCut: TOWER_H0 - CBV - 0.02 });
      const geo = block(TW, TW, TOWER_H0 + CBV, TR, CBV, 12);
      geo.translate(0, -CBV, 0);
      const mesh = new THREE.Mesh(geo, mat);
      // the top face's edge: the R10 outline (light); dark draws no line, the shader rim carries the edge
      const capLine = this.line(rrLoop(TW - 2 * CBV, TW - 2 * CBV, Math.max(0.01, TR - CBV), 0.002, 6), pal.edge, pal.edgeA);
      capLine.visible = pal.edgeA > 0;
      g.add(contact, mesh, capLine);
      this.addHull(mesh, 'xz');
      if (pal.lineA) {
        // R10 line art: the foot where the tower meets the slab (a crease Freestyle draws); the rounded
        // vertical corners are smooth, so like the GT they get no line, only the silhouette
        g.add(this.line(rrLoop(TW, TW, TR, 0.004, 6), pal.edge, pal.lineA));
      }
      root.add(g);
      // its reflection in the slab: the same mesh mirrored in the slab plane (see RVS)
      let refl = null;
      if (pal.refl) {
        const rg = new THREE.Group();
        rg.position.set(p.x, SLAB_T, p.z);
        rg.scale.y = -1;
        const rb = new THREE.Mesh(geo, reflMat(own, pal.refl, L.R - SBV * 1.5, pal.reflFade, mat));
        rb.material.uniforms.uMid.value.set(p.x, p.z);
        rb.renderOrder = 0.5;
        rg.add(rb);
        root.add(rg);
        this.refls.push(rb.material);
        refl = { rb };
      }
      this.towers[id] = { g, mesh, mat, capLine, contact, refl };
    }
    // the gap glass on the fund tower: inner walls first, then the outer ones, then (light) its R10 outlines
    const gg = new THREE.Group();
    const fp = this.towerPos('fund');
    gg.position.set(fp.x, SLAB_T, fp.z);
    const ggeo = block(TW, TW, 1, TR, 0, 12);
    const gBack = new THREE.Mesh(ggeo, glassMat(pal, true)), gFront = new THREE.Mesh(ggeo, glassMat(pal, false));
    gBack.renderOrder = 3; gFront.renderOrder = 4;
    const gLines = new THREE.Group();
    if (pal.lineA) {
      gLines.add(this.line(rrLoop(TW + 0.004, TW + 0.004, TR, 0, 8), pal.glassEdge, 0.9));
      const bottom = this.line(rrLoop(TW + 0.006, TW + 0.006, TR, 0, 8), pal.glassEdge, 0.55);
      bottom.name = 'bottom';
      gLines.add(bottom);
    }
    gg.add(gBack, gFront, gLines);
    gg.visible = false;
    root.add(gg);
    this.glass = { g: gg, back: gBack, front: gFront, lines: gLines, mats: [gBack.material, gFront.material] };
    // the glass is hidden until the fund trails: compile its two programs now, off the main thread where the driver
    // can (KHR_parallel_shader_compile), so its first appearance mid-replay never stalls a frame
    gg.visible = true;
    try { const p = this.renderer.compileAsync(gg, this.camera, this.scene); if (p && p.catch) p.catch(() => {}); } catch (e) { /* compiled lazily instead */ }
    gg.visible = false;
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
    if (this.glass) for (const m of this.glass.mats) m.uniforms.uView.value.copy(v);
  }
  apply() {
    if (!this.towers) return;
    this.viewUniforms();
    const pal = this.pal, { f, h } = this.vals;
    const tops = { fund: this.H(f), hold: this.H(h) };
    const leader = (this.leader = this.computeLeader(f, h));
    for (const [id, t] of Object.entries(this.towers)) {
      const top = Math.max(TOWER_MIN, tops[id] - SLAB_T);
      // the one mesh stretched to its height (the reflection and the outline hull share these uniforms)
      t.mat.uniforms.uStretch.value = top - TOWER_H0;
      t.capLine.position.y = top;
      // one clay per tower, as its line in the timeline: the fund in teal, hold in porcelain. A fund ahead of hold
      // turns green above hold's level (the shader's split), so the lead is drawn at its true height
      t.mat.uniforms.uSplit.value = id === 'fund' && leader === 'fund' ? tops.hold : 1e3;
      t.mat.uniforms.uSplitAlb.value.set(pal.win);
      // the wall falloff runs from the slab to this tower's own top
      t.mat.uniforms.uTopY.value = tops[id];
    }
    // the gap glass: from the fund's top up to hold's level, only while the fund trails
    if (this.glass) {
      const gh = tops.hold - tops.fund, G = this.glass;
      G.g.visible = leader === 'hold' && gh > 0.004;
      if (G.g.visible) {
        G.back.scale.y = G.front.scale.y = gh;
        G.g.position.y = tops.fund + 0.006; // clear of the tower's own top, so the two faces never fight
        for (const m of G.mats) m.uniforms.uY1.value = tops.hold;
        for (const l of G.lines.children) l.position.y = l.name === 'bottom' ? 0.002 : gh;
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
    this.pal = { ...P, rig, slab: tones(P.slab, rig), tower: tones(P.tower, rig), fund: tones(P.fund, rig), win: tones(P.win, rig), lose: tones(P.lose, rig) };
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
    // a box from y0 to y1 on a tower: its two visible walls and its top
    const box = (x, z, y0, y1, c, extra) => quad(V(x - a, y0, z + a), V(x + a, y0, z + a), V(x + a, y1, z + a), V(x - a, y1, z + a), c.left, extra) +
      quad(V(x + a, y0, z + a), V(x + a, y0, z - a), V(x + a, y1, z - a), V(x + a, y1, z + a), c.right, extra) +
      quad(V(x - a, y1, z + a), V(x + a, y1, z + a), V(x + a, y1, z - a), V(x - a, y1, z - a), c.top, extra);
    for (const id of ['fund', 'hold']) {
      const t = this.towerPos(id), top = tops[id];
      const own = id === 'fund' ? pal.fund : pal.tower;
      if (id === 'fund' && this.leader === 'fund') out += box(t.x, t.z, SLAB_T, tops.hold, own) + box(t.x, t.z, tops.hold, top, pal.win);
      else out += box(t.x, t.z, SLAB_T, top, own);
      // the gap glass: the fund's missing value up to hold's level, a translucent slice with a crisp outline
      if (id === 'fund' && this.leader === 'hold') out += box(t.x, t.z, top, tops.hold, pal.lose, ` fill-opacity="0.32" stroke="${pal.glassEdge}" stroke-width="1" stroke-linejoin="round"`);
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
