'use strict';
/**
 * Provider adapters — env-gated real adapters (PR: provider-adapters-live).
 *
 * Contract under test:
 * - With NO credentials in env, getLlmProvider()/getEmailAdapter()/
 *   getSmsAdapter() return the fail-closed stubs: isConfigured() false,
 *   Groq generate() rejects 503 LLM_NOT_CONFIGURED, Brevo/httpSMS send()
 *   resolves { ok: false, code: 'PROVIDER_NOT_CONFIGURED' } — and no
 *   network call is ever made.
 * - With credentials set, the getters return the real adapter, which
 *   calls the provider HTTP API with fetch (injected in tests — the
 *   real providers are never hit here): Groq chat completions,
 *   Brevo transactional email, httpSMS send. A 2xx is { ok: true }
 *   (Groq: the reply text); a non-2xx is { ok: false } / a 502 with
 *   the provider status as the code — never a fake success.
 * - The notification worker resolves its default adapters per run, so
 *   with BREVO_* set a pending email row is actually sent through the
 *   (mocked) Brevo API and marked 'sent'; without them the row is
 *   retried, never marked 'sent'.
 *
 * Hand-checked literals (NOT derived from the code):
 * - Groq 200 fixture returns 'Gehun ka bhaav 2400 rupaye hai.' and the
 *   test asserts that exact string, the Bearer header, and the default
 *   model 'llama-3.3-70b-versatile'.
 * - Brevo 401 fixture -> { ok: false, code: 'BREVO_HTTP_401' };
 *   httpSMS 401 fixture -> { ok: false, code: 'HTTPSMS_HTTP_401' }.
 * - Worker wiring: one pending email row + BREVO env + mocked fetch
 *   returning 201 -> counts.sent 1 and the row update carries
 *   delivery_status 'sent'.
 */

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';
process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_mock';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'test-secret';

const mockHolder = { supabase: null, razorpay: null };

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => mockHolder.supabase,
}));
jest.mock('razorpay', () => jest.fn().mockImplementation(() => mockHolder.razorpay));

const ENV_KEYS = [
  'GROQ_API_KEY', 'GROQ_MODEL',
  'BREVO_API_KEY', 'BREVO_SENDER_EMAIL', 'BREVO_SENDER_NAME',
  'HTTPSMS_API_KEY', 'HTTPSMS_FROM',
];

function clearProviderEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

function mockFetch({ ok, status, body = {} } = {}) {
  const fn = jest.fn().mockResolvedValue({
    ok: ok !== undefined ? ok : status >= 200 && status < 300,
    status: status ?? 200,
    json: async () => body,
  });
  return fn;
}

// Minimal thenable query mock for processPending: every chain method
// returns the same query object; awaiting it resolves the preset
// result for the table (updates are captured, not applied).
function makeMockSupabase({ row, profile }) {
  const updates = [];
  const client = {
    from(table) {
      const q = {
        _update: null,
        select() { return q; },
        in() { return q; },
        or() { return q; },
        order() { return q; },
        limit() { return q; },
        eq() { return q; },
        update(fields) { q._update = fields; return q; },
        then(resolve) {
          if (q._update) {
            updates.push(q._update);
            resolve({ error: null });
            return;
          }
          if (table === 'notifications') resolve({ data: [row], error: null });
          else if (table === 'notification_preferences') resolve({ data: [], error: null });
          else if (table === 'profiles') resolve({ data: [profile], error: null });
          else resolve({ data: [], error: null });
        },
      };
      return q;
    },
  };
  return { client, updates };
}

