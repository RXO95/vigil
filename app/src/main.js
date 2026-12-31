import { Checker } from './checker.js';
import { loadConfig } from './config.js';
import { Metrics } from './metrics.js';
import { Prices } from './prices.js';
import { createServer } from './server.js';
import { Uptime } from './uptime.js';

const config = loadConfig();
const metrics = new Metrics(config);
const checker = new Checker({ ...config, onResult: (name, result) => metrics.observeTarget(name, result) });
const prices = new Prices({ ...config, onResult: (store, result) => metrics.observePrices(store, result) });
const { app, metricsServer, drain } = createServer({ config, checker, prices, metrics, uptime: new Uptime(config) });

app.listen(config.port, () => console.log(JSON.stringify({ level: 'info', msg: 'listening', port: config.port, version: config.version })));
metricsServer.listen(Number(process.env.METRICS_PORT ?? 9090));
checker.start();
prices.start();

// Kubernetes sends SIGTERM, then keeps routing to this pod for a moment.
// Fail readiness first, wait, then close, so no request is dropped.
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    drain();
    checker.stop();
    prices.stop();
    setTimeout(() => {
      metricsServer.close();
      app.close(() => process.exit(0));
      app.closeIdleConnections();
    }, Number(process.env.DRAIN_SECONDS ?? 5) * 1000);
  });
}
