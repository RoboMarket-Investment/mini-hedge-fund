// The columns of the Strategies section, in the hero's material language. Every height is a
// number passed in; HTML labels and Blender stills sit at the same projected pixels. One offscreen WebGL renderer
// draws them and the result is copied to the section's own 2D canvas, so nothing renders while nothing
// changes. Without WebGL the same boxes are drawn as flat faces on that 2D canvas.
import * as THREE from './vendor/three.module.min.js';

const YAW = 48 * Math.PI / 180, ELEV = 35.264 * Math.PI / 180;
const cosE = Math.cos(ELEV), sinE = Math.sin(ELEV);
const RIGHT = [Math.cos(YAW), 0, -Math.sin(YAW)];
const VIEW = [Math.sin(YAW) * cosE, sinE, Math.cos(YAW) * cosE];
const RADIUS = 0.2;

/** The half width of a unit column on screen, and the half height of its top face, in world units. */
const reachOf = (dx, dy) => {
  const k = 0.5 - RADIUS;
  let m = 0;
  for (const [x, z] of [[k, k], [k, -k], [-k, k], [-k, -k]]) m = Math.max(m, x * dx + z * dy);
  return m + RADIUS * Math.hypot(dx, dy);
};
export const HALF_W = reachOf(RIGHT[0], RIGHT[2]);
export const HALF_D = reachOf(Math.sin(YAW), Math.cos(YAW)) * sinE;
/** Screen pixels of one world unit of height, at `ppu` pixels per unit. */
export const upPx = (ppu) => ppu * cosE;

const roundRect = (w, r) => {
  const s = new THREE.Shape(), a = -w / 2, b = w / 2;
  s.moveTo(a + r, a); s.lineTo(b - r, a); s.absarc(b - r, a + r, r, -Math.PI / 2, 0);
  s.lineTo(b, b - r); s.absarc(b - r, b - r, r, 0, Math.PI / 2);
  s.lineTo(a + r, b); s.absarc(a + r, b - r, r, Math.PI / 2, Math.PI);
  s.lineTo(a, a + r); s.absarc(a + r, a + r, r, Math.PI, Math.PI * 1.5);
  return s;
};
/** Area-weighted normals, smooth across the bevels and round corners, flat on the faces. */
function smooth(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, n = p.count, faces = [], at = new Map();
  const v = (i) => new THREE.Vector3().fromBufferAttribute(p, i);
  for (let i = 0; i < n; i += 3) { const a = v(i), b = v(i + 1), c = v(i + 2), x = c.sub(b).cross(a.sub(b)); faces.push(x, x, x); }
  for (let i = 0; i < n; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((q) => Math.round(q * 1e4)).join();
    if (!at.has(key)) at.set(key, []);
    at.get(key).push(i);
  }
  const out = new Float32Array(n * 3), unit = faces.map((f) => f.clone().normalize()), limit = Math.cos(50 * Math.PI / 180);
  for (const list of at.values()) for (const i of list) {
    const s = new THREE.Vector3();
    for (const j of list) if (unit[i].dot(unit[j]) >= limit) s.add(faces[j]);
    s.normalize();
    out.set([s.x, s.y, s.z], i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return g;
}
const blocks = {};
/** A rounded block one unit tall; the vertex shader moves its upper half to the height asked for. */
function block(size, bevel) {
  const key = size + ':' + bevel;
  if (!blocks[key]) {
    const g = new THREE.ExtrudeGeometry(roundRect(size - 2 * bevel, Math.max(0.01, RADIUS * size - bevel)),
      { depth: 1 - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 5, curveSegments: 14 });
    g.rotateX(-Math.PI / 2); g.translate(0, bevel, 0);
    blocks[key] = smooth(g);
  }
  return blocks[key];
}
let rimGeo = null;
function rim() {
  if (!rimGeo) {
    const pts = roundRect(1, RADIUS).getPoints(10).map((q) => new THREE.Vector3(q.x, 0, -q.y));
    pts.pop();
    rimGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.02), 260, 0.0095, 6, true);
  }
  return rimGeo;
}

