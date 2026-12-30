#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { forecast } from '../src/forecast.js';
import { report, short, toAnsi } from '../src/render.js';

const HELP = `git-forecast - a weather forecast for merge conflicts

Usage
  git forecast [options]

Options
  --base <branch>   forecast merges into this branch (default: main, master, ...)
  --max <n>         most branches to include, 1-20 (default 12)
  --since <days>    ignore branches older than this (default 30)
  --remotes         include remote-tracking branches
  --committed       ignore uncommitted changes in worktrees
  --short           one line per branch
  --json            everything, as JSON
  --check           exit with code 1 if anything conflicts
  -C <path>         run as if started in <path>
  -v, --version
  -h, --help

Weather
  Sunny           merges cleanly, and nobody else touches its files
  Partly cloudy   merges cleanly, but shares files with another branch
  Rain            will conflict with another branch once one of them lands
  Thunderstorm    conflicts with the base branch right now

Read-only: merges are simulated in a temp directory, never in your repository.
`;

function fail(msg, code = 2) {
  console.error(`git-forecast: ${msg}`);
  process.exit(code);
}

let opt;
try {
  opt = parseArgs({
    options: {
      base: { type: 'string' }, max: { type: 'string', default: '12' }, since: { type: 'string', default: '30' },
      remotes: { type: 'boolean' }, committed: { type: 'boolean' }, short: { type: 'boolean' }, json: { type: 'boolean' },
      check: { type: 'boolean' }, dir: { type: 'string', short: 'C', default: '.' },
      version: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' },
    },
  }).values;
} catch (e) {
  fail(e.message);
}

if (opt.help) {
  console.log(HELP);
  process.exit(0);
}
if (opt.version) {
  console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
  process.exit(0);
}
const max = Number(opt.max);
const since = Number(opt.since);
if (!Number.isInteger(max) || max < 1 || max > 20) fail('--max must be a whole number from 1 to 20');
if (!(since > 0)) fail('--since must be a number of days');

for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130)); // still runs the temp cleanup
try {
  const cwd = path.resolve(opt.dir);
  const f = await forecast(cwd, { base: opt.base, max, since, remotes: opt.remotes, dirty: !opt.committed });
  const color = process.env.FORCE_COLOR ? process.env.FORCE_COLOR !== '0' : process.stdout.isTTY && !process.env.NO_COLOR;
  if (opt.json) console.log(JSON.stringify(f, null, 2));
  else if (opt.short || !color) console.log(short(f));
  else {
    const rich = process.platform === 'win32' || /truecolor|24bit/i.test(process.env.COLORTERM || '') || /iTerm|vscode|WezTerm|ghostty/.test(process.env.TERM_PROGRAM || '');
    console.log(toAnsi(report(f, { columns: process.stdout.columns || 80, repo: path.basename(cwd) }), rich));
  }
  if (opt.check && f.branches.some((b) => b.weather === 'storm' || b.weather === 'rain')) process.exitCode = 1;
} catch (e) {
  fail(e.message);
}
