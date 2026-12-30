import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class GitError extends Error {}

// Every command runs with its object writes redirected to a temp directory. The
// real object store is only an alternate (read-only) source, so a forecast
// leaves nothing behind in the repository.
export class Git {
  constructor(cwd) {
    this.cwd = cwd;
    this.env = {
      ...process.env,
      LC_ALL: 'C',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'git-forecast', GIT_AUTHOR_EMAIL: 'git-forecast@localhost',
      GIT_COMMITTER_NAME: 'git-forecast', GIT_COMMITTER_EMAIL: 'git-forecast@localhost',
    };
  }

  open() {
    let out;
    try {
      out = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir', '--git-path', 'objects'], {
        cwd: this.cwd, env: this.env, stdio: ['ignore', 'pipe', 'pipe'],
      }).toString();
    } catch (e) {
      if (e.code === 'ENOENT') throw new GitError('git is not installed, or not on your PATH');
      throw new GitError(/not a git repository/.test(String(e.stderr)) ? 'not inside a git repository' : String(e.stderr || e.message).trim());
    }
    const [, objects] = out.trim().split(/\r?\n/);
    this.tmp = mkdtempSync(path.join(os.tmpdir(), 'git-forecast-'));
    const sandbox = path.join(this.tmp, 'objects');
    mkdirSync(sandbox);
    const prior = process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
    this.env.GIT_OBJECT_DIRECTORY = sandbox;
    this.env.GIT_ALTERNATE_OBJECT_DIRECTORIES = [objects, prior].filter(Boolean).join(path.delimiter);
    return this;
  }

  close() {
    if (this.tmp) rmSync(this.tmp, { recursive: true, force: true, maxRetries: 3 });
    this.tmp = null;
  }

  // ok: exit codes that are answers rather than failures
  run(args, { cwd = this.cwd, input, env = {}, ok = [0] } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn('git', args, { cwd, env: { ...this.env, ...env }, windowsHide: true });
      const out = [];
      let err = '';
      child.stdout.on('data', (d) => out.push(d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', reject);
      child.on('close', (code) => {
        const stdout = Buffer.concat(out).toString('utf8');
        if (ok.includes(code)) resolve({ code, stdout });
        else reject(new GitError(`git ${args[0]} failed: ${err.trim() || `exit code ${code}`}`));
      });
      child.stdin.on('error', () => {}); // git may exit before reading everything
      child.stdin.end(input ?? '');
    });
  }

  async text(args, opts) {
    return (await this.run(args, opts)).stdout.trim();
  }
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}