describe('groq adapter', () => {
  beforeEach(() => { clearProviderEnv(); jest.resetModules(); });
  afterEach(() => { clearProviderEnv(); });

  test('no key: stub, fails closed, never calls fetch', async () => {
    const fetchImpl = mockFetch({ status: 200, body: { choices: [{ message: { content: 'x' } }] } });
    const { getLlmProvider } = require('../services/llmProvider');
    const provider = getLlmProvider({ fetchImpl });
    expect(provider.isConfigured()).toBe(false);
    expect(provider.name).toBe('groq-stub');
    await expect(provider.generate('gehun ka bhaav kya hai'))
      .rejects.toMatchObject({ status: 503, code: 'LLM_NOT_CONFIGURED' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('with key: posts to groq chat completions and returns the reply text', async () => {
    const fetchImpl = mockFetch({
      status: 200,
      body: { choices: [{ message: { content: 'Gehun ka bhaav 2400 rupaye hai.' } }] },
    });
    const { getLlmProvider } = require('../services/llmProvider');
    const provider = getLlmProvider({ apiKey: 'gsk_test_key', fetchImpl });
    expect(provider.isConfigured()).toBe(true);
    expect(provider.name).toBe('groq');
    await expect(provider.generate('gehun ka bhaav kya hai'))
      .resolves.toBe('Gehun ka bhaav 2400 rupaye hai.');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(opts.headers.Authorization).toBe('Bearer gsk_test_key');
    const body = JSON.parse(opts.body);
    expect(body.model).toBe('llama-3.3-70b-versatile');
    expect(body.messages).toEqual([{ role: 'user', content: 'gehun ka bhaav kya hai' }]);
  });

  test('with key: GROQ_MODEL env overrides the default model', async () => {
    process.env.GROQ_MODEL = 'llama-3.1-8b-instant';
    const fetchImpl = mockFetch({ status: 200, body: { choices: [{ message: { content: 'hi' } }] } });
    const { getLlmProvider } = require('../services/llmProvider');
    const provider = getLlmProvider({ apiKey: 'gsk_test_key', fetchImpl });
    await provider.generate('hi');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).model).toBe('llama-3.1-8b-instant');
  });

  test('with key: upstream 500 -> 502, never a fabricated answer', async () => {
    const fetchImpl = mockFetch({ status: 500, body: {} });
    const { getLlmProvider } = require('../services/llmProvider');
    const provider = getLlmProvider({ apiKey: 'gsk_test_key', fetchImpl });
    await expect(provider.generate('hi'))
      .rejects.toMatchObject({ status: 502, code: 'LLM_UPSTREAM_ERROR' });
  });

  test('with key: empty choices -> 502, never an empty answer', async () => {
    const fetchImpl = mockFetch({ status: 200, body: { choices: [] } });
    const { getLlmProvider } = require('../services/llmProvider');
    const provider = getLlmProvider({ apiKey: 'gsk_test_key', fetchImpl });
    await expect(provider.generate('hi'))
      .rejects.toMatchObject({ status: 502, code: 'LLM_UPSTREAM_ERROR' });
  });
});

// Brevo + httpSMS share one delivery-adapter shape (env-gated getter,
// send() returning { ok } codes, fetch POST of a JSON body), so the same
// four tests run against both from one case table instead of two
// copy-pasted describes. The hand-checked literals (URLs, headers,
// codes, bodies) live in the table, not in the tests.
const DELIVERY_ADAPTER_CASES = [
  {
    label: 'brevo email adapter',
    modulePath: '../services/delivery/emailAdapter',
    getterName: 'getEmailAdapter',
    creds: { apiKey: 'xkeysib_test', senderEmail: 'noreply@example.test' },
    badCreds: { apiKey: 'xkeysib_bad', senderEmail: 'noreply@example.test' },
    url: 'https://api.brevo.com/v3/smtp/email',
    headerName: 'api-key',
    headerValue: 'xkeysib_test',
    okStatus: 201,
    code401: 'BREVO_HTTP_401',
    errorCode: 'BREVO_ERROR',
    to: 'buyer@example.test',
    sendArgs: { notification: { id: 'n1', title: 'Naya order', body: 'Order ban gaya.' }, to: 'buyer@example.test' },
    assertBody: (body) => {
      expect(body.sender.email).toBe('noreply@example.test');
      expect(body.to).toEqual([{ email: 'buyer@example.test' }]);
      expect(body.subject).toBe('Naya order');
      expect(body.textContent).toBe('Order ban gaya.');
    },
  },
  {
    label: 'httpsms sms adapter',
    modulePath: '../services/delivery/smsAdapter',
    getterName: 'getSmsAdapter',
    creds: { apiKey: 'hs_test', from: '+919999999999' },
    badCreds: { apiKey: 'hs_bad', from: '+919999999999' },
    url: 'https://api.httpsms.com/v1/messages/send',
    headerName: 'x-api-key',
    headerValue: 'hs_test',
    okStatus: 202,
    code401: 'HTTPSMS_HTTP_401',
    errorCode: 'HTTPSMS_ERROR',
    to: '+918888888888',
    sendArgs: { notification: { id: 'n1', title: 'Naya order', body: 'Order ban gaya.' }, to: '+918888888888' },
    assertBody: (body) => {
      expect(body).toEqual({
        from: '+919999999999',
        to: '+918888888888',
        content: 'Naya order: Order ban gaya.',
      });
    },
  },
];

for (const c of DELIVERY_ADAPTER_CASES) {
  describe(c.label, () => {
    beforeEach(() => { clearProviderEnv(); jest.resetModules(); });
    afterEach(() => { clearProviderEnv(); });

    test('no credentials: stub, never claims a send', async () => {
      const adapter = require(c.modulePath)[c.getterName]();
      expect(adapter.isConfigured()).toBe(false);
      await expect(adapter.send({ notification: { title: 'T', body: 'B' }, to: c.to }))
        .resolves.toEqual({ ok: false, code: 'PROVIDER_NOT_CONFIGURED' });
    });

    test('with credentials: posts to the provider and returns ok on 2xx', async () => {
      const fetchImpl = mockFetch({ status: c.okStatus, body: { messageId: 'm1' } });
      const adapter = require(c.modulePath)[c.getterName]({ ...c.creds, fetchImpl });
      expect(adapter.isConfigured()).toBe(true);
      await expect(adapter.send(c.sendArgs)).resolves.toEqual({ ok: true });
      const [url, opts] = fetchImpl.mock.calls[0];
      expect(url).toBe(c.url);
      expect(opts.headers[c.headerName]).toBe(c.headerValue);
      c.assertBody(JSON.parse(opts.body));
    });

    test('with credentials: provider 401 -> HTTP_401 code, never ok', async () => {
      const fetchImpl = mockFetch({ status: 401, body: {} });
      const adapter = require(c.modulePath)[c.getterName]({ ...c.badCreds, fetchImpl });
      await expect(adapter.send({ notification: { title: 'T', body: 'B' }, to: c.to }))
        .resolves.toEqual({ ok: false, code: c.code401 });
    });

    test('with credentials: network failure -> error code, never throws', async () => {
      const fetchImpl = jest.fn().mockRejectedValue(new Error('socket hang up'));
      const adapter = require(c.modulePath)[c.getterName]({ ...c.creds, fetchImpl });
      await expect(adapter.send({ notification: { title: 'T', body: 'B' }, to: c.to }))
        .resolves.toEqual({ ok: false, code: c.errorCode });
    });
  });
}

// One pending email row through the worker with a mocked fetch.
// Both worker tests share this arrange; each keeps its own assertions.
async function runWorkerOnce(fetchMock) {
  const realFetch = global.fetch;
  global.fetch = fetchMock;
  try {
    const { processPending } = require('../jobs/notificationWorker');
    const row = {
      id: 'row1', user_id: 'user1', type: 'order_created',
      title: 'Naya order', body: 'Order ban gaya.', payload: {},
      channel: 'email', delivery_status: 'pending', attempts: 0,
      next_attempt_at: null, created_at: '2026-11-30T00:00:00.000Z',
    };
    const { client, updates } = makeMockSupabase({
      row,
      profile: { email_address: 'buyer@example.test', phone_number: '9999999999' },
    });
    const counts = await processPending(client, undefined, { now: '2026-11-30T10:00:00.000Z' });
    return { counts, updates };
  } finally {
    global.fetch = realFetch;
  }
}

describe('notification worker resolves real adapters from env', () => {
  beforeEach(() => { clearProviderEnv(); jest.resetModules(); });
  afterEach(() => { clearProviderEnv(); jest.restoreAllMocks(); });

  test('BREVO env set: pending email row is sent via brevo and marked sent', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test';
    process.env.BREVO_SENDER_EMAIL = 'noreply@example.test';
    const fetchMock = mockFetch({ status: 201, body: { messageId: 'm1' } });
    const { counts, updates } = await runWorkerOnce(fetchMock);
    expect(counts.sent).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.brevo.com/v3/smtp/email');
    expect(updates).toHaveLength(1);
    expect(updates[0].delivery_status).toBe('sent');
  });

  test('no BREVO env: pending email row is retried, never marked sent, fetch never called', async () => {
    const fetchMock = mockFetch({ status: 201, body: {} });
    const { counts, updates } = await runWorkerOnce(fetchMock);
    expect(counts.sent).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
    expect(updates[0].delivery_status).toBeUndefined();
    expect(updates[0].next_attempt_at).toBe('2026-11-30T10:02:00.000Z');
  });
});
