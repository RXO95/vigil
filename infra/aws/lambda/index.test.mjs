import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { handler } from './index.mjs';

test('passes when every site is up, and names each one that is not', async (t) => {
  const server = http.createServer((req, res) => res.writeHead(req.url === '/bad' ? 503 : 200).end()).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  // A port that was just released, so nothing is listening on it.
  const spare = http.createServer().listen(0, '127.0.0.1');
  await once(spare, 'listening');
  const closed = `http://127.0.0.1:${spare.address().port}/`;
  await new Promise((resolve) => spare.close(resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  process.env.URLS = JSON.stringify([`${base}/`]);
  assert.deepEqual(await handler(), { checked: 1 });

  process.env.URLS = JSON.stringify([`${base}/`, `${base}/bad`, closed]);
  await assert.rejects(handler(), (err) => err.message.includes('/bad returned 503') && err.message.includes('ECONNREFUSED'));
});
