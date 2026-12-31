import http from 'node:http';
import { overall, renderBadge, renderPage } from './page.js';

export function createServer({ config, checker, prices, metrics, uptime, random = Math.random }) {
  let draining = false;

  async function sites() {
    const history = await uptime.get();
    return checker.snapshot().map(({ checks, passed, ...site }) => ({
      ...site,
      uptime: history
        ? [
            { label: '24 hours', value: history.day.get(site.name) ?? null },
            { label: '30 days', value: history.month.get(site.name) ?? null },
          ]
        : [{ label: 'Since start', value: checks ? (passed / checks) * 100 : null }],
    }));
  }

  const send = (res, status, type, body, headers = {}) => {
    res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', 'x-vigil-version': config.version, ...headers });
    res.end(body);
  };

  async function route(req, res, path) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'Method not allowed\n', { allow: 'GET, HEAD' });
    if (config.faultRate > 0 && random() < config.faultRate) return send(res, 500, 'text/plain', 'Injected fault\n');
    switch (path) {
      case '/':
        return send(res, 200, 'text/html; charset=utf-8', renderPage({ sites: await sites(), prices: prices.snapshot(), ...config }), {
          'cache-control': 'no-store',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        });
      case '/api/status': {
        const list = await sites();
        const ages = prices.snapshot();
        const body = { status: overall(list, ages), version: config.version, sites: list, prices: ages };
        // Public, read-only data, so any of your sites may show it.
        return send(res, 200, 'application/json', JSON.stringify(body), { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=30' });
      }
      case '/badge.svg':
        return send(res, 200, 'image/svg+xml', renderBadge(overall(checker.snapshot(), prices.snapshot())), { 'cache-control': 'public, max-age=60' });
      default:
        return send(res, 404, 'text/plain', 'Not found\n');
    }
  }

  const app = http.createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    // Probes are not user traffic, so they stay out of the error rate.
    if (path === '/healthz') return send(res, 200, 'text/plain', 'ok\n');
    if (path === '/readyz') {
      const ready = checker.ready && !draining;
      return send(res, ready ? 200 : 503, 'text/plain', ready ? 'ready\n' : 'not ready\n');
    }
    const started = performance.now();
    res.on('finish', () => metrics.observeRequest(res.statusCode, (performance.now() - started) / 1000));
    try {
      await route(req, res, path);
    } catch (err) {
      console.error(JSON.stringify({ level: 'error', msg: 'request failed', path, error: err.message }));
      if (res.headersSent) res.destroy();
      else send(res, 500, 'text/plain', 'Internal error\n');
    }
  });

  // Metrics use their own port, so the public tunnel never exposes them.
  const metricsServer = http.createServer((req, res) =>
    req.url === '/metrics'
      ? send(res, 200, 'text/plain; version=0.0.4; charset=utf-8', metrics.render())
      : send(res, 404, 'text/plain', 'Not found\n'),
  );

  return { app, metricsServer, drain: () => { draining = true; } };
}
