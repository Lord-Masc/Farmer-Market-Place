'use strict';
// Shared HTTP plumbing for the env-gated provider adapters (Groq,
// Brevo, httpSMS). The three adapters had the same skeleton — POST a
// JSON body, map a network failure, map a non-2xx — so the skeleton
// lives here once; each adapter keeps only its URL, headers, body
// shape and error codes. (Sonar flagged the three copies as
// duplication on the provider-adapters PR.)

// POST JSON and return { ok, status, json } (json is null when the body
// is not JSON). Throws the fetch error itself on a network failure so
// each adapter maps it to its own code; `signal` is the caller's
// AbortSignal when the adapter has a timeout.
async function postJson({ url, headers, body, fetchImpl = fetch, signal } = {}) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const json = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, json };
}

// Base for the fail-closed stubs: every stub is unconfigured and
// named; each adapter file adds only its one fail-closed method.
class StubAdapter {
  constructor(name) {
    this.name = name;
  }

  isConfigured() {
    return false;
  }
}

// One env var, trimmed, from an explicit option or process.env.
function readEnvValue(optValue, envName) {
  return (optValue ?? process.env[envName] ?? '').trim();
}

module.exports = { postJson, StubAdapter, readEnvValue };
