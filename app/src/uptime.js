// Pods are replaced on every release, so they keep no history of their own.
// Uptime comes from Prometheus, with this pod's own checks as the fallback.

const CACHE_MS = 60_000;

// Weighted by number of samples, so a pod that lived for a minute does not
// count as much as one that lived for a week.
const query = (range) =>
  `sum by (target) (sum_over_time(vigil_target_up[${range}])) / sum by (target) (count_over_time(vigil_target_up[${range}]))`;

export class Uptime {
  constructor({ prometheusUrl, fetchImpl = fetch, now = Date.now }) {
    Object.assign(this, { prometheusUrl, fetchImpl, now });
    this.cached = null;
    this.expires = 0;
  }

  async #ask(range) {
    const url = new URL('/api/v1/query', this.prometheusUrl);
    url.searchParams.set('query', query(range));
    const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`Prometheus returned ${res.status}`);
    const body = await res.json();
    return new Map(body.data.result.map((r) => [r.metric.target, Number(r.value[1]) * 100]));
  }

  get() {
    if (!this.prometheusUrl) return Promise.resolve(null);
    // Cache the promise, so requests that arrive together share one query.
    if (this.now() >= this.expires) {
      this.expires = this.now() + CACHE_MS;
      this.cached = this.#load();
    }
    return this.cached;
  }

  async #load() {
    try {
      const [day, month] = await Promise.all([this.#ask('24h'), this.#ask('30d')]);
      return { day, month };
    } catch (err) {
      // The page must keep working when monitoring is down.
      console.error(JSON.stringify({ level: 'warn', msg: 'uptime query failed', error: err.message }));
      return null;
    }
  }
}
