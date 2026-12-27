// Copies votes from GitHub Discussions into votes.json, and opens a discussion for each new remaster.
// A thumbs-up is a vote for, a thumbs-down a vote against. Runs in GitHub Actions; see .github/workflows.
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url'; import { ROOT, findPacks } from './check.mjs';
const CATEGORY = process.env.VOTE_CATEGORY || 'Remasters';

export async function syncVotes({ gql, owner, name, packs, votes }) {
  const repo = (await gql(`query($o:String!,$n:String!){repository(owner:$o,name:$n){id hasDiscussionsEnabled discussionCategories(first:50){nodes{id name}}}}`, { o: owner, n: name })).repository;
  if (!repo.hasDiscussionsEnabled) throw new Error('Turn on Discussions in the repository settings first.');
  const cat = repo.discussionCategories.nodes.find(c => c.name === CATEGORY) || repo.discussionCategories.nodes.find(c => c.name === 'General'); if (!cat) throw new Error(`Add a discussion category called ${CATEGORY}.`);
  const out = {};
  for (const p of packs) {
    let v = votes[p.id];
    if (!v?.node) {
      const body = `**${p.name}** by ${p.author}, for ${p.game}.\n\nReact to this post with a thumbs-up if you like this remaster, or a thumbs-down if you don't. The votes decide which version the player picks first.\n\nComments and suggestions are welcome below.`;
      const d = (await gql(`mutation($r:ID!,$c:ID!,$t:String!,$b:String!){createDiscussion(input:{repositoryId:$r,categoryId:$c,title:$t,body:$b}){discussion{id url}}}`, { r: repo.id, c: cat.id, t: `${p.game}: ${p.name}`, b: body })).createDiscussion.discussion; v = { node: d.id, url: d.url };
    }
    const d = (await gql(`query($i:ID!){node(id:$i){... on Discussion{url reactionGroups{content reactors{totalCount}}}}}`, { i: v.node })).node;
    if (!d) { continue; } // the discussion was deleted: a new one is opened next time
    const n = k => d.reactionGroups.find(g => g.content === k)?.reactors.totalCount || 0; out[p.id] = { node: v.node, url: d.url, up: n('THUMBS_UP'), down: n('THUMBS_DOWN') };
  }
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [owner, name] = process.env.GITHUB_REPOSITORY.split('/'), f = path.join(ROOT, 'votes.json');
  const gql = async (query, variables) => { const r = await fetch('https://api.github.com/graphql', { method: 'POST', headers: { authorization: `bearer ${process.env.GITHUB_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) }), j = await r.json(); if (j.errors || !r.ok) throw new Error(j.errors?.[0]?.message || j.message || 'GitHub answered ' + r.status); return j.data; };
  const packs = findPacks().map(p => { const j = JSON.parse(fs.readFileSync(path.join(p.dir, 'pack.json'))), a = path.join(p.dir, 'about.json'); return { ...j, game: (fs.existsSync(a) && JSON.parse(fs.readFileSync(a)).gameTitle) || j.game }; });
  const v = await syncVotes({ gql, owner, name, packs, votes: fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)) : {} }); fs.writeFileSync(f, JSON.stringify(v, null, 1) + '\n'); console.log('votes for', Object.keys(v).length, 'remasters');
}
