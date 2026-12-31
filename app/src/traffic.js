// Sends steady requests to the service. A canary can only be judged on real
// responses, and a small site may get no visitors in the minutes that matter.
import http from 'node:http';

const url = process.env.TRAFFIC_URL ?? 'http://localhost:8080/';
const perSecond = Number(process.env.TRAFFIC_RPS ?? 5);
let ok = 0;
let failed = 0;

setInterval(() => {
  // agent:false opens a new connection each time. Kubernetes balances
  // connections, not requests, so a kept-alive one would stick to one pod.
  const req = http.get(url, { agent: false, timeout: 5000 }, (res) => {
    res.resume();
    if (res.statusCode < 500) ok += 1;
    else failed += 1;
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', () => { failed += 1; });
}, 1000 / perSecond);

setInterval(() => {
  console.log(JSON.stringify({ level: 'info', msg: 'traffic', ok, failed }));
  ok = 0;
  failed = 0;
}, 30_000);

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