const VS = `uniform float uH,uS;varying vec3 vN,vW,vL;
void main(){vec3 p=position;if(p.y>.5)p.y+=uH-1.;p.y*=uS;vec4 w=modelMatrix*vec4(p,1.);vW=w.xyz;vL=p;vN=normalize(normal);gl_Position=projectionMatrix*viewMatrix*w;}`;
const FS = `varying vec3 vN,vW,vL;uniform vec3 uAlb,uKey,uView,uRight;uniform float uAmb,uSun,uLift,uFall,uSoft,uLo,uHi,uFade,uGlow,uHot,uA;
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h21(vec2(i,7.)),h21(vec2(i+1.,7.)),f);}
vec3 enc(vec3 c){c=max(c,0.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}
void main(){
  vec3 n=normalize(vN);float side=1.-abs(n.y);
  float fall=mix(1.,mix(1.-uFall,1.,clamp((vW.y-uLo)/max(uHi-uLo,.01),0.,1.)),side);
  float nd=max(dot(n,uKey),0.);
  vec3 c=uAlb*(uAmb*fall*vec3(.86,.93,1.)+uSun*nd*fall*vec3(1.,.96,.9)+uLift*smoothstep(.75,.98,n.y));
  vec3 tg=normalize(cross(vec3(0.,1.,0.),n+vec3(1e-4)));
  float s=dot(vL.xz,tg.xz)/.5;
  c+=uAlb*uSoft*exp(-pow((s+.2)/.34,2.))*fall*step(.9,side)*max(nd,.3);
  // brushed metal: fine vertical grain, and a warm lamp pooled near the top of the lit face that falls away down it
  float wall=step(.9,side),y=vW.y;
  c*=1.+wall*(.05*(vn(s*46.)-.5)+.07*(vn(s*190.+3.)-.5))+.06*(h21(floor(vec2(s*210.,y*150.)))-.5);
  float top=uHi-y;
  c+=(uAlb*.75+.25)*vec3(1.,.9,.74)*uHot*wall*max(nd,.12)*exp(-pow((s+.12)/.5,2.)-pow((top-.5)/1.,2.));
  float m=max(abs(n.x),max(abs(n.y),abs(n.z)));
  c+=.28*uAlb*smoothstep(.03,.3,1.-m)*smoothstep(.1,.4,n.y);
  c*=1.+uGlow;
  float a=1.;
  if(uFade>0.)a=smoothstep(uLo+uFade*.4,uLo+uFade*1.15,vW.y);
  gl_FragColor=vec4(enc(c),a*uA);
}`;
const GLASS_FS = `varying vec3 vN,vW,vL;uniform vec3 uCol,uView;uniform float uA,uLo,uHi;
void main(){vec3 n=normalize(vN);float f=pow(1.-abs(dot(n,uView)),1.6);float t=clamp((vW.y-uLo)/max(uHi-uLo,.01),0.,1.);
// clear glass: the walls thicken toward the foot, the round corners catch a light line, a soft window slants down the lit wall
float wall=step(.9,1.-abs(n.y)),c=min(abs(n.x),abs(n.z));
float corner=wall*smoothstep(.45,.7,c);
vec3 tg=normalize(cross(vec3(0.,1.,0.),n+vec3(1e-4)));float s=dot(vL.xz,tg.xz)/.5;
float pane=wall*step(.8,n.z)*smoothstep(.09,.0,abs(s+.42+.16*t)-.1)*(.35+.65*t);
vec3 col=mix(uCol,vec3(1.),clamp(.5*corner+.55*pane,0.,.75));
gl_FragColor=vec4(col,uA*(.62+1.1*f+.55*(1.-t)*wall)+.16*corner+.1*pane);}`;
const RIG = {
  dark: { amb: 0.42, sun: 0.66, lift: 0.2, fall: 0.4, soft: 0.3, hot: 0.5, key: [-0.3, 0.43, 0.85] },
  light: { amb: 0.52, sun: 0.6, lift: 0.1, fall: 0.36, soft: 0.42, hot: 0.4, key: [-0.3, 0.62, 0.72] },
};
const U = (value) => ({ value });
const flatColor = (hex) => new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);

