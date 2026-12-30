import test from 'node:test';
import assert from 'node:assert/strict';
import { report, short, toAnsi, headline, icon, fit, width, ago, wrap } from '../src/render.js';

const branch = (name, weather, extra = {}) => ({
  name, weather, ahead: 1, behind: 0, uncommitted: false, lastChange: 0, filesChanged: 1, conflictsWithBase: [], conflictsWith: [], sharesFilesWith: [], ...extra,
});
const f = {
  base: 'main', now: 7200, overlaps: [], mergeWindow: ['calm', 'left'], hidden: { stale: 2, overLimit: 0 },
  branches: [
    branch('calm', 'sunny'), branch('left', 'rain', { conflictsWith: ['right'] }), branch('right', 'rain', { conflictsWith: ['left'], uncommitted: true }),
    branch('doomed', 'storm', { conflictsWithBase: ['src/x.js'] }),
  ],
  collisions: [{ a: 'left', b: 'right', files: ['src/deep/session.ts'] }],
  hotspots: [{ file: 'src/deep/session.ts', count: 1 }, { file: 'src/x.js', count: 1 }],
};
const plain = (columns) => toAnsi(report(f, { columns, repo: 'demo' })).replace(/\x1b\[[\d;]*m/g, '');

test('report fits the terminal at any width', () => {
  for (const c of [50, 80, 120, 200]) for (const row of plain(c).split('\n')) assert.ok(width(row) <= c, `${c}: ${row}`);
});

test('report names the culprits', () => {
  const text = plain(100);
  for (const s of ['Thunderstorm', 'conflicts with main in x.js', 'hits right', 'src/deep/session.ts', 'calm, left', '2 branches with no recent']) assert.ok(text.includes(s), s);
});

test('short output has one line per branch and no escapes', () => {
  const s = short(f);
  assert.equal(s.split('\n').length, 5);
  assert.ok(!s.includes('\x1b'));
});

test('headline covers every situation', () => {
  const only = (patch) => headline({ ...f, branches: [branch('a', 'sunny')], collisions: [], overlaps: [], hotspots: [], ...patch });
  assert.match(headline(f), /^Storm warning: doomed already conflicts with main\. 1 more collision/);
  assert.match(only({}), /^Clear skies/);
  assert.match(only({ overlaps: [{}] }), /^Some cloud/);
  assert.match(only({ collisions: f.collisions }), /^Rain on the way: 1 pair/);
  assert.match(only({ branches: [] }), /^Nothing on the radar/);
});

test('icons are 13 by 5 cells', () => {
  for (const k of ['sunny', 'cloudy', 'rain', 'storm']) {
    assert.equal(icon(k).length, 5);
    for (const row of icon(k)) assert.equal(row.length, 13);
  }
});

test('hostile names cannot reach the terminal', () => {
  const evil = { ...f, branches: [branch('a\x1b[2J', 'sunny')], collisions: [], hotspots: [{ file: 'x\x1b]0;hi\x07', count: 1 }] };
  assert.ok(!/\x1b\[2J|\x1b\]0/.test(toAnsi(report(evil))));
  assert.ok(!short(evil).includes('\x1b'));
});

test('small helpers', () => {
  assert.equal(fit('src/very/long/session.ts', 12, true), '…/session.ts');
  assert.equal(fit('abcdefgh', 5), 'abcd…');
  assert.equal(ago(30), 'just now');
  assert.equal(ago(7200), '2h ago');
  assert.deepEqual(wrap('aa bb cc', 5), ['aa bb', 'cc']);
});
