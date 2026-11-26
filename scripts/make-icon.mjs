// Renders the app icon (build/icon.png) from an inline SVG.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <rect width="256" height="256" rx="52" fill="#DADFDD"/>
  <g stroke="#191D1C" stroke-opacity=".07" stroke-width="2">
    <path d="M64 0v256M128 0v256M192 0v256M0 64h256M0 128h256M0 192h256"/>
  </g>
  <path d="M70 34h82l42 42v146H70z" fill="#191D1C" fill-opacity=".16" transform="translate(5 7)"/>
  <path d="M70 34h82l42 42v146H70z" fill="#fff"/>
  <path d="M152 34v42h42z" fill="#B9C1BE"/>
  <rect x="90" y="116" width="84" height="34" rx="7" fill="#FFD83D" transform="rotate(-2 132 133)"/>
  <path d="M92 180h58" stroke="#191D1C" stroke-width="11" stroke-linecap="round"/>
</svg>`;

mkdirSync(join(root, 'build'), { recursive: true });
await sharp(Buffer.from(svg), { density: 300 }).resize(512, 512).png().toFile(join(root, 'build', 'icon.png'));
console.log('icon -> build/icon.png');
