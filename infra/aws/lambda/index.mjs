// Runs outside the home network, because a cluster cannot report its own
// power cut. Throwing marks the run as failed, and CloudWatch does the rest.

export async function check(url, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'vigil-watchdog' } });
    await res.body?.cancel();
    return res.ok ? null : `${url} returned ${res.status}`;
  } catch (err) {
    return `${url} failed: ${err.cause?.code ?? err.name}`;
  }
}

export async function handler() {
  const urls = JSON.parse(process.env.URLS);
  const problems = (await Promise.all(urls.map((url) => check(url)))).filter(Boolean);
  if (problems.length) throw new Error(problems.join('; '));
  return { checked: urls.length };
}
