import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Builds whole histories through one `git fast-import`, which keeps the tests
// quick on Windows where every git call costs tens of milliseconds.
export class Repo {
  constructor() {
    this.root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'gf-test-')));
    this.dir = path.join(this.root, 'repo');
    mkdirSync(this.dir);
    this.git('init', '-q', '-b', 'main');
    this.git('config', 'core.autocrlf', 'false');
    this.now = Math.floor(Date.now() / 1000) - 3600;
    this.stream = '';
    this.marks = 0;
  }
  git(...args) {
    return execFileSync('git', args, { cwd: this.dir, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();
  }
  // files: { path: content | null to delete }
  commit(branch, files, { from, time = this.now } = {}) {
    const mark = ++this.marks;
    this.stream += `commit refs/heads/${branch}\nmark :${mark}\ncommitter T <t@example.com> ${time} +0000\ndata 1\nx\n`;
    if (from) this.stream += `from :${from}\n`;
    for (const [p, c] of Object.entries(files)) {
      this.stream += c === null ? `D ${p}\n` : `M 100644 inline ${p}\ndata ${Buffer.byteLength(c)}\n${c}\n`;
    }
    this.stream += '\n';
    return mark;
  }
  build() {
    execFileSync('git', ['fast-import', '--quiet'], { cwd: this.dir, input: this.stream });
    this.stream = '';
    this.git('reset', '-q', '--hard');
    return this;
  }
  write(file, text, base = this.dir) {
    writeFileSync(path.join(base, file), text);
  }
  // Every file under .git with a hash of its contents. Not mtimes: git freshens
  // the timestamp of an existing object when asked to store it again.
  fingerprint() {
    const out = [];
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else out.push(`${p} ${createHash('sha1').update(readFileSync(p)).digest('hex')}`);
      }
    };
    walk(path.join(this.dir, '.git'));
    return new Set(out);
  }
  // What appeared, vanished or changed since `before`
  touched(before) {
    const after = this.fingerprint();
    return [...before].filter((x) => !after.has(x)).concat([...after].filter((x) => !before.has(x))).map((x) => x.replace(this.dir, ''));
  }
  remove() {
    rmSync(this.root, { recursive: true, force: true, maxRetries: 5 });
  }
}

export const lines = (n, edits = {}) => Array.from({ length: n }, (_, i) => edits[i] ?? `line ${i}`).join('\n') + '\n';
