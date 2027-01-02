// The remaster pack format: reading, writing and checking. Shared with the packs repo's checks.
import { unzipSync, zipSync, zlibSync, unzlibSync, strToU8, strFromU8 } from '../../vendor/fflate.js';

export const FORMAT = 1;
export const LIMITS = { bytes: 96 * 1024 * 1024, files: 2000, image: 16384, scale: 8, addon: 2 * 1024 * 1024 };
// How fast the main processor may run: 1 is the speed of the console
export const SPEEDS = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2];
export const speedOk = v => v !== 1 && SPEEDS.includes(v);
const IMG = /^(img|music)\/[A-Za-z0-9._ \/-]+\.(png|webp|ogg|mp3|m4a|wav)$/;
const CHANNELS = ['fm1', 'fm2', 'fm3', 'fm4', 'fm5', 'fm6', 'psg1', 'psg2', 'psg3', 'noise'];
export const channelMask = list => (list || []).reduce((m, c) => m | (1 << CHANNELS.indexOf(c)), 0);
export { CHANNELS };

export async function sha256(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Brings any common dump (.bin, .md, .gen, .smd, byte-swapped) to one layout, so hashes agree.
export function normaliseRom(src) {
  let r = src;
  const text = (o, n) => String.fromCharCode(...r.subarray(o, o + n));
  if (text(0x100, 4) !== 'SEGA' && r.length % 1024 === 512) {
    const body = r.subarray(512), out = new Uint8Array(body.length);
    for (let b = 0; b + 0x4000 <= body.length; b += 0x4000)
      for (let i = 0; i < 0x2000; i++) { out[b + i * 2 + 1] = body[b + i]; out[b + i * 2] = body[b + 0x2000 + i]; }
    r = out;
  }
  if (text(0x100, 4) === 'ESAG') {
    const out = new Uint8Array(r.length);
    for (let i = 0; i + 1 < r.length; i += 2) { out[i] = r[i + 1]; out[i + 1] = r[i]; }
    r = out;
  }
  return r === src ? src.slice() : r;
}
export function romInfo(r) {
  const text = (o, n) => String.fromCharCode(...r.subarray(o, o + n)).replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim();
  const isMd = text(0x100, 16).includes('SEGA');
  return { isMd, title: text(0x150, 48) || text(0x120, 48), serial: text(0x180, 14), region: text(0x1f0, 3), six: text(0x190, 16).includes('6') /* made for the pad with six buttons */ };
}

// Finds ROM or pack bytes inside a plain file or a zip.
export function openRomFile(name, bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const f = unzipSync(bytes, { filter: f => /\.(bin|md|gen|smd)$/i.test(f.name) && f.originalSize <= 32 << 20 });
    const n = Object.keys(f)[0];
    if (!n) throw new Error('This zip has no Mega Drive ROM inside. Look for a file ending in .bin, .md, .gen or .smd.');
    return { name: n.split('/').pop(), bytes: f[n] };
  }
  return { name, bytes };
}

