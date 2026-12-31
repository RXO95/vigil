import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { Checker, probe } from '../src/checker.js';
import { loadConfig, parseTargets } from '../src/config.js';
import { Metrics } from '../src/metrics.js';
import { age, overall, percent, renderPage } from '../src/page.js';
import { Prices } from '../src/prices.js';
import { createServer } from '../src/server.js';
import { Uptime } from '../src/uptime.js';

const reply = (status) => async () => new Response('x', { status });
const targets = [{ name: 'Site', url: 'https://example.com/' }];

async function serve(t, { env = {}, fetchImpl = reply(200), random } = {}) {
  const config = loadConfig({ TARGETS: 'Site=https://example.com', ...env });
  const metrics = new Metrics(config);
  const checker = new Checker({ ...config, fetchImpl, onResult: (n, r) => metrics.observeTarget(n, r) });
  const servers = createServer({ config, checker, metrics, prices: new Prices(config), uptime: new Uptime(config), random });
  for (const s of [servers.app, servers.metricsServer]) {
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
    t.after(() => { s.closeAllConnections(); s.close(); });
  }
  const base = (s) => `http://127.0.0.1:${s.address().port}`;
  return { ...servers, checker, url: base(servers.app), metricsUrl: base(servers.metricsServer) };
}

test('targets are parsed and bad ones are rejected', () => {
  assert.deepEqual(parseTargets('A=https://a.com/?q=1, B=http://b.com'), [
    { name: 'A', url: 'https://a.com/?q=1' },
    { name: 'B', url: 'http://b.com/' },
  ]);
  for (const bad of ['', 'nourl', 'A=file:///etc/passwd', 'A=https://a.com,A=https://b.com']) {
    assert.throws(() => parseTargets(bad), undefined, bad);
  }
});

test('a fault rate outside 0 to 1 stops the app at startup', () => {
  assert.throws(() => loadConfig({ TARGETS: 'A=https://a.com', FAULT_RATE: '5' }), /FAULT_RATE/);
});

test('one failure is a blip, two in a row is an outage, one success recovers', async () => {
  let status = 200;
  const checker = new Checker({ targets, timeoutMs: 1000, fetchImpl: () => reply(status)() });
  const after = async (s) => { status = s; await checker.runOnce(); return checker.snapshot()[0].status; };
  assert.equal(await after(200), 'up');
  assert.equal(await after(503), 'up');
  assert.equal(await after(503), 'down');
  assert.equal(await after(200), 'up');
});

test('a site that does not resolve is reported, not thrown', async () => {
  const fetchImpl = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  const result = await probe('https://gone.example/', { timeoutMs: 1000, fetchImpl });
  assert.equal(result.ok, false);
  assert.equal(result.detail, 'ENOTFOUND');
});

test('the pod is ready only after the first check, and not while draining', async (t) => {
  const { url, checker, drain } = await serve(t);
  const ready = async () => (await fetch(`${url}/readyz`)).status;
  assert.equal(await ready(), 503);
  await checker.runOnce();
  assert.equal(await ready(), 200);
  drain();
  assert.equal(await ready(), 503);
  assert.equal((await fetch(`${url}/healthz`)).status, 200);
});

test('the pod stays ready when a watched site is down', async (t) => {
  const { url, checker } = await serve(t, { fetchImpl: reply(500) });
  await checker.runOnce();
  await checker.runOnce();
  assert.equal((await fetch(`${url}/readyz`)).status, 200);
  assert.equal((await (await fetch(`${url}/api/status`)).json()).status, 'down');
});

test('injected faults show up in the metric the canary is judged on', async (t) => {
  const rolls = [0.1, 0.9];
  const { url, metricsUrl, checker } = await serve(t, { env: { FAULT_RATE: '0.5' }, random: () => rolls.shift() });
  await checker.runOnce();
  assert.equal((await fetch(url)).status, 500);
  assert.equal((await fetch(url)).status, 200);
  await fetch(`${url}/healthz`);
  const text = await (await fetch(`${metricsUrl}/metrics`)).text();
  assert.match(text, /vigil_http_requests_total\{code="5xx"\} 1\n/);
  assert.match(text, /vigil_http_requests_total\{code="2xx"\} 1\n/);
  assert.match(text, /vigil_target_up\{target="Site"\} 1\n/);
});