/** Set false when the browser has no WebGL: the flat drawing is used from the start. */
export const config = { webgl: true };
let renderer = null, rendererTried = false, scene = null, camera = null, size = [0, 0, 0];
const pool = { clay: [], glass: [], rim: [] };
function start() {
  if (rendererTried || !config.webgl) return renderer;
  rendererTried = true;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0); // set here: the very first clear would otherwise be opaque
    scene = new THREE.Scene();
    camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  } catch (e) { renderer = null; }
  return renderer;
}
function mesh(kind, k) {
  const list = pool[kind];
  if (!list[k]) {
    let mat;
    if (kind === 'clay') mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, transparent: true, uniforms: {
      uH: U(1), uS: U(1), uAlb: U(new THREE.Color()), uKey: U(new THREE.Vector3()), uView: U(new THREE.Vector3(...VIEW)), uRight: U(new THREE.Vector3(...RIGHT)),
      uAmb: U(0), uSun: U(0), uLift: U(0), uFall: U(0), uSoft: U(0), uLo: U(0), uHi: U(1), uFade: U(0), uGlow: U(0), uHot: U(0), uA: U(1) } });
    else if (kind === 'glass') mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: GLASS_FS, transparent: true, depthWrite: false, uniforms: {
      uH: U(1), uS: U(1), uCol: U(new THREE.Color()), uView: U(new THREE.Vector3(...VIEW)), uA: U(0), uLo: U(0), uHi: U(1) } });
    else mat = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false });
    const m = new THREE.Mesh(rim(), mat);
    m.frustumCulled = false;
    scene.add(m);
    list[k] = m;
  }
  list[k].visible = true;
  return list[k];
}
/** Heights under the two bevels are squashed as a whole, so a very small bar stays a clean tile. */
function setHeight(m, h, bevel) {
  const least = 2 * bevel + 0.02, sq = h < least ? Math.max(h, 1e-3) / least : 1;
  m.material.uniforms.uH.value = Math.max(h, least);
  m.material.uniforms.uS.value = sq;
}

/**
 * Draw one section. spec: { w, h, ppu, ox, oy, light, items }. World origin lands at pixel (ox, oy). Items:
 *   { kind: 'clay', x, lo, hi, color, size, bevel, glow, fall, fade }  a solid from height lo to hi (fade: its foot dissolves over this height; alpha: a faint one, the reflection in the floor)
 *   { kind: 'glass', x, lo, hi, color, alpha }                         an empty volume with one crisp rim at its top
 *   { kind: 'shadow', x, y, alpha }                                    a contact shadow on the floor
 * x is in pixels from the origin; heights are in pixels, up is positive.
 */
export function drawColumns(canvas, spec) {
  const dpr = Math.min(3, Math.max(1.5, devicePixelRatio || 1)), W = Math.round(spec.w * dpr), H = Math.round(spec.h * dpr);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, spec.w, spec.h);
  for (const it of spec.items) if (it.kind === 'shadow') shadow(g, spec, it);
  const r = start();
  if (!r || r.getContext().isContextLost()) { flat(g, spec); return; }
  if (size[0] < spec.w || size[1] < spec.h || size[2] !== dpr) {
    size = [Math.max(size[0], spec.w), Math.max(size[1], spec.h), dpr];
    r.setPixelRatio(dpr);
    r.setSize(size[0], size[1], false);
  }
  const rig = RIG[spec.light ? 'light' : 'dark'], unit = 1 / upPx(spec.ppu);
  for (const list of Object.values(pool)) for (const m of list) m.visible = false;
  const used = { clay: 0, glass: 0, rim: 0 };
  const put = (m, x, y) => m.position.set(RIGHT[0] * x / spec.ppu, y * unit, RIGHT[2] * x / spec.ppu);
  for (const it of spec.items) {
    if (it.kind === 'clay') {
      const bevel = it.bevel || 0.06, m = mesh('clay', used.clay++), u = m.material.uniforms, h = (it.hi - it.lo) * unit;
      m.geometry = block(it.size || 1, bevel);
      setHeight(m, h, bevel);
      put(m, it.x, it.lo);
      m.renderOrder = it.alpha == null ? 0 : -1;
      u.uAlb.value.set(it.color); u.uKey.value.set(...rig.key).normalize();
      u.uAmb.value = rig.amb; u.uSun.value = rig.sun; u.uLift.value = rig.lift; u.uSoft.value = rig.soft;
      u.uFall.value = it.fall == null ? rig.fall : it.fall; u.uLo.value = it.lo * unit; u.uHi.value = it.hi * unit;
      u.uGlow.value = it.glow || 0; u.uFade.value = (it.fade || 0) * unit; u.uHot.value = it.alpha == null ? rig.hot : 0; u.uA.value = it.alpha == null ? 1 : it.alpha;
    } else if (it.kind === 'glass' && it.hi - it.lo > 0.5) {
      for (const back of [true, false]) {
        const m = mesh('glass', used.glass++), u = m.material.uniforms;
        m.geometry = block(1, 0.02);
        setHeight(m, (it.hi - it.lo) * unit, 0.02);
        put(m, it.x, it.lo);
        m.material.side = back ? THREE.BackSide : THREE.FrontSide;
        m.renderOrder = back ? 2 : 4;
        u.uCol.value.copy(flatColor(it.color)); u.uA.value = it.alpha * (back ? 0.8 : 1);
        u.uLo.value = it.lo * unit; u.uHi.value = it.hi * unit;
      }
      const m = mesh('rim', used.rim++);
      put(m, it.x, it.hi);
      m.renderOrder = 5;
      m.material.color.copy(flatColor(it.rim || it.color));
    }
  }
  camera.left = -spec.ox / spec.ppu; camera.right = (spec.w - spec.ox) / spec.ppu;
  camera.top = spec.oy / spec.ppu; camera.bottom = -(spec.h - spec.oy) / spec.ppu;
  camera.position.set(...VIEW).multiplyScalar(60);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  r.setViewport(0, 0, spec.w, spec.h);
  r.clear();
  r.render(scene, camera);
  const el = r.domElement, sh = Math.min(el.height, H), sw = Math.min(el.width, W);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(el, 0, el.height - sh, sw, sh, 0, 0, sw, sh);
}

