// look.js — liquid chrome material, studio light rig (environment), post FX, sparkles.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// ---------- material presets ----------
// film = thin-film thickness in nanometres; ior = index of refraction
export const LOOKS = {
  mercury: { name: 'Mercury', glass: 0, tint: '#ffffff', roughness: 0.06, holo: 0.0, film: 420, filmIor: 1.35, ior: 1.5, dispersion: 0, thickness: 0.6, env: 1.0, clearcoat: 0.3 },
  holo: { name: 'Holo', glass: 0, tint: '#f4f2ff', roughness: 0.07, holo: 1.0, film: 780, filmIor: 1.9, ior: 1.5, dispersion: 0, thickness: 0.6, env: 1.05, clearcoat: 0.3 },
  oil: { name: 'Oil Slick', glass: 0, tint: '#6d7184', roughness: 0.09, holo: 1.0, film: 980, filmIor: 1.85, ior: 1.5, dispersion: 0, thickness: 0.6, env: 1.15, clearcoat: 0.5 },
  rose: { name: 'Rose Chrome', glass: 0, tint: '#ffc2dc', roughness: 0.07, holo: 0.35, film: 520, filmIor: 1.4, ior: 1.5, dispersion: 0, thickness: 0.6, env: 1.0, clearcoat: 0.3 },
  gold: { name: 'Molten Gold', glass: 0, tint: '#ffcf86', roughness: 0.1, holo: 0.12, film: 320, filmIor: 1.3, ior: 1.5, dispersion: 0, thickness: 0.6, env: 1.0, clearcoat: 0.2 },
  black: { name: 'Black Chrome', glass: 0, tint: '#30303c', roughness: 0.05, holo: 0.25, film: 700, filmIor: 1.5, ior: 1.5, dispersion: 0, thickness: 0.6, env: 1.3, clearcoat: 1.0 },
  bubble: { name: 'Bubblegum Glass', glass: 0.72, tint: '#ff9ade', roughness: 0.03, holo: 0.55, film: 380, filmIor: 1.45, ior: 1.45, dispersion: 0.8, thickness: 0.45, env: 1.4, clearcoat: 1.0 },
  prism: { name: 'Ice Prism', glass: 0.8, tint: '#e4f6ff', roughness: 0.015, holo: 0.2, film: 450, filmIor: 1.4, ior: 1.9, dispersion: 3.0, thickness: 1.1, env: 1.3, clearcoat: 1.0 },
};

// CSS swatches for preset chips (approximate the look at a glance)
export const LOOK_SWATCH = {
  mercury: 'radial-gradient(circle at 35% 30%, #fff 0 14%, #cfd2dc 30%, #5d6070 62%, #e9eaf2 82%, #8a8d99 100%)',
  holo: 'radial-gradient(circle at 35% 30%, #fff 0 12%, #9fe9ff 30%, #b07cff 52%, #ff9a6a 72%, #7cf2c8 100%)',
  oil: 'radial-gradient(circle at 35% 30%, #e8e2ff 0 10%, #3a2f6b 34%, #1d6b72 56%, #b0602f 76%, #2b1f4d 100%)',
  rose: 'radial-gradient(circle at 35% 30%, #fff 0 12%, #ffc6e0 32%, #8a4c66 62%, #ffe1ee 84%, #b77894 100%)',
  gold: 'radial-gradient(circle at 35% 30%, #fff6dc 0 12%, #ffcf6e 32%, #7a4b12 62%, #ffe3a3 84%, #a26a1f 100%)',
  black: 'radial-gradient(circle at 35% 30%, #e6e6f0 0 8%, #4a4a58 26%, #0b0b10 60%, #6a6a7c 84%, #15151c 100%)',
  bubble: 'radial-gradient(circle at 35% 30%, #fff 0 12%, #ffb6e6 30%, rgba(255,120,210,.55) 60%, #ffd8f2 86%, #ff7fcf 100%)',
  prism: 'radial-gradient(circle at 35% 30%, #fff 0 12%, #d9f4ff 30%, rgba(160,220,255,.4) 56%, #ffd6a8 72%, #b7a6ff 88%, #9ff 100%)',
};

