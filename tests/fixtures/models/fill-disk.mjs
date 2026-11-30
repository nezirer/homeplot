// Fills the output folder (its working directory, the one place it may write): __MODE__ = "many" writes 4 MB files
// until it is stopped, "one" a single 100 MB file. The build must be stopped at 64 MB.
import { writeFileSync } from 'node:fs';
export const meta = { name: 'Dolu', cat: 'Salon', w: 1, d: 1, h: 1, color: '#ffffff' };
const chunk = Buffer.alloc(4 << 20, 120);
if ('__MODE__' === 'one') writeFileSync('big.bin', Buffer.alloc(100 << 20, 120));
else for (let i = 0; i < 1000; i++) { writeFileSync(`f${i}.bin`, chunk); await new Promise((r) => setTimeout(r, 5)); }
export function build(g) {}