function shadow(g, spec, it) {
  const rx = HALF_W * spec.ppu * 1.22, ry = HALF_D * spec.ppu * 1.3;
  g.save();
  g.translate(spec.ox + it.x, spec.oy - it.y);
  g.scale(1, ry / rx);
  const gr = g.createRadialGradient(0, 0, rx * 0.45, 0, 0, rx);
  gr.addColorStop(0, `rgba(${spec.light ? '20,50,50' : '0,0,0'},${it.alpha})`);
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(-rx, -rx, 2 * rx, 2 * rx);
  g.restore();
}
/** The same boxes without WebGL: two side faces and a top face each. */
function flat(g, spec) {
  const tone = (hex, k) => { const c = new THREE.Color(hex); const f = (v) => Math.round(255 * Math.min(1, Math.max(0, v * k))); const s = c.getRGB({}, THREE.SRGBColorSpace); return `rgb(${f(s.r)},${f(s.g)},${f(s.b)})`; };
  for (const it of spec.items) {
    if (it.kind !== 'clay' && it.kind !== 'glass') continue;
    const k = it.size || 1, hw = HALF_W * spec.ppu * k, hd = HALF_D * spec.ppu * k, x = spec.ox + it.x, top = spec.oy - it.hi, lo = spec.oy - it.lo;
    const face = (pts, fill) => { g.beginPath(); pts.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b))); g.closePath(); g.fillStyle = fill; g.fill(); };
    const cap = [[x - hw, top], [x, top - hd], [x + hw, top], [x, top + hd]];
    g.save();
    if (it.kind === 'glass') {
      if (it.hi - it.lo > 0.5) {
        g.globalAlpha = 0.16;
        face([[x - hw, top], [x, top - hd], [x + hw, top], [x + hw, lo], [x, lo + hd], [x - hw, lo]], it.color);
        g.globalAlpha = 1; g.strokeStyle = it.rim || it.color; g.lineWidth = 2; g.lineJoin = 'round';
        g.beginPath(); cap.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b))); g.closePath(); g.stroke();
      }
    } else {
      const lit = 1 + (it.glow || 0);
      if (it.alpha != null) g.globalAlpha = it.alpha;
      // the foot dissolves here too: the wall colours run to clear over the fade
      const wall = (k) => {
        if (!it.fade) return tone(it.color, k * lit);
        const gr = g.createLinearGradient(0, lo - it.fade, 0, lo), t = tone(it.color, k * lit);
        gr.addColorStop(0, t); gr.addColorStop(1, t.replace('rgb(', 'rgba(').replace(')', ',0)'));
        return gr;
      };
      face([[x - hw, top], [x, top + hd], [x, lo + hd], [x - hw, lo]], wall(0.86));
      face([[x + hw, top], [x, top + hd], [x, lo + hd], [x + hw, lo]], wall(0.62));
      face(cap, tone(it.color, 1.08 * lit));
    }
    g.restore();
  }
}
