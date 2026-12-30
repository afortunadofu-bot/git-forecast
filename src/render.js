// Builds the report as lines of segments ({ t, fg, bg, bold }), so the same
// layout can become ANSI, plain text, or a picture.
import path from 'node:path';

const C = {
  title: 0xffd866, text: 0xe4ecf4, dim: 0x8494a8, storm: 0xff7b72, rain: 0x79b8ff, cloudy: 0xc3ccd6, sunny: 0xffd866, good: 0x7ee2a8,
};
const PIXEL = { Y: 0xffd23f, O: 0xffa62b, W: 0xf2f6fa, G: 0xb9c6d4, D: 0x71819a, K: 0x55637a, B: 0x5ab0ff, L: 0xffe45e };

const ART = {
  sunny: `
......O......
.O....O....O.
..O..YYY..O..
....YYYYY....
...YYYYYYY...
OO.YYYYYYY.OO
...YYYYYYY...
....YYYYY....
..O..YYY..O..
.O....O....O.`,
  cloudy: `
...O..O......
.O...YY..O...
...YYYYYY....
..YYYYWWWW...
O.YYYWWWWWW..
..YYWWWWWWWW.
.WWWWWWWWWWWW
WWWWWWWWWWWWW
WGGGGGGGGGGGW
.GGGGGGGGGGG.`,
  rain: `
.....GGGG....
...GGGGGGGG..
..GGGGGGGGGG.
.GGGGGGGGGGGG
GGGGGGGGGGGGG
.DDDDDDDDDDD.
...B..B..B...
..B..B..B....
....B..B..B..
...B..B..B...`,
  storm: `
.....DDDD....
...DDDDDDDD..
..DDDDDDDDDD.
.DDDDDDDDDDDD
DDDDDDDDDDDDD
.KKKKKLLKKKK.
..B..LL..B...
.B..LLLL..B..
...B..LL.B...
.....LL......`,
};

export const SKY = {
  sunny: 'Sunny', cloudy: 'Partly cloudy', rain: 'Rain', storm: 'Thunderstorm',
};

// Two pixels per cell; transparent pixels keep the terminal's own background.
export function icon(kind) {
  const rows = ART[kind].trim().split('\n');
  const out = [];
  for (let y = 0; y < rows.length; y += 2) {
    out.push([...rows[y]].map((up, x) => {
      const top = PIXEL[up];
      const low = PIXEL[rows[y + 1][x]];
      if (top === undefined && low === undefined) return { t: ' ' };
      if (low === undefined) return { t: '▀', fg: top };
      if (top === undefined) return { t: '▄', fg: low };
      return { t: '▀', fg: top, bg: low };
    }));
  }
  return out;
}

// Branch and file names come from other people. Do not let them drive the terminal.
export const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '?');