// ---------- GLSL: 3D simplex noise (Ashima Arts / Stefan Gustavson, MIT) ----------
const SNOISE = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+10.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0); const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.0-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0; vec4 s1=floor(b1)*2.0+1.0; vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.5-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0); m=m*m;
  return 105.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const FLOW_HEAD = /* glsl */ `
uniform float uTime; uniform float uFlowAmp; uniform float uFlowFreq; uniform float uFlowSpeed;
${SNOISE}
float flowField(vec3 p){
  vec3 q = p * uFlowFreq + vec3(0.0, uTime * uFlowSpeed * 0.6, uTime * uFlowSpeed);
  return snoise(q) * 0.72 + snoise(q * 2.13 + 7.31) * 0.28;
}
`;

const FLOW_NORMAL = /* glsl */ `
#include <beginnormal_vertex>
vec3 flowOffset = vec3(0.0);
if (uFlowAmp > 0.00001) {
  vec3 nrm = normalize(objectNormal);
  vec3 helper = abs(nrm.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 t1 = normalize(cross(nrm, helper));
  vec3 t2 = cross(nrm, t1);
  float e = 0.012;
  float f0 = flowField(position);
  float f1 = flowField(position + t1 * e);
  float f2 = flowField(position + t2 * e);
  vec3 p0 = position + nrm * uFlowAmp * f0;
  vec3 p1 = position + t1 * e + nrm * uFlowAmp * f1;
  vec3 p2 = position + t2 * e + nrm * uFlowAmp * f2;
  vec3 nn = normalize(cross(p1 - p0, p2 - p0));
  if (dot(nn, nrm) < 0.0) nn = -nn;
  objectNormal = nn;
  flowOffset = nrm * uFlowAmp * f0;
}
`;

// Image layers: mix the layer tint toward the picture instead of multiplying, so 100% shows the
// image's own colors whatever the material preset's tint is.
const MAP_MIX = /* glsl */ `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  diffuseColor.rgb = mix( diffuseColor.rgb, sampledDiffuseColor.rgb, uImageMix );
#endif
`;

export function createLiquidMaterial() {
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 1, roughness: 0.08 });
  mat.userData.uniforms = {
    uTime: { value: 0 },
    uFlowAmp: { value: 0 },
    uFlowFreq: { value: 2.2 },
    uFlowSpeed: { value: 0.3 },
    uImageMix: { value: 0 },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, mat.userData.uniforms);
    shader.vertexShader = FLOW_HEAD + shader.vertexShader
      .replace('#include <beginnormal_vertex>', FLOW_NORMAL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += flowOffset;');
    shader.fragmentShader = 'uniform float uImageMix;\n' + shader.fragmentShader.replace('#include <map_fragment>', MAP_MIX);
  };
  mat.customProgramCacheKey = () => 'liquid-flow-2';
  return mat;
}

export function applyLook(mat, look) {
  mat.color.set(look.tint);
  mat.metalness = 1 - look.glass;
  mat.roughness = look.roughness;
  mat.transmission = look.glass;
  mat.thickness = look.thickness;
  mat.ior = look.ior;
  mat.dispersion = look.glass > 0 ? look.dispersion : 0;
  mat.iridescence = look.holo;
  mat.iridescenceIOR = look.filmIor;
  mat.iridescenceThicknessRange = [100, look.film];
  mat.clearcoat = look.clearcoat;
  mat.clearcoatRoughness = 0.03;
  mat.envMapIntensity = look.env;
  mat.attenuationColor.set(look.tint);
  mat.attenuationDistance = look.glass > 0 ? 0.9 : Infinity;
  mat.specularIntensity = 1;
  // a tinted grazing sheen keeps glass colourful on dark backgrounds
  mat.sheen = look.glass > 0.01 ? 0.8 * look.glass : 0;
  mat.sheenColor.set(look.tint);
  mat.sheenRoughness = 0.3;
}

