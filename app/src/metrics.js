// A minimal Prometheus registry: just the counters, gauges and histogram
// this service needs, in the plain text format Prometheus scrapes.

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5];

const escape = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
const labels = (obj) => {
  const parts = Object.entries(obj).map(([k, v]) => `${k}="${escape(v)}"`);
  return parts.length ? `{${parts.join(',')}}` : '';
};

export class Metrics {
  constructor({ version }) {
    this.version = version;
    // Start at zero so the first error counts as an increase, not a new series.
    this.requests = new Map(['2xx', '3xx', '4xx', '5xx'].map((c) => [c, 0]));
    this.buckets = BUCKETS.map(() => 0);
    this.durationSum = 0;
    this.durationCount = 0;
    this.targets = new Map();
    this.prices = new Map();
  }

  observeRequest(status, seconds) {
    const code = `${Math.floor(status / 100)}xx`;
    this.requests.set(code, (this.requests.get(code) ?? 0) + 1);
    this.durationSum += seconds;
    this.durationCount += 1;
    BUCKETS.forEach((limit, i) => {
      if (seconds <= limit) this.buckets[i] += 1;
    });
  }

  observeTarget(target, { ok, seconds }) {
    this.targets.set(target, { up: ok ? 1 : 0, seconds });
  }

  observePrices(store, { at, maxAgeMs }) {
    this.prices.set(store, { at: at / 1000, maxAge: maxAgeMs / 1000 });
  }

  render() {
    const out = [];
    const metric = (name, type, help, samples) => {
      out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`, ...samples);
    };
    metric('vigil_build_info', 'gauge', 'Running version.', [`vigil_build_info${labels({ version: this.version })} 1`]);
    metric('vigil_http_requests_total', 'counter', 'Page and API requests by status class.',
      [...this.requests].map(([code, n]) => `vigil_http_requests_total${labels({ code })} ${n}`));
    metric('vigil_http_request_duration_seconds', 'histogram', 'Time to answer a request.', [
      ...BUCKETS.map((le, i) => `vigil_http_request_duration_seconds_bucket${labels({ le })} ${this.buckets[i]}`),
      `vigil_http_request_duration_seconds_bucket${labels({ le: '+Inf' })} ${this.durationCount}`,
      `vigil_http_request_duration_seconds_sum ${this.durationSum}`,
      `vigil_http_request_duration_seconds_count ${this.durationCount}`,
    ]);
    metric('vigil_target_up', 'gauge', '1 if the last check of the site passed.',
      [...this.targets].map(([target, t]) => `vigil_target_up${labels({ target })} ${t.up}`));
    metric('vigil_target_latency_seconds', 'gauge', 'Duration of the last check of the site.',
      [...this.targets].map(([target, t]) => `vigil_target_latency_seconds${labels({ target })} ${t.seconds}`));
    // A timestamp, not an age: the age stays right even if checks stop.
    metric('vigil_prices_checked_timestamp_seconds', 'gauge', 'When the store last confirmed any price.',
      [...this.prices].map(([store, p]) => `vigil_prices_checked_timestamp_seconds${labels({ store })} ${p.at}`));
    metric('vigil_prices_max_age_seconds', 'gauge', 'Longest acceptable age of the newest price.',
      [...this.prices].map(([store, p]) => `vigil_prices_max_age_seconds${labels({ store })} ${p.maxAge}`));
    return `${out.join('\n')}\n`;
  }
}
