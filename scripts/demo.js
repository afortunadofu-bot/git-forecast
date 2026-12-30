// Builds a throwaway repo that looks like an afternoon with parallel agents and
// prints its forecast as one JSON frame for render.py.
//   node scripts/demo.js | python scripts/render.py docs/demo.png
import { forecast } from '../src/forecast.js';
import { report, width } from '../src/render.js';
import { Repo, lines } from '../test-helpers/repo.js';

const COLS = 104;
const BG = 0x0d1420;
const r = new Repo();
try {
  const f = (n, e) => lines(n, e);
  const H = 3600;
  const base = r.commit('main', {
    'src/auth/session.ts': f(80), 'src/api/router.ts': f(80), 'src/billing/invoice.ts': f(60), 'src/ui/Button.tsx': f(40), 'package.json': f(30), 'docs/setup.md': f(30),
  }, { time: r.now - 60 * H });
  let m = r.commit('agent/oauth-login', { 'src/auth/session.ts': f(80, { 20: 'oauth' }), 'src/auth/oauth.ts': f(20) }, { from: base, time: r.now - 5 * H });
  r.commit('agent/oauth-login', { 'src/api/router.ts': f(80, { 40: 'oauth route' }) }, { from: m, time: r.now });
  r.commit('agent/session-cache', { 'src/auth/session.ts': f(80, { 20: 'cache' }), 'src/cache.ts': f(30) }, { from: base, time: r.now - 1 * H });
  m = r.commit('agent/rate-limit', { 'src/api/router.ts': f(80, { 40: 'limit' }), 'src/auth/session.ts': f(80, { 20: 'limit' }) }, { from: base, time: r.now - 2 * H });
  r.commit('fix/invoice-rounding', { 'src/billing/invoice.ts': f(60, { 10: 'round' }) }, { from: base, time: r.now - 7 * H });
  r.commit('feat/invoice-pdf', { 'src/billing/invoice.ts': f(60, { 50: 'pdf' }), 'src/billing/pdf.ts': f(40) }, { from: base, time: r.now - 9 * H });
  r.commit('docs/quickstart', { 'docs/quickstart.md': f(20) }, { from: base, time: r.now - 20 * H });
  r.commit('chore/bump-deps', { 'package.json': f(30, { 12: 'bump' }) }, { from: base, time: r.now - 30 * H });
  m = r.commit('main', { 'package.json': f(30, { 12: 'main bumped first' }) }, { from: base, time: r.now - 3 * H });
  r.commit('main', { 'src/ui/Button.tsx': f(40, { 3: 'blue' }) }, { from: m, time: r.now - 2 * H });
  r.build();
  const t0 = performance.now();
  const result = await forecast(r.dir);
  console.error(`forecast took ${Math.round(performance.now() - t0)} ms for ${result.branches.length} branches`);

  const rows = report(result, { columns: COLS, repo: 'acme/shop' });
  const cells = [];
  for (const row of rows) {
    let n = 0;
    for (const s of row) {
      for (const ch of s.t) {
        cells.push(ch === '▄' ? ['▀', BG, s.fg] : [ch, s.fg ?? BG, s.bg ?? BG]);
        n++;
        if (width(ch) === 2) cells.push(['', BG, BG]), n++;
      }
    }
    for (; n < COLS; n++) cells.push([' ', BG, BG]);
  }
  process.stdout.write(`${JSON.stringify({ cols: COLS, rows: rows.length, cells })}\n`);
} finally {
  r.remove();
}
