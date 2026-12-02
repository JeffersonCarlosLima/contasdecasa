// Gera os ícones do PWA em public/icons a partir de um SVG (casinha na cor brand).
// Uso: node scripts/gerar-icones-pwa.mjs
import sharp from "sharp";
import { mkdir, writeFile } from "node:fs/promises";

const BRAND = "#b0502a"; // tokens: brand (claro)
const ON_BRAND = "#ffffff";

// `pad` = fração da borda reservada (maskable exige zona segura de ~80% central).
function svg(size, pad, rounded) {
  const s = size * (1 - 2 * pad);
  const o = size * pad;
  const u = s / 100;
  const house = `M${o + 50 * u} ${o + 12 * u} L${o + 90 * u} ${o + 46 * u} L${o + 80 * u} ${o + 46 * u} L${o + 80 * u} ${o + 88 * u} L${o + 20 * u} ${o + 88 * u} L${o + 20 * u} ${o + 46 * u} L${o + 10 * u} ${o + 46 * u} Z`;
  const door = `M${o + 42 * u} ${o + 88 * u} L${o + 42 * u} ${o + 62 * u} L${o + 58 * u} ${o + 62 * u} L${o + 58 * u} ${o + 88 * u} Z`;
  const r = rounded ? size * 0.22 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
<rect width="${size}" height="${size}" rx="${r}" fill="${BRAND}"/>
<path d="${house}" fill="${ON_BRAND}"/><path d="${door}" fill="${BRAND}"/></svg>`;
}

const out = new URL("../public/icons/", import.meta.url).pathname;
await mkdir(out, { recursive: true });
const jobs = [
  ["icon-192.png", 192, 0.14, true],
  ["icon-512.png", 512, 0.14, true],
  ["maskable-512.png", 512, 0.26, false], // sangrado total; o SO aplica a máscara
  ["apple-touch-icon.png", 180, 0.14, false], // iOS arredonda sozinho
];
for (const [name, size, pad, rounded] of jobs) {
  await sharp(Buffer.from(svg(size, pad, rounded))).png().toFile(out + name);
}
await writeFile(out + "icon.svg", svg(512, 0.14, true));
console.log("ok");