// Add-ons: something extra for the game itself, such as another level. The cartridge gets longer, and a few places in
// the game change under a condition: 'hd' (HD or Compare is on), or a rule about the game's memory. One of them is enough.
export const ADDON = 'RMADDON1', ADDON_FILE = /^addon\/[A-Za-z0-9._-]+\.addon$/;
const starts = (b, t) => b.length > t.length && [...t].every((c, i) => b[i] === c.charCodeAt(0));
// parts: [{ at, data, when? }], without 'when' for what is there all the time
// stages: a way into what is new, for the Start at button
export function writeAddon({ size, parts, stages, rom }) {
  const head = strToU8(JSON.stringify({ size, ...(stages ? { stages } : {}), ...(rom ? { rom } : {}), parts: parts.map(p => ({ at: p.at, len: p.data.length, ...(p.when ? { when: p.when } : {}), ...(p.rom ? { rom: true } : {}) })) })), body = new Uint8Array(4 + head.length + parts.reduce((n, p) => n + p.data.length, 0));
  new DataView(body.buffer).setUint32(0, head.length); body.set(head, 4); let o = 4 + head.length; for (const p of parts) { body.set(p.data, o); o += p.data.length; }
  const z = zlibSync(body, { level: 9 }), out = new Uint8Array(ADDON.length + z.length); out.set(strToU8(ADDON)); out.set(z, ADDON.length); return out;
}
// Is it there in HD only, or in Classic too?
export const hdOnly = addon => !!addon?.parts.some(p => p.when?.includes('hd'));
export function readAddon(bytes) {
  const bad = m => { throw new Error('This add-on can\'t be used: ' + m); }; if (!starts(bytes, ADDON)) bad('it is not an add-on file.'); if (bytes.length > LIMITS.addon) bad('it is too large.');
  let b, j, at; try { b = unzlibSync(bytes.subarray(ADDON.length), { out: new Uint8Array(LIMITS.addon * 2 + 1) }); const n = new DataView(b.buffer, b.byteOffset).getUint32(0); j = JSON.parse(strFromU8(b.subarray(4, 4 + n))); at = 4 + n; } catch { bad('it is damaged.'); }
  if (!int(j.size, 1 << 16, 1 << 22) || j.size & 0xffff || !Array.isArray(j.parts) || !j.parts.length || j.parts.length > 500) bad('its list is not valid.'); if (j.stages !== undefined && checkStages(j.stages).length) bad('its stages are not valid.'); if (j.rom !== undefined && (!/^[A-Z0-9 .,:'&-]{1,48}$/.test(j.rom?.name || '') || !/^[\w ().,'&-]{1,80}$/.test(j.rom.file || ''))) bad('the name of its cartridge is not valid.'); if (j.rom?.stages !== undefined && checkStages(j.rom.stages).length) bad('the stages of its cartridge are not valid.');
  const rule = w => w === 'hd' || (/^[0-9a-f]{4}$/i.test(w?.ram || '') && [1, 2].includes(w.size ?? 1) && ['==', '!=', '>', '<', '>=', '<='].includes(w.op ?? '==') && Number.isInteger(w.value)); let live = 0;
  const parts = j.parts.map(p => { if (!int(p.at, 0, j.size) || !int(p.len, 1, j.size - p.at) || at + p.len > b.length || (p.when !== undefined && (!Array.isArray(p.when) || !p.when.length || p.when.length > 8 || !p.when.every(rule)))) bad('one of its parts is not valid.'); if (p.when) live += p.len; const data = b.slice(at, at += p.len); return { at: p.at, data, ...(p.when ? { when: p.when } : {}), ...(p.rom ? { rom: true } : {}) }; }), only = parts.filter(p => p.rom);
  if (live > 4096) bad('it changes too much of the game itself.'); return { size: j.size, parts: parts.filter(p => !p.rom), ...(j.stages ? { stages: j.stages } : {}), ...(j.rom ? { rom: { name: j.rom.name, file: j.rom.file, parts: only, ...(j.rom.stages ? { stages: j.rom.stages } : {}) } } : {}) };
}
// A cartridge of its own, with the add-on in it for good, for other emulators and real consoles. Nothing helps it there: the
// parts with a rule are in it all the time, so their code looks at the rule itself. Returns null when an add-on isn't made for that.
export function buildRom(rom, bytes) {
  const a = readAddon(bytes); if (!a.rom) return null; const out = new Uint8Array(Math.max(a.size, rom.length)).fill(0xff), v = new DataView(out.buffer); out.set(rom);
  for (const p of [...a.parts, ...a.rom.parts]) out.set(p.data, p.at); for (const at of [0x120, 0x150]) out.set(strToU8(a.rom.name.padEnd(48)), at); v.setUint32(0x1a4, out.length - 1);
  let sum = 0; for (let i = 0x200; i < out.length; i += 2) sum = sum + v.getUint16(i) & 0xffff; v.setUint16(0x18e, sum); return { name: a.rom.file, data: out };
}
// A cartridge with an add-on travels as one piece: the cartridge, the add-on, its length and a mark.
const TAIL = 'RMJOINED';
export function joinRom(rom, addon) { if (!addon) return rom; const out = new Uint8Array(rom.length + addon.length + 12); out.set(rom); out.set(addon, rom.length); new DataView(out.buffer).setUint32(rom.length + addon.length, addon.length); out.set(strToU8(TAIL), out.length - 8); return out; }
export function splitRom(b) {
  const n = b.length; if (n < 1024 || [...TAIL].some((c, i) => b[n - 8 + i] !== c.charCodeAt(0))) return { rom: b, addon: null };
  const len = new DataView(b.buffer, b.byteOffset).getUint32(n - 12), at = n - 12 - len; return { rom: b.subarray(0, at), addon: b.subarray(at, n - 12) };
}

const isHash = h => typeof h === 'string' && /^[0-9a-f]{16}$/.test(h);
const int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;

