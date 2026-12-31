// All settings come from environment variables, so the same image runs
// unchanged on a laptop, in CI and in the cluster.

export function parseTargets(raw) {
  const targets = (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const split = entry.indexOf('=');
      if (split < 1) throw new Error(`TARGETS entry "${entry}" must look like Name=https://example.com`);
      const name = entry.slice(0, split).trim();
      const url = new URL(entry.slice(split + 1).trim());
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`TARGETS entry "${name}" must use http or https`);
      return { name, url: url.href };
    });
  if (targets.length === 0) throw new Error('TARGETS is empty: set it to Name=https://example.com');
  if (new Set(targets.map((t) => t.name)).size !== targets.length) throw new Error('TARGETS names must be unique');
  return targets;
}

// "steam=3,gog=12" becomes store -> longest acceptable age in milliseconds.
export function parseMaxAge(raw) {
  return new Map(
    (raw ?? '')
      .split(',')
      .filter((entry) => entry.trim())
      .map((entry) => {
        const [store, hours] = entry.split('=').map((part) => part.trim());
        if (!store || !(Number(hours) > 0)) throw new Error(`PRICES_MAX_AGE_HOURS entry "${entry}" must look like steam=3`);
        return [store, Number(hours) * 3_600_000];
      }),
  );
}

function number(env, key, fallback, min, max) {
  if (env[key] === undefined || env[key] === '') return fallback;
  const value = Number(env[key]);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${key} must be a number from ${min} to ${max}`);
  }
  return value;
}

export function loadConfig(env = process.env) {
  const pricesMaxAge = parseMaxAge(env.PRICES_MAX_AGE_HOURS);
  if (Boolean(env.PRICES_URL) !== pricesMaxAge.size > 0) throw new Error('Set PRICES_URL and PRICES_MAX_AGE_HOURS together');
  return {
    port: number(env, 'PORT', 8080, 0, 65535),
    targets: parseTargets(env.TARGETS),
    intervalMs: number(env, 'CHECK_INTERVAL_SECONDS', 120, 5, 3600) * 1000,
    timeoutMs: number(env, 'CHECK_TIMEOUT_SECONDS', 10, 1, 60) * 1000,
    // Share of page requests that fail on purpose. Used to demo a bad release.
    faultRate: number(env, 'FAULT_RATE', 0, 0, 1),
    pricesUrl: env.PRICES_URL || null,
    pricesMaxAge,
    prometheusUrl: env.PROMETHEUS_URL || null,
    version: env.VERSION || 'dev',
    pod: env.POD_NAME || 'local',
  };
}
