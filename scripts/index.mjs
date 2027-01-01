// Builds index.json, the one small file the player reads. Votes from the last sync are kept.
import fs from 'fs'; import crypto from 'crypto'; import path from 'path'; import { fileURLToPath } from 'url'; import { ROOT, findPacks, findStarters, findCheats } from './check.mjs'; import { openPads, stagesFrom } from './lib/hd/pack.js';
const read = f => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
// the picture for the list of games: preview.webp or preview.png in the folder. The code behind it changes with the picture
const preview = dir => { const n = ['preview.webp', 'preview.png'].find(n => fs.existsSync(path.join(dir, n))); return n && `${n}?${crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, n))).digest('hex').slice(0, 8)}`; };
export function buildIndex(root = ROOT) {
  const votes = read(path.join(root, 'votes.json')) || {}, games = new Map();
  for (const p of findPacks(root)) {
    const j = read(path.join(p.dir, 'pack.json')), a = read(path.join(p.dir, 'about.json')) || {}, v = votes[j.id] || {};
    const g = games.get(p.game) || { id: p.game, title: a.gameTitle || j.game, headerTitles: [], packs: [] }; games.set(p.game, g); if (a.home) g.home = a.home; if (!g.headerTitles.includes(j.game)) g.headerTitles.push(j.game);
    g.packs.push({ id: j.id, name: j.name, author: j.author, version: j.version, licence: j.licence, style: j.style, about: a.about, preview: preview(p.dir), coverage: j.coverage || 0, ...(j.addon ? { addon: j.addon.name, ...(j.addon.rom ? { cartridge: true } : {}) } : {}), ...(j.stages ? { stages: j.stages } : {}), ...(j.cheats ? { cheats: j.cheats } : {}), recommended: !!a.recommended, roms: j.roms, path: `packs/${p.game}/${p.name}/`, votes: { up: v.up || 0, down: v.down || 0 }, discussion: v.url });
  }
  const starters = findStarters(root).map(s => { const j = read(path.join(s.dir, 'starter.json')), stages = read(path.join(s.dir, 'stages.json')) || stagesFrom((j.recordings || []).map(r => ({ ...r, pads: openPads(r.pads) })), j.levels); return { id: s.name, game: j.game, about: j.about, author: j.author, roms: j.roms, sheets: j.sheets.length, rev: `${j.sheets.length}-${j.sheets.at(-1).code}`, path: `starters/${s.name}/starter.json`, ...(stages ? { stages } : {}) }; });
  const cheats = findCheats(root).map(({ file }) => { const j = read(file); return { game: j.game, roms: j.roms.map(r => r.sha256), list: j.cheats }; });
  return { format: 1, games: [...games.values()], starters, cheats };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const i = buildIndex(); fs.writeFileSync(path.join(ROOT, 'index.json'), JSON.stringify(i, null, 1) + '\n'); console.log(`index.json: ${i.games.length} games, ${i.games.reduce((n, g) => n + g.packs.length, 0)} remasters, ${i.starters.length} starters`); }