test('metrics are not reachable on the public port', async (t) => {
  const { url } = await serve(t);
  assert.equal((await fetch(`${url}/metrics`)).status, 404);
});

test('writes are refused', async (t) => {
  const { url } = await serve(t);
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
});

test('uptime is read from Prometheus and cached', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return Response.json({ data: { result: [{ metric: { target: 'Site' }, value: [0, '0.9999'] }] } });
  };
  const uptime = new Uptime({ prometheusUrl: 'http://prom:9090', fetchImpl });
  assert.equal(percent((await uptime.get()).day.get('Site')), '99.99%');
  await uptime.get();
  assert.equal(calls, 2);
});

test('the page still works when Prometheus is down', async () => {
  const uptime = new Uptime({ prometheusUrl: 'http://prom:9090', fetchImpl: reply(503) });
  assert.equal(await uptime.get(), null);
});

test('uptime is never rounded up to 100%', () => {
  assert.equal(percent(99.999), '99.99%');
  assert.equal(percent(100), '100.00%');
});

test('site names are escaped in the page', () => {
  const html = renderPage({ sites: [{ name: '<script>', url: 'https://a.com/', status: 'up', uptime: [] }], version: '1', pod: 'p', intervalMs: 1000 });
  assert.ok(!html.includes('<script>'));
});

test('one site down makes the overall status down', () => {
  assert.equal(overall([{ status: 'up' }, { status: 'down' }]), 'down');
  assert.equal(overall([{ status: 'up' }, { status: 'unknown' }]), 'unknown');
});

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-31T06:00:00Z');
const ago = (hours) => new Date(NOW - hours * HOUR).toISOString();
const offers = (ages) => ({ updatedAt: ago(0), games: [{ offers: Object.entries(ages).map(([store, h]) => ({ store, checkedAt: ago(h) })) }] });
const pricesFor = (fetchImpl, onResult) =>
  new Prices({ pricesUrl: 'https://a.com', pricesMaxAge: new Map([['steam', 3 * HOUR], ['gog', 12 * HOUR]]), now: () => NOW, fetchImpl, onResult });
const late = (prices) => prices.snapshot().filter((p) => p.late).map((p) => p.store);

test('the real GOG outage is caught even though updatedAt is fresh', async () => {
  const prices = pricesFor(async () => Response.json(offers({ steam: 0.4, gog: 1424 })));
  await prices.runOnce();
  assert.deepEqual(late(prices), ['gog']);
  assert.equal(overall([{ status: 'up' }], prices.snapshot()), 'late');
});

test('the newest price decides, not the oldest', async () => {
  const body = { games: [...offers({ steam: 200, gog: 200 }).games, ...offers({ steam: 1, gog: 1 }).games] };
  const prices = pricesFor(async () => Response.json(body));
  await prices.runOnce();
  assert.deepEqual(late(prices), []);
});

test('a store missing from the catalogue is late and exported as never updated', async () => {
  const seen = {};
  const prices = pricesFor(async () => Response.json(offers({ steam: 1 })), (store, r) => { seen[store] = r.at; });
  await prices.runOnce();
  assert.deepEqual(late(prices), ['gog']);
  assert.equal(seen.gog, 0);
});

test('a failed or empty answer keeps the last known times', async () => {
  const answers = [Response.json(offers({ steam: 1, gog: 1 })), new Response('', { status: 503 }), Response.json({ games: [] })];
  const prices = pricesFor(async () => answers.shift());
  assert.equal(await prices.runOnce(), true);
  assert.equal(await prices.runOnce(), false);
  assert.equal(await prices.runOnce(), false);
  assert.deepEqual(late(prices), []);
});

test('price settings must be complete and valid', () => {
  const env = { TARGETS: 'A=https://a.com' };
  assert.throws(() => loadConfig({ ...env, PRICES_URL: 'https://a.com' }), /together/);
  assert.throws(() => loadConfig({ ...env, PRICES_URL: 'https://a.com', PRICES_MAX_AGE_HOURS: 'gog=soon' }), /gog=soon/);
});

test('ages read naturally', () => {
  assert.deepEqual([0.4, 9, 47.9, 1424].map((h) => age(h * HOUR)), ['24 min ago', '9 h ago', '47 h ago', '59 days ago']);
  assert.equal(age(null), 'Never');
});
