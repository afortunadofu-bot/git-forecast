import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { forecast, calmGroup, parseVersion } from '../src/forecast.js';
import { Merger, takeResult, writeMerge } from '../src/merger.js';
import { Git } from '../src/git.js';
import { Repo, lines } from '../test-helpers/repo.js';

function sky(t) {
  const r = new Repo();
  t.after(() => r.remove());
  const base = r.commit('main', { 'a.txt': lines(30), 'b.txt': lines(30), 'c.txt': lines(5), 'd.txt': 'd\n' });
  r.commit('sunny', { 'new.txt': 'hi\n' }, { from: base });
  r.commit('top', { 'a.txt': lines(30, { 1: 'top' }) }, { from: base });
  r.commit('bottom', { 'a.txt': lines(30, { 28: 'bottom' }) }, { from: base });
  r.commit('left', { 'b.txt': lines(30, { 10: 'left' }) }, { from: base });
  r.commit('right', { 'b.txt': lines(30, { 10: 'right' }) }, { from: base });
  r.commit('doomed', { 'c.txt': lines(5, { 2: 'doomed' }) }, { from: base });
  r.commit('merged', { 'd.txt': 'd\n' }, { from: base });
  r.commit('main', { 'c.txt': lines(5, { 2: 'main moved on' }) }, { from: base });
  return r.build();
}
const by = (f) => Object.fromEntries(f.branches.map((b) => [b.name, b]));

