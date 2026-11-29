// Plan-geometry helpers shared by the tests. Walls are [x1, y1, x2, y2, thickness] centre lines in plan coords.
export function project([x1, y1, x2, y2], px, py) {
  const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
  return { s: (px - x1) * ux + (py - y1) * uy, n: Math.abs((py - y1) * ux - (px - x1) * uy), L };
}
// Distance from a point to the wall's rectangular body (0 = inside).
export function distToBody(w, px, py) {
  const { s, n, L } = project(w, px, py);
  return Math.hypot(Math.max(0, -s, s - L), Math.max(0, n - w[4] / 2));
}
