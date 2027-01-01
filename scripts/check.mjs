// Checks every remaster in packs/ and every starter. Run with: npm run check
// --published compares the starters with those on the site (or at the address that follows it). Starters only grow.
// ALLOW_REPLACE=true lets one through that takes something away. Only the owner can start that, from the Actions page.
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { checkPack, checkStarter, checkGrown, grownBy, readAddon, checkStages, checkCheatFile, LIMITS } from './lib/hd/pack.js';
export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const walk = (d, b = d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name), b) : [path.relative(b, path.join(d, e.name)).split(path.sep).join('/')]);

export function findPacks(root = ROOT) {
  const out = [], base = path.join(root, 'packs'); if (!fs.existsSync(base)) return out;
  for (const g of fs.readdirSync(base).sort()) if (fs.statSync(path.join(base, g)).isDirectory()) for (const p of fs.readdirSync(path.join(base, g)).sort()) if (fs.statSync(path.join(base, g, p)).isDirectory()) out.push({ game: g, name: p, dir: path.join(base, g, p) });
  return out;
}
export function findStarters(root = ROOT) { const base = path.join(root, 'starters'); return fs.existsSync(base) ? fs.readdirSync(base).sort().filter(n => fs.statSync(path.join(base, n)).isDirectory()).map(n => ({ name: n, dir: path.join(base, n) })) : []; }
// Cheats: one file for each game, cheats/<game>.json
export function findCheats(root = ROOT) { const base = path.join(root, 'cheats'); return fs.existsSync(base) ? fs.readdirSync(base).sort().map(f => ({ name: f, file: path.join(base, f) })) : []; }
export function checkCheatList({ name, file }) { if (!/^[a-z0-9-]+\.json$/.test(name)) return ['its name should be in small letters with hyphens, like my-game.json']; try { return checkCheatFile(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return ['it is not valid JSON']; } }
// Browsers call a second download "starter (1).json". Dropped here, it takes the place of starter.json: the one with the
// highest number is the newest.
export function tidyStarters(root = ROOT) {
  const done = []; for (const s of findStarters(root)) { const no = f => +(/(\d+)\D*$/.exec(f)?.[1] || 0), l = fs.readdirSync(s.dir).filter(f => /^starter\b.*\.json$/i.test(f) && f !== 'starter.json').sort((a, b) => no(b) - no(a)); if (!l.length) continue; fs.renameSync(path.join(s.dir, l[0]), path.join(s.dir, 'starter.json')); l.slice(1).forEach(f => fs.unlinkSync(path.join(s.dir, f))); done.push(`starters/${s.name}/${l[0]} is the new starter.json`); } return done;
}
// Every ROM has one starter, with the official sheets of that game.
export function checkStarterDir(dir) {
  const files = walk(dir), e = files.filter(f => !/^((starter|stages)\.json|README\.md)$/.test(f)).map(f => `${f} is not allowed. A folder holds one starter.json, a stages.json if you like, and nothing with pictures`); if (!files.includes('starter.json')) return [...e, 'starter.json is missing'];
  if (files.includes('stages.json')) try { e.push(...checkStages(JSON.parse(fs.readFileSync(path.join(dir, 'stages.json'), 'utf8'))).map(m => 'stages.json: ' + m)); } catch { e.push('stages.json is not valid JSON'); }
  try { e.push(...checkStarter(JSON.parse(fs.readFileSync(path.join(dir, 'starter.json'), 'utf8')))); } catch { e.push('starter.json is not valid JSON'); } return e;
}
// The starters that everybody uses now, straight from the site. What was in an earlier commit doesn't count: that may
// have been refused. get(path): the file as JSON, or null when there is none
export async function published(get) {
  const index = await get('index.json'); if (!index) return []; // nothing was published yet
  return Promise.all((index.starters || []).map(async s => { const json = await get(s.path); if (!json) throw new Error(`${s.path} is on the list of the site, but can't be read there`); return { name: s.id, json }; }));
}
export const site = url => async file => {
  for (let k = 1; ; k++) try { const r = await fetch(new URL(`${file}?t=${Date.now()}`, url), { cache: 'no-store', signal: AbortSignal.timeout(20000) }); if (r.status === 404) return null; if (!r.ok) throw new Error(`answer ${r.status}`); return await r.json(); }
  catch (e) { if (k === 4) throw new Error(`The starters could not be compared with the site, because ${file} can't be read there (${e.message}). Run this again in a while`); await new Promise(f => setTimeout(f, k * 1500)); }
};
// What is wrong with the starters, and what they add. live: the published ones
export function compareStarters(now, live) {
  const errors = {}, news = [], add = (n, l) => { if (l.length) (errors[n] ??= []).push(...l); }, same = (a, b) => a.roms.some(r => b.roms.some(q => q.sha256 === r.sha256));
  for (const { name, json } of live) { const n = now.find(q => same(json, q.json)); if (!n) add(name, [`the published starter of ${json.game} is gone`]); else add(n.name, checkGrown(json, n.json)); }
  for (const { name, json } of now) { const was = live.find(q => same(q.json, json))?.json, more = grownBy(was, json); if (!errors[name] && more) news.push({ name, text: `${json.game}: ${was ? `adds ${more}` : `a new starter, with ${more}`}. By ${json.author || 'an unknown author'}`.replace(/[\r\n]+/g, ' ') }); }
  return { errors, news };
}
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
    else if (f === json.addon?.file) { try { if (!!readAddon(new Uint8Array(b)).rom !== !!json.addon.rom) e.push(json.addon.rom ? `${f} can't become a ROM of its own, so "rom" has to go from "addon"` : `${f} can become a ROM of its own: add "rom": true to "addon"`); } catch (x) { e.push(`${f}: ${x.message}`); } }
    else if (/^music\/.+\.(ogg|mp3|m4a|wav)$/.test(f)) { if (!isAudio(b)) e.push(`${f} is not a real sound file`); }
    else if (!/^(README\.md|LICENSE(\.txt|\.md)?)$/i.test(f)) e.push(`${f} is not allowed. Packs hold pictures, music, text and the add-on they name: no ROMs, scripts or programs`);
    if (b.length > 0x200 && b.toString('latin1', 0x100, 0x104) === 'SEGA') e.push(`${f} looks like a ROM`);
  }
  if (bytes > LIMITS.bytes) e.push(`the pack is ${(bytes / 1048576).toFixed(0)} MB; the limit is ${LIMITS.bytes / 1048576} MB`);
  const readme = files.find(f => /^README\.md$/i.test(f)), text = JSON.stringify(json) + (readme ? fs.readFileSync(path.join(dir, readme), 'utf8').replace(/img\/[\w./-]+/g, m => `"${m}"`) : ''); for (const f of files) if (/^(img|music)\//.test(f) && !text.includes(JSON.stringify(f))) console.log(`     note: ${f} is not used by the pack and can be deleted`);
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
  for (const t of tidyStarters()) console.log('note ' + t);
  let bad = 0; const packs = findPacks(), ids = new Map();
  for (const p of packs) { const e = checkDir(p.dir), who = `${p.game}/${p.name}`; if (!e.length) { const { id } = JSON.parse(fs.readFileSync(path.join(p.dir, 'pack.json'))); if (ids.has(id)) e.push(`uses the same id as ${ids.get(id)}`); ids.set(id, who); } console.log(e.length ? `FAIL ${who}\n` + e.map(x => '  - ' + x).join('\n') : `ok   ${who}`); bad += e.length; }
  const starters = findStarters().map(s => ({ ...s, errors: checkStarterDir(s.dir) })), have = new Map(), say = (n, e, ok = '') => { console.log(e.length ? `FAIL starters/${n}\n` + e.map(x => '  - ' + x).join('\n') : `ok   starters/${n}${ok}`); bad += e.length; };
  for (const s of starters) if (!s.errors.length) { s.json = JSON.parse(fs.readFileSync(path.join(s.dir, 'starter.json'), 'utf8')); for (const r of s.json.roms) { if (have.has(r.sha256)) s.errors.push(`${have.get(r.sha256)} is for the same ROM. There is one starter for each`); have.set(r.sha256, s.name); } }
  const at = process.argv.indexOf('--published'); let report = '';
  if (at > 0) {
    const [owner, repo] = (process.env.GITHUB_REPOSITORY || '/').split('/'), url = process.argv[at + 1] || `https://${owner}.github.io/${repo}/`, allow = process.env.ALLOW_REPLACE === 'true';
    try {
      const { errors, news } = compareStarters(starters.filter(s => s.json), await published(site(url)));
      for (const n in errors) { if (allow) { console.log(`starters/${n} replaces the published one, as asked:\n` + errors[n].map(x => '  - ' + x).join('\n')); continue; } const s = starters.find(q => q.name === n); if (s) s.errors.push(...errors[n]); else starters.push({ name: n, errors: errors[n] }); }
      report = news.map(q => `- **${q.name}**: ${q.text}`).join('\n'); for (const q of news) console.log(process.env.GITHUB_ACTIONS ? `::notice title=Starter ${q.name}::${q.text}` : `new  starters/${q.name}: ${q.text}`);
    } catch (e) { console.log('FAIL ' + e.message); bad++; }
  }
  for (const s of starters) say(s.name, s.errors);
  const lists = findCheats(), roms = new Map(); for (const l of lists) { const e = checkCheatList(l); if (!e.length) for (const r of JSON.parse(fs.readFileSync(l.file, 'utf8')).roms) { if (roms.has(r.sha256)) e.push(`${roms.get(r.sha256)} is for the same ROM`); roms.set(r.sha256, l.name); } console.log(e.length ? `FAIL cheats/${l.name}\n` + e.map(x => '  - ' + x).join('\n') : `ok   cheats/${l.name}`); bad += e.length; }
  if (process.env.GITHUB_STEP_SUMMARY && at > 0) { const l = starters.filter(s => s.errors.length).map(s => `- **${s.name}** was refused:\n${s.errors.map(x => '  - ' + x).join('\n')}`); fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Starters\n\n${[...l, report].filter(Boolean).join('\n') || 'No changes.'}\n`); }
  console.log(`${packs.length + starters.length + lists.length} checked`); process.exit(bad ? 1 : 0);
}