describe('forecast', { concurrency: 4 }, () => {
test('each kind of weather', async (t) => {
  const r = sky(t);
  const before = r.fingerprint();
  const f = await forecast(r.dir);
  const b = by(f);
  assert.equal(f.base, 'main');
  assert.equal(b.sunny.weather, 'sunny');
  assert.equal(b.top.weather, 'cloudy');
  assert.deepEqual(b.top.sharesFilesWith, ['bottom']);
  assert.equal(b.left.weather, 'rain');
  assert.deepEqual(b.left.conflictsWith, ['right']);
  assert.equal(b.doomed.weather, 'storm');
  assert.deepEqual(b.doomed.conflictsWithBase, ['c.txt']);
  assert.equal(b.doomed.behind, 1);
  assert.deepEqual(f.collisions, [{ a: 'left', b: 'right', files: ['b.txt'] }]);
  assert.deepEqual(f.hotspots.map((h) => h.file), ['b.txt', 'c.txt']);
  // one of left/right, and never the one that conflicts with main
  assert.ok(f.mergeWindow.includes('left') !== f.mergeWindow.includes('right'));
  assert.ok(!f.mergeWindow.includes('doomed'));
  for (const n of ['sunny', 'top', 'bottom']) assert.ok(f.mergeWindow.includes(n));
  assert.deepEqual(r.touched(before), []);

  // Now do it for real, with plain git: the promised window must hold.
  for (const name of f.mergeWindow) r.git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'merge', '-q', '--no-edit', name);
  assert.equal(r.git('status', '--porcelain'), '');
});

test('uncommitted work counts, new files included, and .git is untouched', async (t) => {
  const r = new Repo();
  t.after(() => r.remove());
  const base = r.commit('main', { 'a.txt': lines(10) });
  r.commit('agent-1', { 'x.txt': '1\n' }, { from: base });
  r.commit('agent-2', { 'y.txt': '2\n' }, { from: base });
  r.build();
  const one = path.join(r.root, 'one');
  const two = path.join(r.root, 'two 二');
  r.git('worktree', 'add', '-q', one, 'agent-1');
  r.git('worktree', 'add', '-q', two, 'agent-2');
  assert.deepEqual((await forecast(r.dir)).collisions, []);

  r.write('a.txt', lines(10, { 4: 'one' }), one);
  r.write('a.txt', lines(10, { 4: 'two' }), two);
  r.write('brand-new.txt', 'from one\n', one);
  r.write('brand-new.txt', 'from two\n', two);
  const before = r.fingerprint();
  const f = await forecast(r.dir);
  assert.deepEqual(f.collisions[0].files.sort(), ['a.txt', 'brand-new.txt']);
  assert.equal(by(f)['agent-1'].uncommitted, true);
  assert.equal(by(f)['agent-1'].ahead, 1, 'the snapshot is not counted as a commit');
  assert.deepEqual(f.mergeWindow, [], 'cannot merge what is not committed');
  assert.deepEqual(r.touched(before), []);
  assert.deepEqual((await forecast(r.dir, { dirty: false })).collisions, []);
});

test('uncommitted work on main itself, and detached worktrees', async (t) => {
  const r = new Repo();
  t.after(() => r.remove());
  const base = r.commit('main', { 'a.txt': lines(10) });
  r.commit('feature', { 'a.txt': lines(10, { 4: 'feature' }) }, { from: base });
  r.build();
  const loose = path.join(r.root, 'loose');
  r.git('worktree', 'add', '-q', '--detach', loose, 'main');
  r.write('z.txt', 'z\n', loose);
  r.write('a.txt', lines(10, { 4: 'main wip' }));
  const b = by(await forecast(r.dir));
  assert.deepEqual(b.main.conflictsWith, ['feature']);
  assert.equal(b['loose (detached)'].weather, 'sunny');
});

test('a git that buffers its answers gives the same result', async (t) => {
  const r = new Repo();
  t.after(() => r.remove());
  const base = r.commit('main', { 'a.txt': lines(10) });
  r.commit('one', { 'a.txt': lines(10, { 4: 'one' }) }, { from: base });
  r.commit('two', { 'a.txt': lines(10, { 4: 'two' }) }, { from: base });
  r.commit('three', { 'c.txt': 'c\n' }, { from: base });
  r.build();
  const git = new Git(r.dir).open();
  t.after(() => git.close());
  const merger = new Merger(git, { patience: 0 }); // give up on streaming at once
  const clean = await merger.merge('one', 'three');
  assert.equal((await merger.merge('one', 'two')).clean, false);
  const oid = writeMerge(git, clean.tree, [r.git('rev-parse', 'one'), r.git('rev-parse', 'three')]);
  assert.equal(await git.text(['cat-file', '-t', oid]), 'commit');
  assert.equal(await git.text(['rev-parse', `${oid}^2`]), r.git('rev-parse', 'three'));
  assert.equal((await merger.merge(oid, 'two')).clean, false);
  await assert.rejects(merger.merge('one', 'no-such-branch'), /merge-tree/);
  await merger.close();
});

test('old branches, limits, unrelated history, delete against edit', async (t) => {
  const r = new Repo();
  t.after(() => r.remove());
  const base = r.commit('main', { 'a.txt': lines(10), 'sp ace 檔.txt': lines(10) });
  r.commit('ancient', { 'q.txt': 'q\n' }, { from: base, time: r.now - 90 * 86400 });
  r.commit('edit', { 'sp ace 檔.txt': lines(10, { 1: 'edit' }) }, { from: base });
  r.commit('delete', { 'sp ace 檔.txt': null }, { from: base });
  r.commit('island', { 'island.txt': 'no shared history\n' });
  r.build();
  const f = await forecast(r.dir);
  assert.equal(f.hidden.stale, 1);
  assert.equal(by(f).island.weather, 'sunny');
  assert.deepEqual(f.collisions, [{ a: 'delete', b: 'edit', files: ['sp ace 檔.txt'] }]);
  assert.equal((await forecast(r.dir, { max: 1 })).hidden.overLimit, 2);
  assert.equal((await forecast(r.dir, { since: 365 })).hidden.stale, 0);
});

test('a stale local main is replaced by origin/main', async (t) => {
  const r = new Repo();
  t.after(() => r.remove());
  const base = r.commit('main', { 'a.txt': lines(10) });
  r.commit('feature', { 'a.txt': lines(10, { 4: 'feature' }) }, { from: base });
  r.commit('upstream', { 'a.txt': lines(10, { 4: 'upstream' }) }, { from: base });
  r.build();
  r.git('update-ref', 'refs/remotes/origin/main', 'upstream');
  r.git('branch', '-qD', 'upstream');
  const f = await forecast(r.dir);
  assert.equal(f.base, 'origin/main');
  assert.equal(by(f).feature.weather, 'storm');
});

test('clear errors, and the temp directory is removed', async (t) => {
  const r = new Repo();
  t.after(() => r.remove());
  r.commit('main', { 'a.txt': 'a\n' });
  r.build();
  await assert.rejects(forecast(r.root), /not inside a git repository/);
  await assert.rejects(forecast(r.dir, { base: 'nope' }), /no such branch or commit: nope/);
  await assert.rejects(forecast(r.dir, { base: '--output=x' }), /no such branch/);
  assert.deepEqual((await forecast(r.dir)).branches, []);

  const git = new Git(r.dir).open();
  const { tmp } = git;
  assert.ok(existsSync(tmp));
  git.close();
  assert.ok(!existsSync(tmp));
});

});

test('calmGroup finds the largest conflict-free set', () => {
  assert.deepEqual(calmGroup(4, [[0, 1], [0, 2], [0, 3]]), [1, 2, 3]);
  assert.equal(calmGroup(5, [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]]).length, 2);
  assert.deepEqual(calmGroup(0, []), []);
});

test('parsers', () => {
  assert.equal(parseVersion('git version 2.53.0.windows.2'), 2053);
  const two = '0\0aaa\0f.txt\0\x001\0bbb\0\0';
  const first = takeResult(two);
  assert.deepEqual(first.result, { clean: false, tree: 'aaa', files: ['f.txt'] });
  assert.deepEqual(takeResult(first.rest), { result: { clean: true, tree: 'bbb', files: [] }, rest: '' });
  for (let i = 0; i < 13; i++) assert.equal(takeResult(two.slice(0, i)), null, `cut at ${i}`);
});
