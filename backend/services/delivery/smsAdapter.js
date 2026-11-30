'use strict';
// SMS delivery adapter (Stage 9, module H) — interface + httpSMS stub
// + env-gated real httpSMS adapter.
//
// httpSMS is the ready hook (its key is a known pending item on
// Rishabh's side — see the roadmap Stage 9 notes) but the real adapter
// is INERT without credentials: getSmsAdapter() returns the stub — and
// every send fails closed with PROVIDER_NOT_CONFIGURED, never a fake
// "sent" — whenever HTTPSMS_API_KEY or HTTPSMS_FROM is unset. Both
// come from process.env ONLY (Render env vars at runtime), never from
// a file, and are never logged. No httpSMS SDK is added: the adapter
// calls the httpSMS HTTP API (POST https://api.httpsms.com/v1/messages/send,
// `x-api-key` header, body { from, to, content }) with fetch, and
// returns { ok: true } only on a real provider acceptance (200/202).
// httpSMS routes through a gateway phone on Rishabh's account: a key
// alone is not enough — the account also needs a phone linked
// (https://httpsms.com/settings) or the provider answers 401/404 and
// the send surfaces as HTTPSMS_HTTP_<status>, never as a silent drop.
//
// The single adapter interface every SMS provider must satisfy:
//   isConfigured() -> boolean
//   send({ notification, to }) -> { ok: boolean, code?: string }
// `notification` is the notifications row (id, type, title, body,
// payload); `to` is the recipient's phone number from profiles.
//
// Activation (Rishabh's step — no key exists in this repo or in the
// vault): set HTTPSMS_API_KEY + HTTPSMS_FROM (the gateway phone
// number, E.164) in the Render dashboard and redeploy. Until then the
// notification worker keeps failing SMS rows closed with
// PROVIDER_NOT_CONFIGURED, exactly as before.

const { postJson, StubAdapter, readEnvValue } = require('./httpProvider');

class HttpSmsStubAdapter extends StubAdapter {
  constructor() {
    super('httpsms-stub');
  }

  // Never claims a send — returns the honest failure, always.
  async send(/* { notification, to } */) {
    return { ok: false, code: 'PROVIDER_NOT_CONFIGURED' };
  }
}

// Real httpSMS adapter. fetchImpl is injectable so tests never hit the
// network; production passes nothing and uses the global fetch.
class HttpSmsAdapter {
  constructor({ apiKey, from, fetchImpl = fetch } = {}) {
    this.name = 'httpsms';
    this.apiKey = apiKey;
    this.from = from;
    this.fetchImpl = fetchImpl;
  }

  isConfigured() {
    return Boolean(this.apiKey && this.from);
  }

  // { ok: true } only on a 200/202 from httpSMS (202 = queued for the
  // gateway phone). A non-2xx is the provider's status as the code
  // (HTTPSMS_HTTP_<status>); a network failure is HTTPSMS_ERROR.
  // Never throws, never claims a send that did not happen.
  async send({ notification, to } = {}) {
    if (!notification || !to) return { ok: false, code: 'HTTPSMS_INVALID_INPUT' };
    const parts = [notification.title, notification.body].filter(Boolean);
    const content = parts.join(': ');
    if (!content) return { ok: false, code: 'HTTPSMS_INVALID_INPUT' };
    let result;
    try {
      result = await postJson({
        url: 'https://api.httpsms.com/v1/messages/send',
        headers: {
          'x-api-key': this.apiKey,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: { from: this.from, to, content },
        fetchImpl: this.fetchImpl,
      });
    } catch {
      return { ok: false, code: 'HTTPSMS_ERROR' };
    }
    if (result.ok) return { ok: true };
    return { ok: false, code: `HTTPSMS_HTTP_${result.status}` };
  }
}

// One adapter for the whole process. Credentials are read at CALL time
// (not require time) so a redeploy with the env vars set picks the real
// adapter up with no code change — and so tests can toggle it. The
// default export stays the stub singleton, so existing callers that
// require this module directly keep the old fail-closed behaviour when
// no credentials are set.
const adapter = new HttpSmsStubAdapter();

function getSmsAdapter(opts = {}) {
  const apiKey = readEnvValue(opts.apiKey, 'HTTPSMS_API_KEY');
  const from = readEnvValue(opts.from, 'HTTPSMS_FROM');
  if (!apiKey || !from) return adapter;
  return new HttpSmsAdapter({ apiKey, from, fetchImpl: opts.fetchImpl });
}

module.exports = adapter;
module.exports.HttpSmsStubAdapter = HttpSmsStubAdapter;
module.exports.HttpSmsAdapter = HttpSmsAdapter;
module.exports.getSmsAdapter = getSmsAdapter;
