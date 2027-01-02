// Denoiser for path-traced renders. A room lit through its windows stays grainy at any affordable sample count (the
// path tracer samples the whole sky, and few of those rays find a window). The raster renderer draws exact guides of the
// same view (surface colour, normal, position); an edge-aware à-trous filter then smooths only the light: the picture is
// divided by the surface colour first and multiplied by it afterwards, so textures stay as sharp as the raster draws them.
// A raster sun-shadow mask keeps the filter from washing out the edges of sun patches.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const STEPS = [1, 2, 4, 8, 16, 32];
// How different two brightnesses may be and still be averaged: wide while the picture is noisy, narrow once it is clean.
export const tolerance = (samples) => Math.min(2, Math.max(0.5, 10 / Math.sqrt(Math.max(1, samples))));

const vertexShader = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const common = `
  uniform sampler2D map, albedo, normals, positions, shadows;
  float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  vec3 tint(ivec2 p) { return texelFetch(albedo, p, 0).rgb + 0.02; }
  ivec2 inside(ivec2 p) { return clamp(p, ivec2(0), textureSize(map, 0) - 1); }
`;
// light = picture / surface colour, with single hot pixels (fireflies) cut to their second brightest neighbour
const SPLIT = `${common}
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec3 c = texelFetch(map, p, 0).rgb / tint(p);
    float a = 0.0, b = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
      if (x == 0 && y == 0) continue;
      ivec2 q = inside(p + ivec2(x, y));
      float l = lum(texelFetch(map, q, 0).rgb / tint(q));
      if (l > a) { b = a; a = l; } else if (l > b) b = l;
    }
    float l = lum(c);
    if (l > b && l > 0.0) c *= b / l;
    gl_FragColor = vec4(c, 1.0);
  }`;
const SMOOTH = `${common}
  uniform int stride;
  uniform float range;
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec4 here = texelFetch(positions, p, 0);
    vec3 c = texelFetch(map, p, 0).rgb;
    if (here.a == 0.0) { gl_FragColor = vec4(c, 1.0); return; } // sky: nothing to smooth
    vec3 n = texelFetch(normals, p, 0).xyz;
    float shade = texelFetch(shadows, p, 0).a;
    // compare against the local mean, not the (noisy) pixel itself
    float mean = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) mean += lum(texelFetch(map, inside(p + ivec2(x, y)), 0).rgb);
    mean /= 9.0;
    float flatness = 0.002 * abs(here.z) + 0.002;
    vec3 sum = vec3(0.0);
    float total = 0.0;
    for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
      ivec2 q = inside(p + ivec2(x, y) * stride);
      vec4 there = texelFetch(positions, q, 0);
      if (there.a == 0.0) continue;
      vec3 s = texelFetch(map, q, 0).rgb;
      float w = (x == 0 ? 0.375 : abs(x) == 1 ? 0.25 : 0.0625) * (y == 0 ? 0.375 : abs(y) == 1 ? 0.25 : 0.0625);
      w *= pow(max(dot(n, texelFetch(normals, q, 0).xyz), 0.0), 64.0);
      w *= exp(-abs(dot(n, there.xyz - here.xyz)) / flatness);
      w *= exp(-abs(lum(s) - mean) / (range * mean + 1e-5));
      // a shadow edge counts only where the picture has a real step too: the raster shadow map leaks in places
      w *= exp(-8.0 * abs(texelFetch(shadows, q, 0).a - shade) * smoothstep(0.25, 0.8, abs(lum(s) - mean) / (mean + 1e-5)));
      sum += s * w;
      total += w;
    }
    gl_FragColor = vec4(total > 1e-6 ? sum / total : c, 1.0);
  }`;
const JOIN = `${common}
  uniform sampler2D noisy;
  void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    gl_FragColor = texelFetch(positions, p, 0).a == 0.0 ? texelFetch(noisy, p, 0) : vec4(texelFetch(map, p, 0).rgb * tint(p), 1.0);
  }`;

const GUIDE_VERTEX = `varying vec3 vN, vP;
  void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vP = p.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * p; }`;
const guide = (out) => new THREE.ShaderMaterial({ vertexShader: GUIDE_VERTEX, fragmentShader: `varying vec3 vN, vP; void main() { gl_FragColor = ${out}; }`, side: THREE.DoubleSide });