// Image colors on top of applyLook(). I = layer image settings: colors (0..1) mixes the tint toward
// the picture; chrome goes from candy paint under a clear coat (0) to metal tinted by the image (1).
// Droplets (isDrop) take the image's accent color instead of the texture.
const _accent = new THREE.Color();
export function applyImageLook(mat, look, I, tex, accent, isDrop = false) {
  const k = tex || accent ? I.colors : 0;
  if (isDrop) {
    if (k > 0) mat.color.set(look.tint).lerp(_accent.set(accent), k);
  } else {
    const map = k > 0 ? tex : null;
    if (mat.map !== map) { mat.map = map; mat.needsUpdate = true; }
    mat.userData.uniforms.uImageMix.value = k;
  }
  mat.metalness = (1 - look.glass) * (1 - k * (1 - I.chrome));
  mat.clearcoat = Math.max(look.clearcoat, k * (1 - I.chrome));
}

export function applyFlow(mat, liq) {
  const u = mat.userData.uniforms;
  u.uFlowAmp.value = liq.flow * 0.024;
  u.uFlowSpeed.value = liq.flowSpeed;
  u.uFlowFreq.value = 1.6 + liq.wobbleScale * 0.5;
}

// ---------- environment light rig ----------
export const ENV_PRESETS = {
  neon: { name: 'Neon Rim', sky: '#c9ccdb', horizon: '#3b3c4c', ground: '#050508', line: '#ffffff', lineI: 2.2, key: '#ffffff', keyI: 5, stripI: 3, rimA: '#ff3fd0', rimAI: 6, rimB: '#3fd8ff', rimBI: 5.5, floor: '#7a5cff', floorI: 0, prismI: 0 },
  studio: { name: 'Studio', sky: '#f3f3f7', horizon: '#9a9ca8', ground: '#2b2521', line: '#ffffff', lineI: 1.6, key: '#ffffff', keyI: 4, stripI: 2.4, rimA: '#ffffff', rimAI: 1.5, rimB: '#e6ecff', rimBI: 1.5, floor: '#ffc39e', floorI: 3.2, prismI: 0 },
  prism: { name: 'Prism', sky: '#b4bfff', horizon: '#2c2346', ground: '#07060c', line: '#d9e2ff', lineI: 1.6, key: '#ffffff', keyI: 4, stripI: 1.2, rimA: '#ff7a2f', rimAI: 5, rimB: '#3f7bff', rimBI: 5.5, floor: '#ff9be0', floorI: 1.6, prismI: 6.5 },
  sunset: { name: 'Sunset', sky: '#ffb08a', horizon: '#ff5f8f', ground: '#1a0b22', line: '#fff0d8', lineI: 2, key: '#ffe2c2', keyI: 4, stripI: 2, rimA: '#ff4fa3', rimAI: 4, rimB: '#7a5cff', rimBI: 4, floor: '#ff7a59', floorI: 1.2, prismI: 0 },
  void: { name: 'Void', sky: '#101014', horizon: '#050507', ground: '#000000', line: '#ffffff', lineI: 0.6, key: '#ffffff', keyI: 8, stripI: 1.2, rimA: '#ffffff', rimAI: 1.2, rimB: '#ffffff', rimBI: 0, floor: '#ffffff', floorI: 0, prismI: 0 },
};

const VS_UV = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