// Returns a list of problems in plain words; empty means the pack is fine.
export function checkPack(p, fileNames) {
  const e = [], has = new Set(fileNames || []);
  const say = m => { if (e.length < 40) e.push(m); };
  if (!p || typeof p !== 'object') return ['pack.json is not an object'];
  if (p.format !== FORMAT) say(`format must be ${FORMAT}`);
  for (const k of ['id', 'name', 'version', 'game', 'author', 'licence']) if (typeof p[k] !== 'string' || !p[k].trim() || p[k].length > 200) say(`"${k}" is missing`);
  if (p.id && !/^[a-z0-9-]{2,64}$/.test(p.id)) say('"id" may only use small letters, digits and hyphens');
  if (!int(p.scale, 1, LIMITS.scale)) say(`"scale" must be a whole number from 1 to ${LIMITS.scale}`);
  if (!Array.isArray(p.roms) || !p.roms.length) say('"roms" needs at least one entry');
  else p.roms.forEach((r, i) => { if (typeof r.label !== 'string' || !/^[0-9a-f]{64}$/.test(r.sha256 || '')) say(`roms[${i}] needs a label and a sha256`); });
  if (p.cpu !== undefined && !speedOk(p.cpu)) say('"cpu" must be a number from 1.1 to 2, in steps of 0.1. Leave it out for the speed of the console');
  if (p.area !== undefined && (!Array.isArray(p.area) || !p.area.length || p.area.length > 8 || p.area.some(a => { const [W, H] = a?.of || [], [x, y, w, h] = a?.show || []; return !int(W, 256, 320) || !int(H, 192, 240) || !int(x, 0, W) || !int(y, 0, H) || !int(w, 64, W - x) || !int(h, 64, H - y) || (a.always !== undefined && typeof a.always !== 'boolean'); }))) say('"area" needs 1 to 8 parts of the screen, each with "of" (its size) and "show" (x, y, width and height)');
  if (p.addon !== undefined && (typeof p.addon?.name !== 'string' || !p.addon.name.trim() || p.addon.name.length > 60 || typeof p.addon.file !== 'string' || !ADDON_FILE.test(p.addon.file) || ![undefined, true].includes(p.addon.rom))) say('"addon" needs a name and a file, such as addon/level-5.addon'); else if (p.addon && fileNames && !has.has(p.addon.file)) say(`addon: ${p.addon.file} is missing`);
  if (p.stages !== undefined) checkStages(p.stages).forEach(m => say('"stages": ' + m));
  if (p.cheats !== undefined) checkCheats(p.cheats).forEach(m => say('"cheats": ' + m));
  const file = (f, where) => {
    if (typeof f !== 'string' || !IMG.test(f) || f.includes('..')) say(`${where}: "${f}" is not an allowed file name`);
    else if (fileNames && !has.has(f)) say(`${where}: ${f} is missing`);
  };
  const colors = (c, where) => { if (!Array.isArray(c) || c.length !== 16 || c.some(v => v !== null && !/^[0-9a-f]{6}$/.test(v))) say(`${where}: colors must be 16 entries`); };
  const when = (w, where) => {
    if (w === undefined) return;
    for (const c of Array.isArray(w) ? w : [w])
      if (!c || !/^[0-9a-f]{4}$/i.test(c.ram || '') || ![1, 2].includes(c.size ?? 1) || !['==', '!=', '>', '<', '>=', '<='].includes(c.op ?? '==') || !Number.isInteger(c.value)) say(`${where}: "when" is not valid`);
  };
  const ids = new Set(), alive = new Set((Array.isArray(p.effects) ? p.effects : []).flatMap(f => [].concat(f?.object ?? [])).map(t => String(t).split(' ')[0]));
  (p.objects || []).forEach((o, i) => {
    const w = `object "${o?.id ?? i}"`;
    if (typeof o?.id !== 'string' || ids.has(o.id)) say(`${w}: id is missing or used twice`); ids.add(o?.id);
    when(o?.when, w);
    if (!Array.isArray(o?.frames) || !o.frames.length) return say(`${w}: has no frames`);
    o.frames.forEach((f, k) => {
      const wf = `${w}, frame ${k + 1}`;
      if (!Array.isArray(f.pieces) || !f.pieces.length || f.pieces.length > 80 || f.pieces.some(q => !Array.isArray(q) || !isHash(q[0]) || !int(q[1], 1, 4) || !int(q[2], 1, 4) || !int(q[3], -512, 512) || !int(q[4], -512, 512) || !int(q[5], 0, 3))) say(`${wf}: pieces are not valid`);
      if (!Array.isArray(f.size) || !int(f.size[0], 1, 512) || !int(f.size[1], 1, 512)) say(`${wf}: size is not valid`);
      if (!Array.isArray(f.at) || f.at.length !== 2 || f.at.some(v => typeof v !== 'number' || Math.abs(v) > 512)) say(`${wf}: at is not valid`);
      colors(f.colors, wf); if (f.center !== undefined && !(Array.isArray(f.center) && f.center.length === 2 && f.center.every(v => Number.isFinite(v) && Math.abs(v) <= 512))) say(`${wf}: center is not valid`);
      if (alive.has(o.id) && (f.hd === undefined || f.hd.length === 0)) return; // only there for its effect
      if (!Array.isArray(f.hd) || !f.hd.length || f.hd.length > 64) return say(`${wf}: needs 1 to 64 pictures`);
      f.hd.forEach(h => { if (!Array.isArray(h) || !int(h[1], 0, LIMITS.image) || !int(h[2], 0, LIMITS.image) || !int(h[3], 1, 2044) || !int(h[4], 1, 2044)) say(`${wf}: picture area is not valid`); else file(h[0], wf); });
      if (f.ticks !== undefined && !int(f.ticks, 1, 3600)) say(`${wf}: ticks is not valid`);
    });
  });
  if (p.effects !== undefined && (!Array.isArray(p.effects) || p.effects.length > 300)) say('"effects" is not valid'); else (p.effects || []).forEach((f, i) => {
    const w = `effect ${i + 1}`, num = (v, a, b) => v === undefined || (typeof v === 'number' && v >= a && v <= b);
    const of = [].concat(f?.object ?? []); if (!of.length || of.length > 200) say(`${w}: needs an object`); of.forEach(t => { if (typeof t !== 'string' || !/^\S+(?: \d+(?:-\d+)?)?$/.test(t) || !ids.has(t.split(' ')[0])) say(`${w}: there is no object "${t}"`); }); if (!['explosion', 'trail', 'flame', 'glow'].includes(f?.effect)) say(`${w}: "${f?.effect}" is not an effect`); else if (f.on !== undefined && !(f.effect === 'explosion' ? ['appear', 'gone'] : ['always']).includes(f.on)) say(`${w}: "on" is not valid`);
    if (!num(f?.size, 0.1, 6) || !num(f?.time, 2, 240) || !num(f?.strength, 0, 2) || !num(f?.angle, 0, 360) || !num(f?.rough, 0, 1) || !num(f?.square, 0, 1) || !num(f?.bend, 0, 1) || !num(f?.long, 1, 256) || !num(f?.wide, 1, 128) || !num(f?.x, -128, 128) || !num(f?.y, -128, 128)) say(`${w}: size, time, strength, angle, rough, square, bend, long, wide, x or y is not valid`); if (![undefined, true].includes(f?.fill)) say(`${w}: "fill" can only be true`); if (f?.colors !== undefined && (!Array.isArray(f.colors) || f.colors.length !== 3 || f.colors.some(c => !/^[0-9a-f]{6}$/.test(c)))) say(`${w}: colors must be 3 entries`);
  });
  if (p.atmosphere !== undefined) checkAtmosphere(p.atmosphere, when).forEach(m => say('"atmosphere": ' + m));
  (p.scenes || []).forEach((s, i) => {
    const w = `scene "${s?.id ?? i}"`;
    if (typeof s?.id !== 'string' || !int(s.w, 1, 4096) || !int(s.h, 1, 1024) || !['A', 'B', 'W'].includes(s.plane)) return say(`${w}: id, plane or size is not valid`);
    if (!Array.isArray(s.tiles) || !s.tiles.every(isHash)) say(`${w}: tiles are not valid`);
    if (!Array.isArray(s.map) || s.map.length !== s.w * s.h || s.map.some(v => !int(v, -2, (s.tiles?.length || 0) * 4 - 1))) say(`${w}: map is not valid`);
    if (!Array.isArray(s.colors) || s.colors.length !== 4) say(`${w}: needs 4 palettes`); else s.colors.forEach(c => colors(c, w));
    if (s.scale !== undefined && !int(s.scale, 1, LIMITS.scale)) say(`${w}: scale is not valid`); if (![undefined, true].includes(s.part)) say(`${w}: "part" can only be true`);
    file(s.image, w); when(s.when, w);
  });
  if (p.tiles) {
    file(p.tiles.image, 'tiles');
    (p.tiles.colors || []).forEach(c => colors(c, 'tiles'));
    if (!Array.isArray(p.tiles.list) || p.tiles.list.some(t => !isHash(t[0]) || !int(t[1], 0, LIMITS.image) || !int(t[2], 0, LIMITS.image) || !p.tiles.colors?.[t[3]])) say('tiles: list is not valid');
  }
  (p.music || []).forEach((m, i) => { const w = `music "${m?.name ?? i}"`; file(m?.file, w); if (!m?.when) say(`${w}: needs a "when" rule`); when(m?.when, w); if ((m?.mute || []).some(c => !CHANNELS.includes(c))) say(`${w}: unknown channel`); });
  return e;
}

