import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { Git, GitError, mapLimit } from './git.js';
import { Merger, writeMerge } from './merger.js';

const DAY = 86400;
const PARALLEL = 4;

export function parseVersion(text) {
  const m = /(\d+)\.(\d+)/.exec(text);
  return m ? Number(m[1]) * 1000 + Number(m[2]) : 0;
}

export function parseWorktrees(text) {
  return text.split('\0\0').map((block) => {
    const w = {};
    for (const line of block.split('\0')) {
      const sp = line.indexOf(' ');
      if (line) w[sp < 0 ? line : line.slice(0, sp)] = sp < 0 ? true : line.slice(sp + 1);
    }
    return w;
  }).filter((w) => w.worktree);
}

// All refs in one call, because spawning git is the slow part.
async function readRefs(git) {
  const out = await git.text(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(symref)', 'refs/heads', 'refs/remotes']);
  return new Map(out.split('\n').filter(Boolean).map((line) => {
    const [ref, oid, time, symref] = line.split('\0');
    return [ref, { oid, time: Number(time), symref }];
  }));
}

async function findBase(git, refs, wanted) {
  if (wanted) {
    const r = await git.run(['rev-parse', '--verify', '--quiet', '--end-of-options', `${wanted}^{commit}`], { ok: [0, 1, 128] });
    if (r.code !== 0) throw new GitError(`no such branch or commit: ${wanted}`);
    return { name: wanted, branch: wanted, oid: r.stdout.trim() };
  }
  const names = ['main', 'master', 'trunk', 'develop'];
  const head = refs.get('refs/remotes/origin/HEAD')?.symref;
  if (head) names.unshift(head.replace('refs/remotes/origin/', ''));
  for (const name of new Set(names)) {
    const local = refs.get(`refs/heads/${name}`)?.oid;
    const remote = refs.get(`refs/remotes/origin/${name}`)?.oid;
    if (local && remote && local !== remote) {
      // A local main that nobody pulled lately gives a stale forecast.
      const behind = await git.run(['merge-base', '--is-ancestor', local, remote], { ok: [0, 1] });
      if (behind.code === 0) return { name: `origin/${name}`, branch: name, oid: remote };
    }
    if (local) return { name, branch: name, oid: local };
    if (remote) return { name: `origin/${name}`, branch: name, oid: remote };
  }
  throw new GitError('could not find a main branch, pass one with --base <branch>');
}

// Commit a worktree's uncommitted state (new files included) into the sandbox,
// using a copy of its index. Returns null when there is nothing uncommitted.
async function snapshot(git, dir, head, i) {
  const [index, headTree] = (await git.text(['rev-parse', '--path-format=absolute', '--git-path', 'index', `${head}^{tree}`], { cwd: dir })).split(/\r?\n/);
  const copy = path.join(git.tmp, `index-${i}`);
  if (existsSync(index)) copyFileSync(index, copy);
  const env = { GIT_INDEX_FILE: copy };
  await git.run(['-c', 'core.safecrlf=false', '-c', 'advice.addEmbeddedRepo=false', 'add', '--all', '--ignore-errors'], { cwd: dir, env, ok: [0, 1] });
  // An unresolved merge in progress cannot be written as a tree.
  const tree = await git.run(['write-tree'], { cwd: dir, env, ok: [0, 128] });
  if (tree.code !== 0) return null;
  const oid = tree.stdout.trim();
  if (oid === headTree) return null;
  return git.text(['commit-tree', oid, '-p', head, '-m', 'uncommitted work']);
}

async function collect(git, refs, base, { remotes, dirty }) {
  const items = new Map();
  for (const [ref, { oid, time, symref }] of refs) {
    if (symref || (!remotes && !ref.startsWith('refs/heads/'))) continue; // symref: origin/HEAD
    const name = ref.replace(/^refs\/(heads|remotes)\//, '');
    items.set(name, { name, oid, time, dirty: false, worktree: null });
  }
  if (remotes) {
    for (const [name, it] of items) {
      const local = items.get(name.slice(name.indexOf('/') + 1));
      if (local && local !== it && local.oid === it.oid) items.delete(name);
    }
  }

  const trees = parseWorktrees((await git.run(['worktree', 'list', '--porcelain', '-z'])).stdout)
    .filter((w) => !w.bare && !w.prunable && w.HEAD && !/^0+$/.test(w.HEAD) && existsSync(w.worktree));
  await mapLimit(trees, PARALLEL, async (w, i) => {
    const branch = typeof w.branch === 'string' ? w.branch.replace('refs/heads/', '') : null;
    const name = branch ?? `${path.basename(w.worktree)} (detached)`;
    let it = items.get(name);
    if (!it) {
      it = { name, oid: w.HEAD, time: Number(await git.text(['show', '-s', '--format=%ct', w.HEAD])), dirty: false };
      items.set(name, it);
    }
    it.worktree = w.worktree;
    if (!dirty) return;
    const snap = await snapshot(git, w.worktree, w.HEAD, i);
    if (snap) Object.assign(it, { oid: snap, dirty: true, time: Math.floor(Date.now() / 1000) });
  });

  for (const n of new Set([base.name, base.branch])) if (items.has(n) && !items.get(n).dirty) items.delete(n);
  return [...items.values()];
}

// Largest group of branches with no conflicts inside it. Exact up to 16.
export function calmGroup(n, conflicts) {
  const adj = Array.from({ length: n }, () => 0);
  for (const [a, b] of conflicts) {
    adj[a] |= 1 << b;
    adj[b] |= 1 << a;
  }
  let best = [];
  const walk = (i, picked, blocked) => {
    if (picked.length + (n - i) <= best.length) return;
    if (i === n) {
      best = picked;
      return;
    }
    if (!(blocked & (1 << i))) walk(i + 1, [...picked, i], blocked | adj[i]);
    walk(i + 1, picked, blocked);
  };
  walk(0, [], 0);
  return best;
}

export async function forecast(cwd, { base: wanted, max = 12, since = 30, remotes = false, dirty = true } = {}) {
  const git = new Git(cwd).open();
  const onExit = () => git.close();
  process.once('exit', onExit);
  let merger;
  try {
    const [version, refs] = await Promise.all([git.text(['version']), readRefs(git)]);
    if (parseVersion(version) < 2040) throw new GitError(`needs git 2.40 or newer, found ${version.replace('git version ', '')}`);
    const base = await findBase(git, refs, wanted);
    const now = Math.floor(Date.now() / 1000);

    const found = (await collect(git, refs, base, { remotes, dirty })).sort((a, b) => b.time - a.time || (a.name < b.name ? -1 : 1));
    const fresh = found.filter((b) => b.dirty || now - b.time <= since * DAY);
    const counted = await mapLimit(fresh, PARALLEL, async (b) => {
      const [behind, ahead] = (await git.text(['rev-list', '--left-right', '--count', `${base.oid}...${b.oid}`])).split(/\s+/).map(Number);
      return { ...b, behind, ahead };
    });
    const unmerged = counted.filter((b) => b.ahead > 0);
    const branches = unmerged.slice(0, max);

    // Everything against base, then every pair.
    const pairs = branches.map((_, i) => [-1, i]);
    for (let i = 0; i < branches.length; i++) for (let j = i + 1; j < branches.length; j++) pairs.push([i, j]);
    const oid = (i) => (i < 0 ? base.oid : branches[i].oid);
    merger = new Merger(git);
    const [merges] = await Promise.all([
      Promise.all(pairs.map(([a, b]) => merger.merge(oid(a), oid(b)))),
      mapLimit(branches, PARALLEL, async (b) => {
        let r = await git.run(['diff', '--name-only', '-z', `${base.oid}...${b.oid}`], { ok: [0, 128] });
        if (r.code) r = await git.run(['ls-tree', '-r', '--name-only', '-z', b.oid]); // no shared history
        b.files = r.stdout.split('\0').filter(Boolean);
      }),
    ]);

    const collisions = [];
    const overlaps = [];
    for (const b of branches) Object.assign(b, { hitsBase: [], hits: [], brushes: [] });
    pairs.forEach(([a, b], k) => {
      const m = merges[k];
      if (a < 0) {
        if (!m.clean) branches[b].hitsBase = m.files;
        branches[b].cleanOnBase = m.clean;
        return;
      }
      if (!m.clean) {
        collisions.push({ a: branches[a].name, b: branches[b].name, files: m.files, ia: a, ib: b });
        branches[a].hits.push(branches[b].name);
        branches[b].hits.push(branches[a].name);
      } else {
        const mine = new Set(branches[a].files);
        const files = branches[b].files.filter((f) => mine.has(f));
        if (!files.length) return;
        overlaps.push({ a: branches[a].name, b: branches[b].name, files });
        branches[a].brushes.push(branches[b].name);
        branches[b].brushes.push(branches[a].name);
      }
    });
    for (const b of branches) b.weather = !b.cleanOnBase ? 'storm' : b.hits.length ? 'rain' : b.brushes.length ? 'cloudy' : 'sunny';

    const rank = { storm: 0, rain: 1, cloudy: 2, sunny: 3 };
    const shown = [...branches].sort((x, y) => rank[x.weather] - rank[y.weather] || y.hits.length - x.hits.length); // stable: newest first within a group

    const heat = new Map();
    const bump = (files) => files.forEach((f) => heat.set(f, (heat.get(f) || 0) + 1));
    collisions.forEach((c) => bump(c.files));
    branches.forEach((b) => bump(b.hitsBase));
    const hotspots = [...heat].map(([file, count]) => ({ file, count })).sort((x, y) => y.count - x.count || (x.file < y.file ? -1 : 1));

    // Pairwise clean does not prove the whole group is, so actually merge it.
    const clear = branches.map((b, i) => i).filter((i) => branches[i].cleanOnBase && !branches[i].dirty);
    const at = new Map(clear.map((v, i) => [v, i]));
    const conflicts = collisions.filter((c) => at.has(c.ia) && at.has(c.ib)).map((c) => [at.get(c.ia), at.get(c.ib)]);
    const window = [];
    let tip = base.oid;
    for (const i of calmGroup(clear.length, conflicts)) {
      const b = branches[clear[i]];
      const m = await merger.merge(tip, b.oid);
      if (!m.clean) continue;
      tip = writeMerge(git, m.tree, [tip, b.oid]);
      window.push(b.name);
    }

    return {
      base: base.name,
      now,
      branches: shown.map(({ name, weather, ahead, behind, dirty: d, worktree, time, files, hitsBase, hits, brushes }) => ({
        name, weather, ahead: d ? ahead - 1 : ahead, behind, uncommitted: d, worktree, lastChange: time, filesChanged: files.length, conflictsWithBase: hitsBase, conflictsWith: hits, sharesFilesWith: brushes,
      })),
      collisions: collisions.map(({ a, b, files }) => ({ a, b, files })),
      overlaps,
      hotspots,
      mergeWindow: window,
      hidden: { stale: found.length - fresh.length, overLimit: unmerged.length - branches.length },
    };
  } finally {
    await merger?.close();
    git.close();
    process.removeListener('exit', onExit);
  }
}
