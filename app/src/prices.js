// Checks how recently INRcade confirmed a price from each store.
//
// A site can answer 200 while its data rots. INRcade's GOG updates stopped for
// 59 days, and its own "updatedAt" kept moving because that marks when the job
// ran, not whether it worked. So this reads the time on the prices themselves.

const EVERY_MS = 30 * 60_000; // the catalogue is rebuilt about once an hour
const RETRY_MS = 5 * 60_000;

export function newestByStore(catalog) {
  const newest = new Map();
  for (const game of catalog.games) {
    for (const { store, checkedAt } of game.offers) {
      const at = Date.parse(checkedAt);
      if (at > (newest.get(store) ?? 0)) newest.set(store, at);
    }
  }
  // An empty catalogue is a broken answer, not proof that every store is late.
  if (newest.size === 0) throw new Error('catalogue has no prices');
  return newest;
}

export class Prices {
  constructor({ pricesUrl, pricesMaxAge, fetchImpl = fetch, now = Date.now, onResult = () => {} }) {
    Object.assign(this, { pricesUrl, pricesMaxAge, fetchImpl, now, onResult });
    this.newest = null;
  }

  async runOnce() {
    try {
      const res = await this.fetchImpl(this.pricesUrl, {
        signal: AbortSignal.timeout(30_000),
        headers: { 'user-agent': 'vigil-status-check' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.newest = newestByStore(await res.json());
    } catch (err) {
      // Keep the last known times. They age, so a lasting failure still alerts.
      console.error(JSON.stringify({ level: 'warn', msg: 'price check failed', error: err.message }));
      return false;
    }
    for (const [store, maxAgeMs] of this.pricesMaxAge) {
      // A store that vanished counts as never updated.
      this.onResult(store, { at: this.newest.get(store) ?? 0, maxAgeMs });
    }
    return true;
  }

  start() {
    if (!this.pricesUrl) return;
    const loop = async () => {
      const ok = await this.runOnce();
      this.timer = setTimeout(loop, ok ? EVERY_MS : RETRY_MS);
    };
    loop();
  }

  stop() {
    clearTimeout(this.timer);
  }

  snapshot() {
    if (!this.newest) return [];
    return [...this.pricesMaxAge].map(([store, maxAgeMs]) => {
      const at = this.newest.get(store);
      const ageMs = at ? this.now() - at : null;
      return { store, checkedAt: at ? new Date(at).toISOString() : null, ageMs, late: ageMs === null || ageMs > maxAgeMs };
    });
  }
}