// Atmosphere: what surrounds the game in a stage. The first one whose 'when' fits is taken. Each part is optional, and so is
// every setting in it: [least, most]. See atmosphere.js.
const GLOW = { strength: [0, 3], near: [0.02, 1.5], beat: [0, 1], speed: [0, 6], of: 2, color: 1, on: ['scenery', 'background', 'both'] };
const AIR = {
  sky: { strength: [0, 2], stars: [0, 1.3], speed: [0, 10], colors: 3 }, planet: { size: [4, 200], x: [-200, 520], y: [-200, 440], speed: [0, 20], colors: 2 }, fog: { strength: [0, 1.5], front: [0, 1], speed: [0, 10], rise: [0, 1], color: 1 },
  beams: { strength: [0, 2], from: [-200, 520], speed: [0, 10], color: 1 }, specks: { strength: [0, 2], size: [0.2, 4], speed: [0, 10], color: 1, kind: ['spores', 'fireflies', 'embers', 'dust', 'bubbles'] }, storm: { strength: [0, 2], every: [1, 60], lit: [0, 3], color: 1 },
  sway: { strength: [0, 3], speed: [0, 5] }, pulse: { strength: [0, 2], every: [60, 500], speed: [0, 6], color: 1 }, lava: { strength: [0, 2], speed: [0, 10], colors: 2 }, lamps: { strength: [0, 2], amount: [0, 2], speed: [0, 6], colors: 3 }, steam: { strength: [0, 1.5], every: [0.3, 30], color: 1 },
  sun: { strength: [0, 2], x: [-100, 420], y: [-100, 340], color: 1 }, meteors: { strength: [0, 2], every: [0.3, 60], color: 1 }, glow: GLOW, glow2: GLOW,
  wormhole: { strength: [0, 1.5], x: [0, 320], y: [0, 240], size: [8, 90], speed: [0, 6], colors: 3 }, waves: { strength: [0, 1.5], every: [5, 60], front: [0, 1.5], colors: 2 }, echo: { strength: [0, 1.5], length: [2, 15], color: 1 },
  light: { dark: [0, 0.95], strength: [0, 3] }, glitter: { strength: [0, 1] }, shadow: { strength: [0, 1] },
};
function checkAtmosphere(l, when) {
  if (!Array.isArray(l) || !l.length || l.length > 100) return ['there should be a list with 1 to 100 of them']; const e = [], hex = c => typeof c === 'string' && /^[0-9a-f]{6}$/.test(c);
  l.forEach((m, i) => {
    const w = m?.name || `number ${i + 1}`; if (!m || typeof m !== 'object') return e.push(`${w} is not valid`); if (m.name !== undefined && (typeof m.name !== 'string' || m.name.length > 40)) e.push(`${w}: its name is not valid`); when(m.when, `atmosphere ${w}`);
    if (m.free !== undefined && (!Array.isArray(m.free) || m.free.length !== 2 || !m.free.every(v => int(v, 0, 120)))) e.push(`${w}: "free" needs two numbers of lines, for the top and the bottom`);
    for (const k in m) { if (['name', 'when', 'free'].includes(k)) continue; const A = AIR[k]; if (!A || !m[k] || typeof m[k] !== 'object') { e.push(`${w}: "${k}" is not a part of an atmosphere`); continue; }
      for (const s in m[k]) { const r = A[s], v = m[k][s], ok = s === 'colors' ? r && Array.isArray(v) && v.length === r && v.every(hex) : s === 'color' || s === 'of' ? r && hex(v) : s === 'kind' || s === 'on' ? r?.includes(v) : r && typeof v === 'number' && v >= r[0] && v <= r[1]; if (!ok) e.push(`${w}: "${s}" of the ${k} is not valid`); } }
  }); return e;
}

