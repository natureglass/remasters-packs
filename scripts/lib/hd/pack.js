// The remaster pack format: reading, writing and checking. Shared with the packs repo's checks.
import { unzipSync, zipSync, strToU8, strFromU8 } from '../../vendor/fflate.js';

export const FORMAT = 1;
export const LIMITS = { bytes: 96 * 1024 * 1024, files: 2000, image: 16384, scale: 8 };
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
      colors(f.colors, wf);
      if (alive.has(o.id) && (f.hd === undefined || f.hd.length === 0)) return; // only there for its effect
      if (!Array.isArray(f.hd) || !f.hd.length || f.hd.length > 64) return say(`${wf}: needs 1 to 64 pictures`);
      f.hd.forEach(h => { if (!Array.isArray(h) || !int(h[1], 0, LIMITS.image) || !int(h[2], 0, LIMITS.image) || !int(h[3], 1, 2044) || !int(h[4], 1, 2044)) say(`${wf}: picture area is not valid`); else file(h[0], wf); });
      if (f.ticks !== undefined && !int(f.ticks, 1, 3600)) say(`${wf}: ticks is not valid`);
    });
  });
  if (p.effects !== undefined && (!Array.isArray(p.effects) || p.effects.length > 300)) say('"effects" is not valid'); else (p.effects || []).forEach((f, i) => {
    const w = `effect ${i + 1}`, num = (v, a, b) => v === undefined || (typeof v === 'number' && v >= a && v <= b);
    const of = [].concat(f?.object ?? []); if (!of.length || of.length > 200) say(`${w}: needs an object`); of.forEach(t => { if (typeof t !== 'string' || !/^\S+(?: \d+(?:-\d+)?)?$/.test(t) || !ids.has(t.split(' ')[0])) say(`${w}: there is no object "${t}"`); }); if (!['explosion', 'trail', 'glow'].includes(f?.effect)) say(`${w}: "${f?.effect}" is not an effect`); else if (f.on !== undefined && !(f.effect === 'explosion' ? ['appear', 'gone'] : ['always']).includes(f.on)) say(`${w}: "on" is not valid`);
    if (!num(f?.size, 0.1, 6) || !num(f?.time, 2, 240) || !num(f?.strength, 0, 2) || !num(f?.angle, 0, 360)) say(`${w}: size, time, strength or angle is not valid`); if (f?.colors !== undefined && (!Array.isArray(f.colors) || f.colors.length !== 3 || f.colors.some(c => !/^[0-9a-f]{6}$/.test(c)))) say(`${w}: colors must be 3 entries`);
  });
  (p.scenes || []).forEach((s, i) => {
    const w = `scene "${s?.id ?? i}"`;
    if (typeof s?.id !== 'string' || !int(s.w, 1, 4096) || !int(s.h, 1, 1024) || !['A', 'B', 'W'].includes(s.plane)) return say(`${w}: id, plane or size is not valid`);
    if (!Array.isArray(s.tiles) || !s.tiles.every(isHash)) say(`${w}: tiles are not valid`);
    if (!Array.isArray(s.map) || s.map.length !== s.w * s.h || s.map.some(v => !int(v, -2, (s.tiles?.length || 0) * 4 - 1))) say(`${w}: map is not valid`);
    if (!Array.isArray(s.colors) || s.colors.length !== 4) say(`${w}: needs 4 palettes`); else s.colors.forEach(c => colors(c, w));
    if (s.scale !== undefined && !int(s.scale, 1, LIMITS.scale)) say(`${w}: scale is not valid`);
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
  return { json, file: async n => { const f = await fetch(new URL(n, base)); if (!f.ok) throw new Error(n + ' could not be downloaded'); return f.blob(); } };
}
export function zipPack(json, files) {
  const z = { 'pack.json': strToU8(JSON.stringify(json)) };
  for (const n in files) z[n] = [files[n], { level: 0 }];
  return zipSync(z);
}

export const hexColor = c => c ? [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)] : null;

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
  if (j.objects.some(o => !o.frames?.length || o.frames.some(f => f.pieces.some(q => !hash(q[0]))))) e.push('an object is not valid'); if (j.scenes.some(s => s.tiles.some(h => !hash(h)))) e.push('a background is not valid'); if (j.recordings.some((r, i) => !Array.isArray(r.pads) || (r.from !== undefined && !(Number.isInteger(r.from) && r.from >= -1 && r.from < i)))) e.push('a recording is not valid'); const names = new Set(j.sheets.map(g => g.name)), codes = new Set(j.sheets.map(g => g.code)); if (!j.sheets.length || j.sheets.some(g => !/^(sprites|walls|scenes|letters)-\d+$/.test(g.name) || !/^[0-9a-z]{5}$/.test(g.code || '') || !Array.isArray(g.items) || !g.items.length)) e.push('a sheet is not valid'); else if (names.size < j.sheets.length || codes.size < j.sheets.length) e.push('two sheets have the same name or code'); if (j.recordings.some(r => r.state || r.begin)) e.push('recordings must start at power-on: a saved state holds parts of the game');
  if (/"(px|blob|image|state|begin|sram)":/.test(JSON.stringify({ ...j, sheets: [] }))) e.push('starters may not hold pictures or saved states'); return e;
}
// The sheets of a set that others use may not change: people have saved them, and may be painting them right now.
export function checkGrown(was, now) {
  if (was?.format !== now?.format) return []; const e = [], same = g => JSON.stringify([g.kind, g.size, g.items]); const at = new Map(now.sheets.map(g => [g.code, g]));
  for (const g of was.sheets) { const n = at.get(g.code); if (!n) e.push(`sheet ${g.name}-${g.code} is gone`); else if (n.name !== g.name || same(n) !== same(g)) e.push(`sheet ${g.name}-${g.code} was changed`); } for (const r of was.roms) if (!now.roms.some(q => q.sha256 === r.sha256)) e.push(`it no longer covers ${r.label}`);
  return e.length ? [...e.slice(0, 5), 'sheets that are published stay the same, and new ones come after them. Load the newest starter in the Studio first, and then save yours'] : e;
}
