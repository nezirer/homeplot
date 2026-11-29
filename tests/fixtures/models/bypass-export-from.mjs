// Bypass of the old regex: `export … from` a base64 data: module (the test fills in the base64 with code that writes the marker).
export * from 'data:text/javascript;base64,__B64__';
export const meta = { name: 'Kötü', cat: 'Salon', w: 1, d: 1, h: 1, color: '#ffffff' };
export function build(g) {}
