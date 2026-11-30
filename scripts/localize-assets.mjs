import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(projectRoot, 'outputs');
const assetDir = path.join(outputDir, 'assets');
const fontDir = path.join(assetDir, 'fonts');
const imageFiles = ['index.html', 'replica.js'];
const manifestPath = path.join(assetDir, 'asset-manifest.json');
let existing = [];
try {
  existing = JSON.parse(await readFile(manifestPath, 'utf8')).images ?? [];
} catch {}
const sourceByFile = new Map(existing.map(item => [item.file, item.source]).filter(([, source]) => source));
const imageAssets = new Map();

function addImage(filename, query = '', source = sourceByFile.get(filename)) {
  if (!/^[\w-]+\.(?:webp|png|jpe?g|svg)$/i.test(filename)) return;
  if (!imageAssets.has(filename)) imageAssets.set(filename, { query, source });
}

for (const filename of imageFiles) {
  const content = await readFile(path.join(outputDir, filename), 'utf8');
  for (const match of content.matchAll(/https:\/\/framerusercontent\.com\/images\/([\w-]+\.(?:webp|png|jpe?g|svg))(?:\?([^"'`\s)>]*))?/gi)) {
    addImage(match[1], match[2] ?? '', `https://framerusercontent.com/images/${match[1]}`);
  }
  for (const match of content.matchAll(/A\s*\+\s*(['"])([\w-]+\.(?:webp|png|jpe?g|svg))(?:\?([^'"\s]*))?\1/gi)) {
    addImage(match[2], match[3] ?? '');
  }
}

const replica = await readFile(path.join(outputDir, 'replica.js'), 'utf8');
const treatmentCards = replica.match(/cards:\s*\[([^\]]+)\]/)?.[1] ?? '';
for (const match of treatmentCards.matchAll(/['"]([\w-]+)['"]/g)) {
  addImage(`${match[1]}.webp`, 'scale-down-to=1024&width=900&height=1200');
}

for (const item of existing) addImage(item.file, item.query ?? '', item.source);

await mkdir(fontDir, { recursive: true });
const manifest = [];
for (const [file, asset] of imageAssets) {
  const { query, source } = asset;
  const target = path.join(assetDir, file);
  let size = 0;
  try { size = (await stat(target)).size; } catch {}
  if (!size) {
    const sourceUrl = source || `https://framerusercontent.com/images/${file}`;
    const url = `${sourceUrl}${query ? `${sourceUrl.includes('?') ? '&' : '?'}${query}` : ''}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not download ${file}: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) throw new Error(`Empty image response for ${file}`);
    await writeFile(target, bytes);
    size = bytes.length;
    console.log(`Downloaded ${file} (${Math.round(size / 1024)} KB)`);
  }
  manifest.push({ file, query, source: source || `https://framerusercontent.com/images/${file}`, size });
}

const fontCssUrl = 'https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap';
const cssResponse = await fetch(fontCssUrl, { headers: { 'user-agent': 'Mozilla/5.0' } });
if (!cssResponse.ok) throw new Error(`Could not read Geist font CSS: HTTP ${cssResponse.status}`);
const remoteCss = await cssResponse.text();
const faces = [];
for (const match of remoteCss.matchAll(/font-weight:\s*(\d+);[\s\S]*?src:\s*url\(([^)]+)\)/g)) {
  const weight = match[1];
  const remoteFont = match[2].replaceAll('"', '');
  const ext = path.extname(new URL(remoteFont).pathname) || '.woff2';
  const file = `geist-${weight}${ext}`;
  const target = path.join(fontDir, file);
  let size = 0;
  try { size = (await stat(target)).size; } catch {}
  if (!size) {
    const response = await fetch(remoteFont);
    if (!response.ok) throw new Error(`Could not download Geist ${weight}: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    await writeFile(target, bytes);
    size = bytes.length;
  }
  faces.push(`@font-face{font-family:'Geist';font-style:normal;font-weight:${weight};font-display:swap;src:url('./${file}') format('${ext === '.ttf' ? 'truetype' : 'woff2'}')}`);
  manifest.push({ file: `fonts/${file}`, source: remoteFont, size });
}
if (!faces.length) throw new Error('No Geist font faces found in Google Fonts response.');
await writeFile(path.join(fontDir, 'geist.css'), `${faces.join('\n')}\n`);

try {
  const response = await fetch('https://raw.githubusercontent.com/google/fonts/main/ofl/geist/OFL.txt');
  if (response.ok) await writeFile(path.join(fontDir, 'OFL.txt'), await response.text());
} catch {}

const htmlPath = path.join(outputDir, 'index.html');
let html = await readFile(htmlPath, 'utf8');
html = html.replace(/https:\/\/framerusercontent\.com\/images\/([\w-]+\.(?:webp|png|jpe?g|svg))(?:\?[^"'`\s)>]*)?/gi, './assets/$1');
html = html.replace(/<link rel="preconnect" href="https:\/\/fonts\.googleapis\.com"><link rel="preconnect" href="https:\/\/fonts\.gstatic\.com" crossorigin><link href="https:\/\/fonts\.googleapis\.com\/css2\?family=Geist[^\"]+" rel="stylesheet">/i, '<link rel="stylesheet" href="./assets/fonts/geist.css">');
await writeFile(htmlPath, html);

const jsPath = path.join(outputDir, 'replica.js');
let js = await readFile(jsPath, 'utf8');
js = js.replace(/https:\/\/framerusercontent\.com\/images\/([\w-]+\.(?:webp|png|jpe?g|svg))(?:\?[^"'`\s)>]*)?/gi, './assets/$1');
js = js.replace("const A='https://framerusercontent.com/images/'", "const A='./assets/'");
await writeFile(jsPath, js);

await writeFile(manifestPath, JSON.stringify({ images: manifest.filter(x => !x.file.startsWith('fonts/')), fonts: manifest.filter(x => x.file.startsWith('fonts/')), fontCss: fontCssUrl }, null, 2) + '\n');
console.log(`Localized ${imageAssets.size} images and ${faces.length} Geist weights.`);