// A loaded pack is { json, file(name) -> Promise<Blob> }.
export async function openPackZip(bytes) {
  if (bytes.length > LIMITS.bytes) throw new Error('This pack is over 96 MB.');
  let files;
  try { files = unzipSync(bytes); } catch { throw new Error('This file is not a pack. Packs are .zip files with a pack.json inside.'); }
  const root = Object.keys(files).filter(n => n.split('/').pop() === 'pack.json').sort((a, b) => a.length - b.length)[0];
  if (root === undefined) throw new Error('There is no pack.json in this zip.');
  const base = root.slice(0, -9), get = {};
  for (const n in files) if (n.startsWith(base) && !n.endsWith('/')) get[n.slice(base.length)] = files[n];
  let json; try { json = JSON.parse(strFromU8(get['pack.json'])); } catch { throw new Error('pack.json is damaged and can\'t be read.'); }
  const bad = checkPack(json, Object.keys(get));
  if (bad.length) throw new Error('This pack has problems: ' + bad.slice(0, 3).join('; ') + (bad.length > 3 ? ` and ${bad.length - 3} more.` : '.'));
  return { json, files: get, file: async n => new Blob([get[n]]) };
}
export async function openPackUrl(base) {
  const r = await fetch(new URL('pack.json', base));
  if (!r.ok) throw new Error('The pack could not be downloaded.');
  const json = await r.json(), bad = checkPack(json);
  if (bad.length) throw new Error('This pack has problems: ' + bad[0]);
  // what was fetched is kept, compressed as it came, for as long as the page is open
  const kept = new Map(), get = async n => { const f = await fetch(new URL(n, base)); if (!f.ok) throw new Error(n + ' could not be downloaded'); return f.blob(); };
  return { json, file: n => { if (!kept.has(n)) { const p = get(n); kept.set(n, p); p.catch(() => kept.delete(n)); } return kept.get(n); } };
}
export function zipPack(json, files) {
  const z = { 'pack.json': strToU8(JSON.stringify(json)) };
  for (const n in files) z[n] = [files[n], { level: 0 }];
  return zipSync(z);
}

