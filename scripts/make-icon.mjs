// Regenerate build/icon.png (256px) and build/icon.ico (multi-size) from public/favicon.svg.
// Run: node scripts/make-icon.mjs   (needs the devDependencies sharp + png-to-ico)
import sharp from 'sharp';
import pngToIco from 'png-to-ico';
import fs from 'node:fs';

const svg = fs.readFileSync('public/favicon.svg');
await sharp(svg, { density: 400 }).resize(256, 256).png().toFile('build/icon.png');
const sizes = [16, 24, 32, 48, 64, 128, 256];
const buffers = await Promise.all(sizes.map((s) => sharp(svg, { density: 400 }).resize(s, s).png().toBuffer()));
fs.writeFileSync('build/icon.ico', await pngToIco(buffers));
console.log('build/icon.png and build/icon.ico written');
