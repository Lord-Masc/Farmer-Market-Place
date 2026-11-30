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

describe('brevo email adapter', () => {
  beforeEach(() => { clearProviderEnv(); jest.resetModules(); });
  afterEach(() => { clearProviderEnv(); });

  test('no credentials: stub, never claims a send', async () => {
    const { getEmailAdapter } = require('../services/delivery/emailAdapter');
    const adapter = getEmailAdapter();
    expect(adapter.isConfigured()).toBe(false);
    await expect(adapter.send({ notification: { id: 'n1', title: 'T', body: 'B' }, to: 'a@example.test' }))
      .resolves.toEqual({ ok: false, code: 'PROVIDER_NOT_CONFIGURED' });
  });

  test('with credentials: posts to brevo and returns ok on 201', async () => {
    const fetchImpl = mockFetch({ status: 201, body: { messageId: 'm1' } });
    const { getEmailAdapter } = require('../services/delivery/emailAdapter');
    const adapter = getEmailAdapter({
      apiKey: 'xkeysib_test', senderEmail: 'noreply@example.test', fetchImpl,
    });
    expect(adapter.isConfigured()).toBe(true);
    await expect(adapter.send({
      notification: { id: 'n1', title: 'Naya order', body: 'Order ban gaya.' },
      to: 'buyer@example.test',
    })).resolves.toEqual({ ok: true });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(opts.headers['api-key']).toBe('xkeysib_test');
    const body = JSON.parse(opts.body);
    expect(body.sender.email).toBe('noreply@example.test');
    expect(body.to).toEqual([{ email: 'buyer@example.test' }]);
    expect(body.subject).toBe('Naya order');
    expect(body.textContent).toBe('Order ban gaya.');
  });

  test('with credentials: brevo 401 -> BREVO_HTTP_401, never ok', async () => {
    const fetchImpl = mockFetch({ status: 401, body: {} });
    const { getEmailAdapter } = require('../services/delivery/emailAdapter');
    const adapter = getEmailAdapter({
      apiKey: 'xkeysib_bad', senderEmail: 'noreply@example.test', fetchImpl,
    });
    await expect(adapter.send({ notification: { title: 'T', body: 'B' }, to: 'a@example.test' }))
      .resolves.toEqual({ ok: false, code: 'BREVO_HTTP_401' });
  });

  test('with credentials: network failure -> BREVO_ERROR, never throws', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('socket hang up'));
    const { getEmailAdapter } = require('../services/delivery/emailAdapter');
    const adapter = getEmailAdapter({
      apiKey: 'xkeysib_test', senderEmail: 'noreply@example.test', fetchImpl,
    });
    await expect(adapter.send({ notification: { title: 'T', body: 'B' }, to: 'a@example.test' }))
      .resolves.toEqual({ ok: false, code: 'BREVO_ERROR' });
  });
});

describe('httpsms sms adapter', () => {
  beforeEach(() => { clearProviderEnv(); jest.resetModules(); });
  afterEach(() => { clearProviderEnv(); });

  test('no credentials: stub, never claims a send', async () => {
    const { getSmsAdapter } = require('../services/delivery/smsAdapter');
    const adapter = getSmsAdapter();
    expect(adapter.isConfigured()).toBe(false);
    await expect(adapter.send({ notification: { id: 'n1', title: 'T', body: 'B' }, to: '9999999999' }))
      .resolves.toEqual({ ok: false, code: 'PROVIDER_NOT_CONFIGURED' });
  });

  test('with credentials: posts to httpsms and returns ok on 202', async () => {
    const fetchImpl = mockFetch({ status: 202, body: { data: { id: 'msg1' } } });
    const { getSmsAdapter } = require('../services/delivery/smsAdapter');
    const adapter = getSmsAdapter({ apiKey: 'hs_test', from: '+919999999999', fetchImpl });
    expect(adapter.isConfigured()).toBe(true);
    await expect(adapter.send({
      notification: { id: 'n1', title: 'Naya order', body: 'Order ban gaya.' },
      to: '+918888888888',
    })).resolves.toEqual({ ok: true });
    const [url, opts] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.httpsms.com/v1/messages/send');
    expect(opts.headers['x-api-key']).toBe('hs_test');
    expect(JSON.parse(opts.body)).toEqual({
      from: '+919999999999',
      to: '+918888888888',
      content: 'Naya order: Order ban gaya.',
    });
  });

  test('with credentials: httpsms 401 -> HTTPSMS_HTTP_401, never ok', async () => {
    const fetchImpl = mockFetch({ status: 401, body: {} });
    const { getSmsAdapter } = require('../services/delivery/smsAdapter');
    const adapter = getSmsAdapter({ apiKey: 'hs_bad', from: '+919999999999', fetchImpl });
    await expect(adapter.send({ notification: { title: 'T', body: 'B' }, to: '+918888888888' }))
      .resolves.toEqual({ ok: false, code: 'HTTPSMS_HTTP_401' });
  });
});

describe('notification worker resolves real adapters from env', () => {
  beforeEach(() => { clearProviderEnv(); jest.resetModules(); });
  afterEach(() => { clearProviderEnv(); jest.restoreAllMocks(); });

  test('BREVO env set: pending email row is sent via brevo and marked sent', async () => {
    process.env.BREVO_API_KEY = 'xkeysib_test';
    process.env.BREVO_SENDER_EMAIL = 'noreply@example.test';
    const fetchMock = mockFetch({ status: 201, body: { messageId: 'm1' } });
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
      expect(counts.sent).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.brevo.com/v3/smtp/email');
      expect(updates).toHaveLength(1);
      expect(updates[0].delivery_status).toBe('sent');
    } finally {
      global.fetch = realFetch;
    }
  });

  test('no BREVO env: pending email row is retried, never marked sent, fetch never called', async () => {
    const fetchMock = mockFetch({ status: 201, body: {} });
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
      expect(counts.sent).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(updates).toHaveLength(1);
      expect(updates[0].delivery_status).toBeUndefined();
      expect(updates[0].next_attempt_at).toBe('2026-11-30T10:02:00.000Z');
    } finally {
      global.fetch = realFetch;
    }
  });
});