export const hexColor = c => c ? [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)] : null;

// Button presses: how long each combination was held. Both players in one number.
export const packPads = pads => { const out = []; for (let i = 0; i < pads.length; i += 2) { const v = pads[i] + pads[i + 1] * 65536, n = out.length; if (n && out[n - 2] === v) out[n - 1]++; else out.push(v, 1); } return out; };
export const openPads = l => { let n = 0; for (let i = 1; i < l.length; i += 2) n += l[i]; const out = new Uint16Array(n * 2); let o = 0; for (let i = 0; i < l.length; i += 2) for (let k = 0; k < l[i + 1]; k++, o += 2) { out[o] = l[i]; out[o + 1] = l[i] / 65536; } return out; };

// Stages: a way into every stage of a game. The presses start a new game, and while it loads, its stage number gets
// another value. { pads, at, until, to, ram, size, set, list: [{ name, value }] }: the number is in memory at 'ram' and
// is set in every frame from 'at' up to 'until'; at frame 'to' the player takes over. 'set': whatever else has to change.
export function checkStages(s) {
  const frame = (v, a = 0) => int(v, a, 36000), pads = Array.isArray(s?.pads) && s.pads.length && s.pads.length % 2 === 0 && s.pads.length <= 4000 && s.pads.every((v, i) => i % 2 ? int(v, 1, 36000) : int(v, 0, 2 ** 32 - 1));
  if (!pads) return ['its button presses are not valid']; if (!frame(s.at) || !frame(s.until, s.at + 1) || !frame(s.to, s.until)) return ['its frames are not valid'];
  if (!/^[0-9a-f]{4}$/i.test(s.ram || '') || ![1, 2].includes(s.size ?? 1)) return ['its place in memory is not valid'];
  if (s.set !== undefined && (!Array.isArray(s.set) || s.set.length > 200 || s.set.some(q => !Array.isArray(q) || q.length !== 4 || !frame(q[0]) || !frame(q[1]) || !(int(q[2], 0, 0xffff) || int(q[2], CART, CART + 0x3fffff)) || !int(q[3], 0, 255)))) return ['its memory changes are not valid'];
  if (!Array.isArray(s.list) || !s.list.length || s.list.length > 100 || s.list.some(l => typeof l?.name !== 'string' || !l.name.trim() || l.name.length > 40 || !int(l.value, 0, (s.size ?? 1) === 2 ? 0xffff : 0xff))) return ['its list is not valid']; return [];
}
// The recording that leads to one of them
export function stageRec(s, value) {
  const a = parseInt(s.ram, 16), bytes = (s.size ?? 1) === 2 ? [value >> 8, value & 255] : [value], own = openPads(s.pads), pads = new Uint16Array((s.to + 240) * 2); pads.set(own.subarray(0, pads.length)); return { pads, set: [...(s.set || []), ...bytes.map((v, i) => [s.at, s.until, a + i, v])] };
}
// Reads the stages from recordings: the Studio goes into every stage in the same way, with only one number that differs.
// levels: how many it said it found. Whatever doesn't fit with that is no list of stages.
export function stagesFrom(recs, levels) {
  const by = new Map(); if (!(levels > 1)) return null;
  for (const r of recs) if (!(r.from >= 0) && !r.begin) for (const q of r.set || []) if (q[1] === q[0] + 1 && q[3] < 64) { const k = q[0] + ' ' + q[2]; if (!by.has(k)) by.set(k, []); by.get(k).push([r, q]); }
  for (const l of by.values()) {
    const seen = new Set(l.map(([, q]) => q[3])); if (seen.size !== levels || l.length !== levels) continue; const [[one, [at, , a]]] = l; let n = Math.min(...l.map(([r]) => r.pads.length >> 1)); if (n <= at + 1) continue;
    for (let i = 0; i < n * 2; i++) if (l.some(([r]) => r.pads[i] !== one.pads[i])) { n = i >> 1; break; } if (n <= at + 1) continue; const set = one.set.filter(q => q[0] <= at && !(q[0] === at && q[2] === a)).map(q => [q[0], Math.min(q[1], n), q[2], q[3]]);
    const s = { pads: packPads(one.pads.slice(0, n * 2)), at, until: at + 1, to: n, ram: a.toString(16).toUpperCase().padStart(4, '0'), ...(set.length ? { set } : {}), list: [...seen].sort((x, y) => x - y).map((value, i) => ({ name: `Level ${i + 1}`, value })) }; if (!checkStages(s).length) return s;
  }
  return null;
}

