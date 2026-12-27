// Builds index.json, the one small file the player reads. Votes from the last sync are kept.
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { ROOT, findPacks } from './check.mjs';
const read = f => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
export function buildIndex(root = ROOT) {
  const votes = read(path.join(root, 'votes.json')) || {}, games = new Map();
  for (const p of findPacks(root)) {
    const j = read(path.join(p.dir, 'pack.json')), a = read(path.join(p.dir, 'about.json')) || {}, v = votes[j.id] || {};
    const g = games.get(p.game) || { id: p.game, title: a.gameTitle || j.game, headerTitles: [], packs: [] }; games.set(p.game, g); if (!g.headerTitles.includes(j.game)) g.headerTitles.push(j.game);
    g.packs.push({ id: j.id, name: j.name, author: j.author, version: j.version, licence: j.licence, style: j.style, about: a.about, coverage: j.coverage || 0, recommended: !!a.recommended, roms: j.roms, path: `packs/${p.game}/${p.name}/`, votes: { up: v.up || 0, down: v.down || 0 }, discussion: v.url });
  }
  return { format: 1, games: [...games.values()] };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const i = buildIndex(); fs.writeFileSync(path.join(ROOT, 'index.json'), JSON.stringify(i, null, 1) + '\n'); console.log(`index.json: ${i.games.length} games, ${i.games.reduce((n, g) => n + g.packs.length, 0)} remasters`); }
