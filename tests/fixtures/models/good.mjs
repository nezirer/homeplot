// A plain model: the sandbox must still build it (three, three/addons and catalog.js imports).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { B, Cy, DARK } from '../../catalog.js';
export const meta = { name: 'Sandık', cat: 'Salon', w: 0.8, d: 0.4, h: 0.5, color: '#8a6545', wall: true, req: null };
export function build(g, { w, d, h, color }) {
  B(g, w, h - 0.05, d, 0, 0.05 + (h - 0.05) / 2, 0, color);
  for (const s of [-1, 1]) Cy(g, 0.02, 0.02, 0.05, s * (w / 2 - 0.05), 0.025, 0, DARK);
  const m = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.02, 0.02, 2, 0.005), new THREE.MeshStandardMaterial({ color: DARK }));
  m.position.set(0, h * 0.7, d / 2 - 0.01);
  g.add(m);
}
