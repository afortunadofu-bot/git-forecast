import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { GitError } from './git.js';

// One result of merge-tree --stdin --name-only --no-messages, NUL separated:
//   <1 clean | 0 conflict> <tree> [file...] <empty>
// Returns null while the text is still incomplete.
export function takeResult(text) {
  const status = text.indexOf('\0');
  const tree = text.indexOf('\0', status + 1);
  if (status < 0 || tree < 0) return null;
  const files = [];
  let at = tree + 1;
  for (;;) {
    const end = text.indexOf('\0', at);
    if (end < 0) return null;
    if (end === at) break;
    files.push(text.slice(at, end));
    at = end + 1;
  }
  return {
    result: { clean: text.slice(0, status).trim() === '1', tree: text.slice(status + 1, tree), files: [...new Set(files)] },
    rest: text.slice(at + 1),
  };
}

// Many merges through one long-lived git process. If git sits on its answers
// (output buffering differs between versions), closing its input makes it hand
// them over, and later merges get a process each.
export class Merger {
  constructor(git, { patience = 5000 } = {}) {
    Object.assign(this, { git, patience, waiting: [], child: null });
  }

  #start() {
    const child = spawn('git', ['merge-tree', '--write-tree', '--allow-unrelated-histories', '--name-only', '--no-messages', '--stdin'], {
      cwd: this.git.cwd, env: this.git.env, windowsHide: true,
    });
    const jobs = [];
    let buf = '';
    let err = '';
    child.jobs = jobs;
    child.arm = () => {
      clearTimeout(child.timer);
      if (jobs.length) child.timer = setTimeout(() => this.#retire(child), this.patience);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      for (let r; jobs.length && (r = takeResult(buf)); buf = r.rest) jobs.shift().resolve(r.result);
      child.arm();
    });
    child.stderr.on('data', (d) => (err += d));
    child.stdin.on('error', () => {});
    child.done = new Promise((resolve) => {
      const finish = (message) => {
        clearTimeout(child.timer);
        if (this.child === child) this.child = null;
        for (const j of jobs.splice(0)) j.reject(new GitError(`git merge-tree failed: ${message}`));
        resolve();
      };
      child.on('error', (e) => finish(e.message));
      child.on('close', (code) => finish(err.trim() || `exit code ${code}`));
    });
    return child;
  }

  #retire(child) {
    if (this.child === child) this.child = null;
    child.stdin.end();
  }

  merge(a, b) {
    this.child ??= this.#start();
    const { child } = this;
    return new Promise((resolve, reject) => {
      child.jobs.push({ resolve, reject });
      child.stdin.write(`${a} ${b}\n`);
      child.arm();
    });
  }

  async close() {
    const { child } = this;
    if (!child) return;
    this.#retire(child);
    await child.done;
  }
}

// git commit-tree without the process: a commit object in the sandbox.
export function writeMerge(git, tree, parents) {
  const who = 'git-forecast <git-forecast@localhost> 0 +0000';
  const body = `tree ${tree}\n${parents.map((p) => `parent ${p}\n`).join('')}author ${who}\ncommitter ${who}\n\nforecast\n`;
  const object = Buffer.from(`commit ${Buffer.byteLength(body)}\0${body}`);
  const oid = createHash(tree.length === 64 ? 'sha256' : 'sha1').update(object).digest('hex');
  const dir = path.join(git.env.GIT_OBJECT_DIRECTORY, oid.slice(0, 2));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, oid.slice(2)), deflateSync(object));
  return oid;
}
