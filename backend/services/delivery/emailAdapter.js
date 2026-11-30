'use strict';
// Email delivery adapter (Stage 9, module H) — interface + Brevo stub
// + env-gated real Brevo adapter.
//
// Brevo is the ready hook (the agency already uses Brevo) but the real
// adapter is INERT without credentials: getEmailAdapter() returns the
// stub — and every send fails closed with PROVIDER_NOT_CONFIGURED,
// never a fake "sent" — whenever BREVO_API_KEY or BREVO_SENDER_EMAIL
// is unset. Both come from process.env ONLY (Render env vars at
// runtime), never from a file, and are never logged. No Brevo SDK is
// added: the adapter calls the Brevo transactional-email HTTP API
// (POST https://api.brevo.com/v3/smtp/email, `api-key` header) with
// fetch, and returns { ok: true } only on a real provider acceptance
// (2xx). The sender address must be a Brevo-verified sender — Brevo
// rejects anything else, so a wrong sender surfaces as
// BREVO_HTTP_400/401, never as a silent drop.
//
// The single adapter interface every email provider must satisfy:
//   isConfigured() -> boolean
//   send({ notification, to }) -> { ok: boolean, code?: string }
// `notification` is the notifications row (id, type, title, body,
// payload); `to` is the recipient's email address from profiles.
//
// Activation (Rishabh's step — no key exists in this repo or in the
// vault): set BREVO_API_KEY + BREVO_SENDER_EMAIL (and optionally
// BREVO_SENDER_NAME) in the Render dashboard and redeploy. Until then
// the notification worker keeps failing email rows closed with
// PROVIDER_NOT_CONFIGURED, exactly as before.

const { postJson, StubAdapter, readEnvValue } = require('./httpProvider');

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

class BrevoStubAdapter extends StubAdapter {
  constructor() {
    super('brevo-stub');
  }

  // Never claims a send — returns the honest failure, always.
  async send(/* { notification, to } */) {
    return { ok: false, code: 'PROVIDER_NOT_CONFIGURED' };
  }
}

// Real Brevo adapter. fetchImpl is injectable so tests never hit the
// network; production passes nothing and uses the global fetch.
class BrevoAdapter {
  constructor({ apiKey, senderEmail, senderName = 'Farmer Marketplace', fetchImpl = fetch } = {}) {
    this.name = 'brevo';
    this.apiKey = apiKey;
    this.senderEmail = senderEmail;
    this.senderName = senderName;
    this.fetchImpl = fetchImpl;
  }

  isConfigured() {
    return Boolean(this.apiKey && this.senderEmail);
  }

  // { ok: true } only on a 2xx from Brevo. A non-2xx is the provider's
  // status as the code (BREVO_HTTP_<status>); a network failure is
  // BREVO_ERROR. Never throws, never claims a send that did not happen.
  async send({ notification, to } = {}) {
    if (!notification || !to) return { ok: false, code: 'BREVO_INVALID_INPUT' };
    const subject = notification.title || 'Farmer Marketplace notification';
    const text = notification.body || '';
    let result;
    try {
      result = await postJson({
        url: 'https://api.brevo.com/v3/smtp/email',
        headers: {
          'api-key': this.apiKey,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: {
          sender: { name: this.senderName, email: this.senderEmail },
          to: [{ email: to }],
          subject,
          textContent: text,
          htmlContent: `<p>${escapeHtml(text)}</p>`,
        },
        fetchImpl: this.fetchImpl,
      });
    } catch {
      return { ok: false, code: 'BREVO_ERROR' };
    }
    if (result.ok) return { ok: true };
    return { ok: false, code: `BREVO_HTTP_${result.status}` };
  }
}

// One adapter for the whole process. Credentials are read at CALL time
// (not require time) so a redeploy with the env vars set picks the real
// adapter up with no code change — and so tests can toggle it. The
// default export stays the stub singleton, so existing callers that
// require this module directly keep the old fail-closed behaviour when
// no credentials are set.
const adapter = new BrevoStubAdapter();

function getEmailAdapter(opts = {}) {
  const apiKey = readEnvValue(opts.apiKey, 'BREVO_API_KEY');
  const senderEmail = readEnvValue(opts.senderEmail, 'BREVO_SENDER_EMAIL');
  if (!apiKey || !senderEmail) return adapter;
  return new BrevoAdapter({
    apiKey,
    senderEmail,
    senderName: opts.senderName || process.env.BREVO_SENDER_NAME || 'Farmer Marketplace',
    fetchImpl: opts.fetchImpl,
  });
}

module.exports = adapter;
module.exports.BrevoStubAdapter = BrevoStubAdapter;
module.exports.BrevoAdapter = BrevoAdapter;
module.exports.getEmailAdapter = getEmailAdapter;