// Cheats: [{ name, codes, off }]. The codes are written as in lists for the Action Replay: FF0834:0027 keeps a number of
// two bytes in place, FF7E55:FF one byte. off: written once when the cheat is switched off. An address that starts with
// FF is in the console's work memory. A lower one is in the cartridge, which is as it was again once the cheat is off.
export const CART = 0x1000000; // added to an address in the cartridge, to tell the two apart
export function openCodes(list) {
  return list.flatMap(t => {
    const s = String(t).trim().toUpperCase(), m = /^\$?([0-9A-F]{6})[ :=]?([0-9A-F]{4}|[0-9A-F]{2})$/.exec(s); if (!m && /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(s)) throw new Error(`${s} is a Game Genie code, which looks different. Look for an Action Replay code of this game, like FF0834:0027.`);
    if (!m) throw new Error(`"${s.slice(0, 30)}" is not a code. It should look like FF0834:0027 or FF7E55:FF.`); const to = parseInt(m[1], 16), ram = to >= 0xff0000; if (!ram && to >= 0x400000) throw new Error(`${s} is not possible: an address starts with FF, or lies in the cartridge, below 400000.`);
    const a = ram ? to - 0xff0000 : to + CART, v = parseInt(m[2], 16); if (m[2].length === 2) return [[a, v]]; if (a & 1) { if (v > 255) throw new Error(`${s} is not possible: a number of two bytes can't start there.`); return [[a, v]]; } return [[a, v >> 8], [a + 1, v & 255]];
  });
}
export function checkCheats(l) {
  if (!Array.isArray(l) || !l.length || l.length > 60) return ['there should be a list with 1 to 60 of them'];
  const codes = c => Array.isArray(c) && c.length > 0 && c.length <= 100 && c.every(t => typeof t === 'string');
  for (const c of l) { if (typeof c?.name !== 'string' || !c.name.trim() || c.name.length > 40) return ['each needs a name of at most 40 characters']; if (!codes(c.codes) || (c.off !== undefined && !codes(c.off))) return [`${c.name}: it needs a list of codes`]; try { openCodes(c.codes); openCodes(c.off || []); } catch (e) { return [`${c.name}: ${e.message}`]; } }
  return [];
}
// A list for one game, as in the cheats folder of the packs repository
export function checkCheatFile(j) { const e = []; if (typeof j?.game !== 'string' || !j.game.trim()) e.push('"game" is missing'); if (!Array.isArray(j?.roms) || !j.roms.length || j.roms.some(r => !/^[0-9a-f]{64}$/.test(r?.sha256 || ''))) e.push('"roms" needs a sha256'); return [...e, ...checkCheats(j?.cheats)]; }

// Conditions on game memory. They are switched off when the ROM revision is not the listed one.
export function whenTrue(w, ram, exact) {
  if (!w) return true;
  if (!exact || !ram) return false;
  return (Array.isArray(w) ? w : [w]).every(c => {
    const a = parseInt(c.ram, 16), v = (c.size ?? 1) === 2 ? (ram[a] << 8) | ram[(a + 1) & 0xffff] : ram[a];
    switch (c.op ?? '==') { case '==': return v === c.value; case '!=': return v !== c.value; case '>': return v > c.value; case '<': return v < c.value; case '>=': return v >= c.value; default: return v <= c.value; }
  });
}