const wide = (c) => (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
  (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0x1f300 && c <= 0x1faff);
export const width = (s) => [...s].reduce((n, ch) => n + (wide(ch.codePointAt(0)) ? 2 : 1), 0);

// Cut from the left for paths (the file name matters most), right otherwise.
export function fit(str, max, keepEnd = false) {
  let chars = [...clean(str)];
  if (width(chars.join('')) <= max) return chars.join('');
  while (chars.length && width(chars.join('')) > max - 1) chars = keepEnd ? chars.slice(1) : chars.slice(0, -1);
  return keepEnd ? `…${chars.join('')}` : `${chars.join('')}…`;
}

export function ago(sec) {
  if (sec < 90) return 'just now';
  if (sec < 3570) return `${Math.round(sec / 60)}m ago`;
  if (sec < 172800) return `${Math.round(sec / 3600)}h ago`;
  return `${Math.round(sec / 86400)}d ago`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = (names, max = 2) => (names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} +${names.length - max}`);

export function headline(f) {
  const { branches: b, collisions: c } = f;
  const storms = b.filter((x) => x.weather === 'storm').map((x) => clean(x.name));
  const near = f.hotspots[0] ? `, mostly around ${clean(path.posix.basename(f.hotspots[0].file))}` : '';
  if (!b.length) return `Nothing on the radar. No unmerged branches headed for ${f.base}.`;
  if (storms.length) {
    const more = c.length ? ` ${plural(c.length, 'more collision')} building between branches.` : '';
    return `Storm warning: ${listed(storms)} already ${storms.length === 1 ? 'conflicts' : 'conflict'} with ${f.base}.${more}`;
  }
  if (c.length) return `Rain on the way: ${plural(c.length, 'pair')} of branches will collide${near}.`;
  if (f.overlaps.length) return 'Some cloud: branches are editing the same files, but nothing collides yet.';
  return `Clear skies over ${f.base}. Merge whatever you like, in any order.`;
}

function detail(b, f) {
  if (b.weather === 'storm') {
    const lines = [`conflicts with ${f.base} in ${listed(b.conflictsWithBase.map((x) => path.posix.basename(x)))}`];
    if (b.conflictsWith.length) lines.push(`also hits ${listed(b.conflictsWith)}`);
    return lines;
  }
  if (b.weather === 'rain') {
    const files = new Set(f.collisions.filter((c) => c.a === b.name || c.b === b.name).flatMap((c) => c.files));
    return [`hits ${listed(b.conflictsWith)}`, `in ${listed([...files].map((x) => path.posix.basename(x)))}`];
  }
  if (b.weather === 'cloudy') return [`shares files with ${listed(b.sharesFilesWith)}`];
  return ['nobody else is near its files'];
}

function card(b, f, w) {
  const tw = w - 16;
  const text = [
    [{ t: fit(b.name, tw), fg: C.text, bold: true }],
    [{ t: SKY[b.weather], fg: C[b.weather] }, ...(b.uncommitted ? [{ t: '  uncommitted', fg: C.dim }] : [])],
    [{ t: fit(`${b.ahead} ahead, ${b.behind} behind, ${ago(f.now - b.lastChange)}`, tw), fg: C.dim }],
    ...detail(b, f).map((t) => [{ t: fit(t, tw), fg: C.text }]),
  ];
  return icon(b.weather).map((art, i) => pad([...art, { t: '  ' }, ...(text[i] || [])], w));
}

const segWidth = (line) => line.reduce((n, s) => n + width(s.t), 0);
const pad = (line, w) => [...line, { t: ' '.repeat(Math.max(0, w - segWidth(line))) }];

export function report(f, { columns = 80, repo = '' } = {}) {
  const w = Math.min(columns, 150) - 2;
  const out = [[]];
  const line = (...segs) => out.push([{ t: ' ' }, ...segs]);
  const where = [repo, `into ${f.base}`, plural(f.branches.length, 'branch', 'branches')].filter(Boolean).join(' · ');
  line({ t: 'GIT FORECAST', fg: C.title, bold: true }, { t: `  ${fit(where, w - 15)}`, fg: C.dim });
  for (const row of wrap(headline(f), w)) line({ t: row, fg: C.text });
  out.push([]);

  const cols = Math.max(1, Math.floor(w / 46));
  const cw = Math.floor(w / cols);
  for (let i = 0; i < f.branches.length; i += cols) {
    const cards = f.branches.slice(i, i + cols).map((b) => card(b, f, cw));
    for (let r = 0; r < 5; r++) line(...cards.flatMap((c) => c[r]));
    out.push([]);
  }

  if (f.hotspots.length) {
    line({ t: 'STORM CENTRES', fg: C.storm, bold: true });
    const top = f.hotspots.slice(0, 5);
    const most = top[0].count;
    for (const h of top) {
      const bar = '▇'.repeat(Math.max(1, Math.round((h.count / most) * 12)));
      line({ t: `  ${bar.padEnd(13)}`, fg: C.storm }, { t: `${String(h.count).padStart(2)}  `, fg: C.dim }, { t: fit(h.file, w - 20, true), fg: C.text });
    }
    if (f.hotspots.length > 5) line({ t: `  and ${plural(f.hotspots.length - 5, 'more file')}`, fg: C.dim });
    out.push([]);
  }

  if (f.mergeWindow.length > 1 || (f.mergeWindow.length && f.hotspots.length)) {
    line({ t: 'CLEAR WINDOW', fg: C.good, bold: true });
    for (const row of wrap(`These go into ${f.base} together without a single conflict: ${f.mergeWindow.map(clean).join(', ')}`, w - 2)) line({ t: `  ${row}`, fg: C.text });
    out.push([]);
  }

  const { stale, overLimit } = f.hidden;
  const foot = (text) => wrap(text, w).forEach((t) => line({ t, fg: C.dim }));
  if (overLimit) foot(`${plural(overLimit, 'more branch', 'more branches')} not shown, raise --max to include`);
  if (stale) foot(`${plural(stale, 'branch', 'branches')} with no recent commits not shown, raise --since to include`);
  if (stale || overLimit) out.push([]);
  return out;
}

export function wrap(text, w) {
  const rows = [''];
  for (const word of text.split(' ')) {
    const row = rows[rows.length - 1];
    if (row && width(row) + 1 + width(word) > w) rows.push(word);
    else rows[rows.length - 1] = row ? `${row} ${word}` : word;
  }
  return rows;
}

// One line per branch: for scripts, logs, and terminals without colour.
export function short(f) {
  const n = Math.max(6, ...f.branches.map((b) => width(clean(b.name))));
  const rows = f.branches.map((b) => {
    const name = clean(b.name);
    return `${SKY[b.weather].padEnd(14)} ${name}${' '.repeat(n - width(name))}  ${detail(b, f).map(clean).join(', ')}`;
  });
  return [headline(f), ...rows].join('\n');
}

const to256 = (c) => {
  const [r, g, b] = [c >> 16, (c >> 8) & 255, c & 255];
  const q = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.floor((v - 35) / 40)));
  return 16 + 36 * q(r) + 6 * q(g) + q(b);
};

export function toAnsi(lines, truecolor = true) {
  const sgr = (k, c) => (truecolor ? `${k};2;${c >> 16};${(c >> 8) & 255};${c & 255}` : `${k};5;${to256(c)}`);
  return lines.map((segs) => {
    const row = segs.map((s) => {
      const codes = [s.bold && '1', s.fg !== undefined && sgr(38, s.fg), s.bg !== undefined && sgr(48, s.bg)].filter(Boolean);
      return codes.length ? `\x1b[${codes.join(';')}m${s.t}\x1b[0m` : s.t;
    }).join('');
    return row.replace(/ +$/, '');
  }).join('\n');
}