function panelMaterial(round) {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(1, 1, 1) }, intensity: { value: 1 }, round: { value: round } },
    vertexShader: VS_UV,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform vec3 color; uniform float intensity; uniform float round;
      void main(){
        vec2 p = abs(vUv - 0.5) * 2.0;
        vec2 pc = max(p, vec2(1e-4));
        float sq = pow(pow(pc.x, 5.0) + pow(pc.y, 5.0), 0.2);
        float d = mix(sq, length(p), round);
        float a = 1.0 - smoothstep(0.62, 1.0, d);
        gl_FragColor = vec4(color * intensity * a, 1.0);
      }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
  });
}

export class EnvRig {
  constructor(renderer) {
    this.renderer = renderer;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.scene = new THREE.Scene();
    this.cubeRT = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType });
    this.cam = new THREE.CubeCamera(0.5, 300, this.cubeRT);
    this.envRT = null;

    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(120, 64, 32),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          sky: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, ground: { value: new THREE.Color() },
          lineColor: { value: new THREE.Color() }, lineI: { value: 0 },
        },
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 sky, horizon, ground, lineColor; uniform float lineI; varying vec3 vDir;
          void main(){
            float y = normalize(vDir).y;
            vec3 c = y > 0.0 ? mix(horizon, sky, pow(max(smoothstep(0.0, 1.0, y), 1e-5), 0.55))
                             : mix(horizon, ground, pow(max(smoothstep(0.0, 1.0, -y), 1e-5), 0.4));
            float yl = y * 26.0;
            c += lineColor * lineI * exp(-yl * yl);
            gl_FragColor = vec4(c, 1.0);
          }`,
      })
    );
    this.dome.renderOrder = -1;
    this.scene.add(this.dome);

    this.panels = {};
    const add = (name, az, el, w, h, round) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), panelMaterial(round));
      const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el), R = 40;
      m.position.set(Math.sin(a) * Math.cos(e) * R, Math.sin(e) * R, Math.cos(a) * Math.cos(e) * R);
      m.lookAt(0, 0, 0);
      m.scale.set(w, h, 1);
      this.scene.add(m);
      this.panels[name] = m;
      return m;
    };
    add('key', 26, 36, 26, 15, 0.25);
    add('top', -10, 80, 22, 22, 1.0);
    add('stripL', -64, 4, 5, 48, 0.5);
    add('stripR', 76, -2, 4, 44, 0.5);
    add('rimA', -128, 10, 22, 32, 0.4);
    add('rimB', 134, -6, 22, 32, 0.4);
    add('floor', 0, -74, 64, 64, 1.0);
    this.prism = [];
    for (let k = 0; k < 9; k++) {
      const m = add('prism' + k, -150 + k * 37.5, (k % 2 ? 12 : -8), 3.2, 40, 0.6);
      m.material.uniforms.color.value.setHSL(k / 9, 1, 0.55);
      this.prism.push(m);
    }
  }

  update(env) {
    const u = this.dome.material.uniforms;
    u.sky.value.set(env.sky); u.horizon.value.set(env.horizon); u.ground.value.set(env.ground);
    u.lineColor.value.set(env.line); u.lineI.value = env.lineI;
    const set = (name, color, intensity) => {
      const m = this.panels[name];
      if (color) m.material.uniforms.color.value.set(color);
      m.material.uniforms.intensity.value = intensity;
      m.visible = intensity > 0.001;
    };
    set('key', env.key, env.keyI);
    set('top', env.key, env.keyI * 0.35);
    set('stripL', env.key, env.stripI);
    set('stripR', env.key, env.stripI * 0.85);
    set('rimA', env.rimA, env.rimAI);
    set('rimB', env.rimB, env.rimBI);
    set('floor', env.floor, env.floorI);
    this.prism.forEach((m) => { m.material.uniforms.intensity.value = env.prismI; m.visible = env.prismI > 0.001; });
    this.cam.update(this.renderer, this.scene);
    this.envRT = this.pmrem.fromCubemap(this.cubeRT.texture, this.envRT);
    return this.envRT.texture;
  }
}

// ---------- post-processing ----------
const BrightShader = /* glsl */ `
  uniform sampler2D tDiffuse; uniform float threshold; varying vec2 vUv;
  void main(){
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    gl_FragColor = vec4(c * smoothstep(threshold, threshold * 2.4, l), 1.0);
  }`;

const StreakShader = /* glsl */ `
  uniform sampler2D tBright; uniform vec2 texel; uniform float len; uniform float angle; uniform float lines; uniform float chroma;
  varying vec2 vUv;
  vec3 spectrum(float t){ return clamp(vec3(abs(t*6.0-3.0)-1.0, 2.0-abs(t*6.0-2.0), 2.0-abs(t*6.0-4.0)), 0.0, 1.0); }
  void main(){
    vec3 acc = texture2D(tBright, vUv).rgb * 1.5;
    for (int r = 0; r < 4; r++) {
      if (float(r) >= lines) break;
      float a = angle + float(r) * 3.14159265 / lines;
      vec2 dir = vec2(cos(a), sin(a)) * texel * len;
      for (int k = 1; k <= 20; k++) {
        float t = float(k) / 20.0;
        float q = 1.0 - t + 1e-4;
        float w = q * q * sqrt(sqrt(q));
        vec3 tint = mix(vec3(1.0), spectrum(fract(t * 1.4 + 0.08)) * 1.7, chroma * t);
        acc += (texture2D(tBright, vUv + dir * float(k)).rgb + texture2D(tBright, vUv - dir * float(k)).rgb) * w * tint;
      }
    }
    gl_FragColor = vec4(acc * 0.15, 1.0);
  }`;

const AddShader = /* glsl */ `
  uniform sampler2D tDiffuse; uniform sampler2D tStreak; uniform float amount; varying vec2 vUv;
  void main(){ gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb + texture2D(tStreak, vUv).rgb * amount, 1.0); }`;

class GlintPass extends Pass {
  constructor() {
    super();
    const opts = { type: THREE.HalfFloatType };
    this.rtA = new THREE.WebGLRenderTarget(1, 1, opts);
    this.rtB = new THREE.WebGLRenderTarget(1, 1, opts);
    this.params = { amount: 0.6, threshold: 4.5, length: 1, angle: 0.3, rays: 4, chroma: 0.4 };
    this.bright = new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null }, threshold: { value: 2 } }, vertexShader: VS_UV, fragmentShader: BrightShader });
    this.streak = new THREE.ShaderMaterial({
      uniforms: { tBright: { value: null }, texel: { value: new THREE.Vector2() }, len: { value: 2 }, angle: { value: 0 }, lines: { value: 2 }, chroma: { value: 0.4 } },
      vertexShader: VS_UV, fragmentShader: StreakShader,
    });
    this.add = new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null }, tStreak: { value: null }, amount: { value: 1 } }, vertexShader: VS_UV, fragmentShader: AddShader });
    this.quad = new FullScreenQuad(null);
  }
  setSize(w, h) {
    const hw = Math.max(1, Math.floor(w / 2)), hh = Math.max(1, Math.floor(h / 2));
    this.rtA.setSize(hw, hh); this.rtB.setSize(hw, hh);
    this.streak.uniforms.texel.value.set(1 / hw, 1 / hh);
    this.hh = hh;
  }
  render(renderer, writeBuffer, readBuffer) {
    const p = this.params;
    this.bright.uniforms.tDiffuse.value = readBuffer.texture;
    this.bright.uniforms.threshold.value = p.threshold;
    renderer.setRenderTarget(this.rtA);
    this.quad.material = this.bright; this.quad.render(renderer);

    const su = this.streak.uniforms;
    su.tBright.value = this.rtA.texture;
    su.len.value = p.length * 2.4 * ((this.hh || 540) / 540);
    su.angle.value = p.angle; su.lines.value = p.rays / 2; su.chroma.value = p.chroma;
    renderer.setRenderTarget(this.rtB);
    this.quad.material = this.streak; this.quad.render(renderer);

    this.add.uniforms.tDiffuse.value = readBuffer.texture;
    this.add.uniforms.tStreak.value = this.rtB.texture;
    this.add.uniforms.amount.value = p.amount;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.material = this.add; this.quad.render(renderer);
  }
}

const FinalShader = {
  uniforms: { tDiffuse: { value: null }, ca: { value: 0.3 }, grain: { value: 0.2 }, vignette: { value: 0.4 }, time: { value: 0 }, res: { value: new THREE.Vector2(1, 1) } },
  vertexShader: VS_UV,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float ca, grain, vignette, time; uniform vec2 res; varying vec2 vUv;
    float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    void main(){
      vec2 d = vUv - 0.5;
      float r = length(d);
      vec2 off = d * ca * 0.02 * (0.2 + r * 1.6);
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      float vig = smoothstep(0.95, 0.2, r * (1.0 + vignette * 0.3));
      col *= mix(1.0, vig, vignette);
      float g = hash(floor(vUv * res) + fract(time * 7.13) * 91.7) - 0.5;
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col += g * grain * 0.24 * (0.3 + 0.7 * (1.0 - abs(lum * 2.0 - 1.0)));
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export function createPost(renderer, scene, camera) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  const render = new RenderPass(scene, camera);
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.5, 0.5, 0.8);
  const glint = new GlintPass();
  const output = new OutputPass();
  const final = new ShaderPass(FinalShader);
  composer.addPass(render);
  composer.addPass(bloom);
  composer.addPass(glint);
  composer.addPass(output);
  composer.addPass(final);
  return { composer, render, bloom, glint, output, final };
}

// ---------- sparkles (four-point twinkles) ----------
export class Sparkles {
  constructor() {
    this.geo = new THREE.BufferGeometry();
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uSize: { value: 1 }, uPR: { value: 1 }, uTwinkle: { value: 1 }, uColor: { value: new THREE.Color(2, 2, 2) } },
      vertexShader: /* glsl */ `
        attribute float aSize; attribute float aPhase;
        uniform float uTime, uSize, uPR, uTwinkle; varying float vAlpha;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float sp = 0.5 + fract(aPhase * 3.7) * 1.6;
          float tw = 0.5 + 0.5 * sin(uTime * sp * uTwinkle + aPhase * 6.2831);
          vAlpha = tw * sqrt(tw) * 1.0;
          gl_PointSize = aSize * uSize * uPR * (220.0 / max(0.5, -mv.z)) * (0.55 + 0.45 * tw);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vAlpha;
        void main(){
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float a = abs(p.x), b = abs(p.y);
          float s0 = max(1e-5, 1.0 - (sqrt(a) + sqrt(b)));
          float star = s0 * sqrt(s0) * step(2e-5, s0);
          float rays = (exp(-b * 40.0) * (1.0 - a) + exp(-a * 40.0) * (1.0 - b)) * 0.35;
          float core = exp(-dot(p, p) * 18.0) * 0.8;
          float v = (star * 1.4 + rays + core) * vAlpha;
          if (v < 0.003) discard;
          gl_FragColor = vec4(uColor * v, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.count = -1;
  }
  setCount(n, seed = 7) {
    if (n === this.count) return;
    this.count = n;
    let s = seed * 9301 + 49297;
    const rand = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const pos = new Float32Array(n * 3), size = new Float32Array(n), phase = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (rand() * 2 - 1) * 8;
      pos[i * 3 + 1] = (rand() * 2 - 1) * 4.6;
      pos[i * 3 + 2] = -6 + rand() * 7.5;
      const r = rand();
      size[i] = r < 0.72 ? 0.25 + rand() * 0.5 : r < 0.95 ? 0.8 + rand() * 0.9 : 1.9 + rand() * 1.4;
      phase[i] = rand();
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    this.geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  }
}