// A starter helps people begin a remaster: descriptions and button presses, never pictures.
export const STARTER = 'remasters-starter', STARTER_FORMAT = 2;
export function checkStarter(j) {
  const e = [], hash = h => typeof h === 'string' && /^[0-9a-f]{16}$/.test(h); if (j?.kind !== STARTER || j.format !== STARTER_FORMAT) return ['This is not a starter'];
  if (!j.game) e.push('"game" is missing'); if (!Array.isArray(j.roms) || !j.roms.length || j.roms.some(r => !/^[0-9a-f]{64}$/.test(r.sha256 || ''))) e.push('"roms" needs a sha256'); for (const k of ['objects', 'scenes', 'tiles', 'walls', 'recordings', 'palettes', 'sheets']) if (!Array.isArray(j[k])) e.push(`"${k}" is missing`); if (e.length) return e;
  if (j.objects.some(o => !o.frames?.length || o.frames.some(f => f.pieces.some(q => !hash(q[0]))))) e.push('an object is not valid'); if (j.scenes.some(s => s.tiles.some(h => !hash(h)))) e.push('a background is not valid'); if (j.recordings.some((r, i) => !Array.isArray(r.pads) || (r.from !== undefined && !(Number.isInteger(r.from) && r.from >= -1 && r.from < i)))) e.push('a recording is not valid'); const names = new Set(j.sheets.map(g => g.name)), codes = new Set(j.sheets.map(g => g.code)); if (!j.sheets.length || j.sheets.some(g => !/^(sprites|walls|scenes|letters)-\d+$/.test(g.name) || !/^[0-9a-z]{5}$/.test(g.code || '') || !Array.isArray(g.items) || !g.items.length)) e.push('a sheet is not valid'); else if (names.size < j.sheets.length || codes.size < j.sheets.length) e.push('two sheets have the same name or code'); if (j.recordings.some(r => r.clock !== undefined && !speedOk(r.clock))) e.push('a recording has a speed that can\'t be used'); if (j.recordings.some(r => r.state || r.begin)) e.push('recordings must start at power-on: a saved state holds parts of the game');
  if (!e.length) { // whatever is on a sheet must be in the lists as well
    const keys = new Set(j.objects.flatMap(o => o.frames.map(frameKey))), ids = { tile: new Set(j.tiles.map(t => t[0])), scene: new Set(j.scenes.map(s => s.id)), wall: new Set(j.walls.map(b => b.id)) }, lost = j.sheets.find(g => g.items.some(it => it.t === 'frame' ? !keys.has(it.key) : !ids[it.t]?.has(it.id))); if (lost) e.push(`sheet ${lost.name} has something on it that is not in the lists`);
    if ([...j.objects.flatMap(o => o.frames.map(f => f.palette)), ...j.scenes.map(s => s.palette), ...j.walls.map(b => b.palette), ...j.tiles.map(t => t[2])].some(i => !j.palettes[i])) e.push('a palette is missing');
  }
  if (/"(px|blob|image|state|begin|sram)":/.test(JSON.stringify({ ...j, sheets: [] }))) e.push('starters may not hold pictures or saved states'); return e;
}
export const frameKey = f => f.pieces.map(q => q.join('.')).sort().join('|');
// A starter that is published only grows. Everybody works with it: people have saved its sheets and may be painting them
// right now. So what is in it stays in its place, letter for letter, and new things come after it.
export function checkGrown(was, now) {
  if (!was) return []; const e = [], S = JSON.stringify, bare = ({ old, ...o }) => S(o); if (now.format !== was.format) return ['it is in another format than the published one'];
  for (const r of was.roms) if (!now.roms.some(q => q.sha256 === r.sha256)) e.push(`it no longer covers ${r.label}`);
  const at = new Map(now.sheets.map(g => [g.code, g])); was.sheets.forEach((g, i) => { const n = at.get(g.code); if (!n) e.push(`sheet ${g.name}-${g.code} is gone`); else if (S(n) !== S(g)) e.push(`sheet ${g.name}-${g.code} was changed`); else if (now.sheets[i] !== n) e.push(`sheet ${g.name}-${g.code} is in another place`); });
  const list = (k, name, same) => { const l = was[k].map((o, i) => i).filter(i => !now[k][i] || !same(was[k][i], now[k][i])); if (l.length) e.push(`${l.length} of the ${was[k].length} published ${name} ${l.length === 1 ? 'is' : 'are'} gone or changed`); };
  list('objects', 'objects', (a, b) => a.id === b.id && a.name === b.name && a.frames.every((f, i) => S(f) === S(b.frames[i]))); const map = (a, b) => bare(a) === bare(b) && !(a.old && !b.old); /* a map may make way for a larger one */ list('scenes', 'backgrounds', map); list('walls', 'pieces of scenery', map);
  for (const [k, name] of [['tiles', 'loose tiles'], ['palettes', 'palettes'], ['recordings', 'recordings']]) list(k, name, (a, b) => S(a) === S(b)); if (was.author && !(now.author || '').includes(was.author)) e.push(`${was.author} is no longer named as the author`);
  if (e.length) return [...e.slice(0, 6), 'what is published stays as it is, and new things come after it. Open the game in the Studio, and use the button under Finish that adds your sheets to the official list'];
  const text = ({ about, game, ...o }) => S(o); if (now.sheets.length === was.sheets.length) return text(was) === text(now) ? [] : ['it adds no new sheets. Only a list with more on it can take the place of the published one'];
  const on = new Set(was.sheets.flatMap(g => g.items.flatMap(things))); return now.sheets.slice(was.sheets.length).filter(g => { const l = g.items.flatMap(things); return l.length && l.every(k => on.has(k)); }).map(g => `everything on sheet ${g.name} is on published sheets already`);
}
const things = it => it.t === 'frame' ? [it.key, ...(it.same || []).map(q => q.key)] : it.t === 'tile' ? [it.id] : [];
// What a new version adds, in words. was: the published one, if there is one
export function grownBy(was, now) {
  const n = k => now[k].length - (was?.[k].length || 0), frames = j => j ? j.objects.reduce((a, o) => a + o.frames.length, 0) : 0, l = [[n('sheets'), 'sheet'], [n('objects'), 'object'], [frames(now) - frames(was), 'picture'], [n('scenes'), 'background'], [n('tiles'), 'loose tile'], [n('walls'), 'piece of scenery', 'pieces of scenery']];
  return l.filter(([v]) => v > 0).map(([v, one, more = one + 's']) => `${v} ${v === 1 ? one : more}`).join(', ');
}
