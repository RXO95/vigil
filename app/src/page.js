const esc = (v) =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const WORD = { up: 'Operational', down: 'Down', unknown: 'Checking' };

// Round down: 99.996% is not 100%.
export const percent = (v) => (v == null || Number.isNaN(v) ? '–' : `${(Math.floor(v * 100) / 100).toFixed(2)}%`);

export function overall(sites, prices = []) {
  if (sites.some((s) => s.status === 'down')) return 'down';
  if (prices.some((p) => p.late)) return 'late';
  return sites.every((s) => s.status === 'up') ? 'up' : 'unknown';
}

const HEADLINE = {
  up: 'Everything is up',
  down: 'Something is down',
  late: 'Up, but some prices are old',
  unknown: 'Checking the sites',
};

const STORE = { steam: 'Steam', epic: 'Epic Games', gog: 'GOG', microsoft: 'Microsoft Store' };

export function age(ms) {
  if (ms === null) return 'Never';
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}

export function renderPage({ sites, prices = [], version, pod, intervalMs }) {
  const state = overall(sites, prices);
  const stores = prices
    .map((p) => `
      <div><dt>${esc(STORE[p.store] ?? p.store)}</dt><dd${p.late ? ' class="late"' : ''}>${age(p.ageMs)}${p.late ? ', late' : ''}</dd></div>`)
    .join('');
  const rows = sites
    .map(
      (s) => `
      <li>
        <div class="site"><a href="${esc(s.url)}">${esc(s.name)}</a><span class="${s.status}">${WORD[s.status]}</span></div>
        <dl>
          <div><dt>Response</dt><dd>${s.latencyMs == null || s.status === 'down' ? '–' : `${s.latencyMs} ms`}</dd></div>
          <div><dt>Last check</dt><dd>${esc(s.detail ?? '–')}</dd></div>
          ${s.uptime.map((u) => `<div><dt>${esc(u.label)}</dt><dd>${percent(u.value)}</dd></div>`).join('')}
        </dl>
      </li>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60">
<title>${HEADLINE[state]} · Status</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f7f4; --ink:#1b211c; --soft:#5a645c; --line:#d5dad3; --up:#17693a; --down:#b3261e; --unknown:#7a5b00; }
  @media (prefers-color-scheme: dark) { :root { --bg:#131714; --ink:#e8ece7; --soft:#a0aaa2; --line:#2e3530; --up:#6fd195; --down:#ff9a90; --unknown:#e6c35c; } }
  * { box-sizing:border-box; margin:0 }
  body { background:var(--bg); color:var(--ink); font:16px/1.5 system-ui,sans-serif; padding:clamp(2rem,8vw,6rem) 1.25rem }
  main { max-width:44rem; margin:auto }
  h1 { font-size:clamp(2rem,7vw,3.5rem); line-height:1.05; letter-spacing:-.03em; font-weight:650; text-wrap:balance }
  .lead { color:var(--soft); margin:.75rem 0 3rem }
  ul { list-style:none; padding:0; border-top:1px solid var(--line) }
  li { padding:1.5rem 0; border-bottom:1px solid var(--line) }
  .site { display:flex; justify-content:space-between; gap:1rem; font-size:1.25rem; font-weight:600 }
  a { color:inherit; text-underline-offset:.2em; text-decoration-thickness:1px }
  h2 { font-size:1.25rem; font-weight:600; margin-top:2.5rem }
  .late { color:var(--unknown) }
  .up { color:var(--up) } .down { color:var(--down) } .unknown { color:var(--unknown) }
  dl { display:flex; flex-wrap:wrap; gap:.75rem 2.5rem; margin-top:1rem }
  dt { color:var(--soft); font-size:.875rem } dd { font-variant-numeric:tabular-nums }
  footer { color:var(--soft); font-size:.875rem; margin-top:2rem; overflow-wrap:anywhere }
</style>
</head>
<body>
<main>
  <h1 class="${state}">${HEADLINE[state]}</h1>
  <p class="lead">Each site is checked every ${Math.round(intervalMs / 1000)} seconds.</p>
  <ul>${rows}
  </ul>${stores && `
  <h2>INRcade price updates</h2>
  <dl>${stores}
  </dl>`}
  <footer>Release ${esc(version)}, served by ${esc(pod)}</footer>
</main>
</body>
</html>
`;
}

export function renderBadge(state) {
  const text = { up: 'up', down: 'down', late: 'delayed', unknown: 'checking' }[state];
  const color = { up: '#17693a', down: '#b3261e', late: '#7a5b00', unknown: '#7a5b00' }[state];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="112" height="20" role="img" aria-label="status: ${text}"><rect width="112" height="20" rx="3" fill="#30363d"/><path d="M48 0h61a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H48z" fill="${color}"/><g fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle"><text x="24" y="14">status</text><text x="80" y="14">${text}</text></g></svg>`;
}