// scene / camera must be in the state the path tracer was given; size = the render's pixels.
export function createDenoiser(renderer, scene, camera, sun, width, height) {
  const target = (depthBuffer = false) => new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer });
  const albedo = target(true), normals = target(true), positions = target(true), shadows = target(true), a = target(), b = target();

  // ---------- guides ----------
  const saved = { bg: scene.background, color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), tone: renderer.toneMapping };
  const hidden = [], swapped = [], flat = new Map();
  scene.traverse((o) => { // glass is left out so that the guides describe what is seen through it
    if (o.visible && (o.isLine || o.isPoints || o.isSprite || (o.isMesh && o.material.transparent && o.material.opacity < 0.9))) { o.visible = false; hidden.push(o); }
  });
  scene.background = null;
  renderer.setClearColor(0, 0);
  const pass = (rt) => { renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, camera); };
  const surface = (m) => {
    if (!flat.has(m)) {
      const glows = m.emissive && m.emissiveIntensity > 0.5 && m.emissive.getHex() !== 0;
      flat.set(m, new THREE.MeshBasicMaterial({ color: glows || !m.color ? 0xffffff : m.color, map: glows ? null : m.map, vertexColors: m.vertexColors, side: m.side, alphaTest: m.alphaTest }));
    }
    return flat.get(m);
  };
  scene.traverseVisible((o) => { if (o.isMesh) { swapped.push([o, o.material]); o.material = surface(o.material); } });
  pass(albedo);
  swapped.forEach(([o, m]) => (o.material = m));
  const normalMat = guide('vec4(normalize(gl_FrontFacing ? vN : -vN), 1.0)'), positionMat = guide('vec4(vP, 1.0)');
  scene.overrideMaterial = normalMat; pass(normals);
  scene.overrideMaterial = positionMat; pass(positions);
  // where the sun reaches, from the raster view's shadows (its own copy of the sun: the shadow map belongs to this renderer)
  const probe = sun.clone(), flags = [];
  probe.shadow.autoUpdate = true; probe.shadow.map = null; probe.castShadow = sun.intensity > 0;
  probe.target = sun.target;
  const shadowMat = new THREE.ShadowMaterial({ side: THREE.DoubleSide }); shadowMat.transparent = false; shadowMat.blending = THREE.NoBlending; shadowMat.opacity = 1;
  const wasVisible = sun.visible, shadowsOn = renderer.shadowMap.enabled;
  sun.visible = false; scene.add(probe); renderer.shadowMap.enabled = true;
  scene.traverseVisible((o) => { if (o.isMesh) { flags.push([o, o.castShadow, o.receiveShadow]); o.castShadow = o.receiveShadow = true; } });
  scene.overrideMaterial = shadowMat; pass(shadows);
  flags.forEach(([o, cast, receive]) => { o.castShadow = cast; o.receiveShadow = receive; });
  scene.remove(probe); probe.shadow.dispose(); sun.visible = wasVisible; renderer.shadowMap.enabled = shadowsOn;
  scene.overrideMaterial = null;
  hidden.forEach((o) => (o.visible = true));
  scene.background = saved.bg;
  renderer.setClearColor(saved.color, saved.alpha);
  renderer.setRenderTarget(null);
  flat.forEach((m) => m.dispose()); normalMat.dispose(); positionMat.dispose(); shadowMat.dispose();

  // ---------- filter ----------
  const uniforms = { map: { value: null }, noisy: { value: null }, albedo: { value: albedo.texture }, normals: { value: normals.texture }, positions: { value: positions.texture }, shadows: { value: shadows.texture }, stride: { value: 1 }, range: { value: 1 } };
  const material = (fragmentShader) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
  const split = material(SPLIT), smooth = material(SMOOTH), join = material(JOIN);
  const quad = new FullScreenQuad(split);
  const draw = (mat, map, to) => { quad.material = mat; uniforms.map.value = map; renderer.setRenderTarget(to); quad.render(renderer); };
  return {
    // The denoised copy of a linear path-traced texture; the source is left untouched (metering and accumulation use it).
    run(source, samples) {
      const autoClear = renderer.autoClear;
      renderer.autoClear = true;
      uniforms.noisy.value = source;
      draw(split, source, a);
      let from = a, to = b;
      for (const s of STEPS) {
        uniforms.stride.value = s;
        uniforms.range.value = tolerance(samples) / s ** 0.2; // stays wide enough at large spacing to even out blotches
        draw(smooth, from.texture, to);
        [from, to] = [to, from];
      }
      draw(join, from.texture, to);
      renderer.setRenderTarget(null);
      renderer.autoClear = autoClear;
      return to.texture;
    },
    dispose() { [albedo, normals, positions, shadows, a, b].forEach((t) => t.dispose()); split.dispose(); smooth.dispose(); join.dispose(); quad.dispose(); },
  };
}
