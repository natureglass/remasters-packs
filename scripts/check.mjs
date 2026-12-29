// Checks every remaster in packs/. Run with: npm run check
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { execFileSync } from 'child_process'; import { checkPack, checkStarter, checkGrown, LIMITS } from './lib/hd/pack.js';
export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const walk = (d, b = d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name), b) : [path.relative(b, path.join(d, e.name)).split(path.sep).join('/')]);

export function findPacks(root = ROOT) {
  const out = [], base = path.join(root, 'packs'); if (!fs.existsSync(base)) return out;
  for (const g of fs.readdirSync(base).sort()) if (fs.statSync(path.join(base, g)).isDirectory()) for (const p of fs.readdirSync(path.join(base, g)).sort()) if (fs.statSync(path.join(base, g, p)).isDirectory()) out.push({ game: g, name: p, dir: path.join(base, g, p) });
  return out;
}
export function findStarters(root = ROOT) { const base = path.join(root, 'starters'); return fs.existsSync(base) ? fs.readdirSync(base).sort().filter(n => fs.statSync(path.join(base, n)).isDirectory()).map(n => ({ name: n, dir: path.join(base, n) })) : []; }
// Every ROM has one starter, with the official sheets of that game.
export function checkStarterDir(dir) {
  const files = walk(dir), e = files.filter(f => !/^(starter\.json|README\.md)$/.test(f)).map(f => `${f} is not allowed. A folder holds one starter.json, and nothing with pictures`); if (!files.includes('starter.json')) return [...e, 'starter.json is missing'];
  try { e.push(...checkStarter(JSON.parse(fs.readFileSync(path.join(dir, 'starter.json'), 'utf8')))); } catch { e.push('starter.json is not valid JSON'); } return e;
}
// The starter as it was before this change. base: a commit, such as origin/main
function before(name, base) { try { return JSON.parse(execFileSync('git', ['show', `${base}:starters/${name}/starter.json`], { cwd: ROOT, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return null; } }
// width and height straight from the file, which also proves that it is a picture
export function imageSize(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const k = b.toString('latin1', 12, 16); if (k === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1]; if (k === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; } if (k === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  }
  return null;
}
const isAudio = b => ['OggS', 'RIFF', 'ID3'].some(s => b.toString('latin1', 0, s.length) === s) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) || b.toString('latin1', 4, 8) === 'ftyp';

export function checkDir(dir) {
  const e = [], files = walk(dir); let json, bytes = 0;
  if (!files.includes('pack.json')) return ['pack.json is missing'];
  try { json = JSON.parse(fs.readFileSync(path.join(dir, 'pack.json'), 'utf8')); } catch { return ['pack.json is not valid JSON']; }
  e.push(...checkPack(json, files)); const size = {};
  if (files.length > LIMITS.files) e.push('there are too many files');
  for (const f of files) {
    const b = fs.readFileSync(path.join(dir, f)); bytes += b.length;
    if (f === 'pack.json' || f === 'about.json') continue;
    if (/^(img\/.+|preview)\.(png|webp)$/.test(f)) { const s = imageSize(b); if (!s) e.push(`${f} is not a real PNG or WebP picture`); else if (Math.max(...s) > LIMITS.image) e.push(`${f} is larger than ${LIMITS.image} pixels`); else size[f] = s; }
    else if (/^music\/.+\.(ogg|mp3|m4a|wav)$/.test(f)) { if (!isAudio(b)) e.push(`${f} is not a real sound file`); }
    else if (!/^(README\.md|LICENSE(\.txt|\.md)?)$/i.test(f)) e.push(`${f} is not allowed. Packs hold pictures, music and text only: no ROMs, scripts or programs`);
    if (b.length > 0x200 && b.toString('latin1', 0x100, 0x104) === 'SEGA') e.push(`${f} looks like a ROM`);
  }
  if (bytes > LIMITS.bytes) e.push(`the pack is ${(bytes / 1048576).toFixed(0)} MB; the limit is ${LIMITS.bytes / 1048576} MB`);
  const text = JSON.stringify(json); for (const f of files) if (/^(img|music)\//.test(f) && !text.includes(JSON.stringify(f))) console.log(`     note: ${f} is not used by the pack and can be deleted`);
  if (!e.length) {
    const inside = (f, x, y, w, h, who) => { const s = size[f]; if (s && (x + w > s[0] || y + h > s[1])) e.push(`${who}: the area lies outside ${f}`); };
    // no hd: an object that is only there for its effect
    for (const o of json.objects || []) o.frames.forEach((f, i) => (f.hd || []).forEach(h => inside(...h, `${o.id}, frame ${i + 1}`)));
    for (const s of json.scenes || []) { const k = 8 * (s.scale || json.scale), z = size[s.image]; if (z && (z[0] !== s.w * k || z[1] !== s.h * k)) e.push(`${s.id}: ${s.image} should be ${s.w * k} x ${s.h * k} pixels`); }
    for (const t of json.tiles?.list || []) inside(json.tiles.image, t[1], t[2], 8 * json.scale, 8 * json.scale, 'tiles');
  }
  if (fs.existsSync(path.join(dir, 'about.json'))) try { JSON.parse(fs.readFileSync(path.join(dir, 'about.json'), 'utf8')); } catch { e.push('about.json is not valid JSON'); }
  return e;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let bad = 0; const packs = findPacks(), ids = new Map();
  for (const p of packs) { const e = checkDir(p.dir), who = `${p.game}/${p.name}`; if (!e.length) { const { id } = JSON.parse(fs.readFileSync(path.join(p.dir, 'pack.json'))); if (ids.has(id)) e.push(`uses the same id as ${ids.get(id)}`); ids.set(id, who); } console.log(e.length ? `FAIL ${who}\n` + e.map(x => '  - ' + x).join('\n') : `ok   ${who}`); bad += e.length; }
  const starters = findStarters(), base = process.argv[2], have = new Map(); for (const s of starters) {
    const e = checkStarterDir(s.dir); if (!e.length) { const j = JSON.parse(fs.readFileSync(path.join(s.dir, 'starter.json'), 'utf8')); for (const r of j.roms) { if (have.has(r.sha256)) e.push(`${have.get(r.sha256)} is for the same ROM. There is one starter for each`); have.set(r.sha256, s.name); } if (base) e.push(...checkGrown(before(s.name, base), j)); }
    console.log(e.length ? `FAIL starters/${s.name}\n` + e.map(x => '  - ' + x).join('\n') : `ok   starters/${s.name}`); bad += e.length;
  }
  console.log(`${packs.length + starters.length} checked`); process.exit(bad ? 1 : 0);
}
