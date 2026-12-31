// Checks each site on a timer and remembers the latest result.

// One failed check can be a network blip. Two in a row is an outage.
const FAILURES_BEFORE_DOWN = 2;

export async function probe(url, { timeoutMs, fetchImpl = fetch }) {
  const started = performance.now();
  const seconds = () => (performance.now() - started) / 1000;
  try {
    const res = await fetchImpl(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'user-agent': 'vigil-status-check' },
    });
    await res.body?.cancel();
    return { ok: res.ok, seconds: seconds(), detail: `HTTP ${res.status}` };
  } catch (err) {
    const detail = err.name === 'TimeoutError' ? 'Timed out' : (err.cause?.code ?? 'Connection failed');
    return { ok: false, seconds: seconds(), detail };
  }
}

export class Checker {
  constructor({ targets, intervalMs, timeoutMs, fetchImpl, onResult = () => {} }) {
    Object.assign(this, { targets, intervalMs, timeoutMs, fetchImpl, onResult });
    this.ready = false;
    this.state = new Map(
      targets.map((t) => [t.name, { ...t, status: 'unknown', failures: 0, checks: 0, passed: 0 }]),
    );
  }

  async runOnce() {
    await Promise.all(
      this.targets.map(async ({ name, url }) => {
        const result = await probe(url, this);
        const s = this.state.get(name);
        s.checks += 1;
        if (result.ok) s.passed += 1;
        s.failures = result.ok ? 0 : s.failures + 1;
        if (result.ok) s.status = 'up';
        else if (s.failures >= FAILURES_BEFORE_DOWN) s.status = 'down';
        s.latencyMs = Math.round(result.seconds * 1000);
        s.detail = result.detail;
        s.checkedAt = new Date().toISOString();
        this.onResult(name, result);
      }),
    );
    this.ready = true;
  }

  start() {
    const loop = async () => {
      await this.runOnce();
      this.timer = setTimeout(loop, this.intervalMs);
    };
    return loop();
  }

  stop() {
    clearTimeout(this.timer);
  }

  snapshot() {
    return [...this.state.values()].map(({ failures, ...rest }) => rest);
  }
}
