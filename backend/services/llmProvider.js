'use strict';
// LLM provider adapter (Stage 8, module G) — interface + Groq stub +
// env-gated real Groq adapter.
//
// The provider choice is a HUMAN decision (Rishabh): which provider,
// which model, which key, and whether the assistant may ever call an
// LLM at all. The real adapter exists here, but it is INERT without a
// key: getLlmProvider() returns the stub — and generate() fails closed
// with 503 LLM_NOT_CONFIGURED — whenever GROQ_API_KEY is unset. The
// key comes from process.env ONLY (Render env var at runtime), never
// from a file, and is never logged. No SDK is added: the adapter calls
// Groq's OpenAI-compatible chat-completions endpoint with fetch.
//
// The structured core pipeline (assistantService) NEVER calls this
// adapter: answers are built from the platform's own data with
// templates, never generated. This adapter exists so that, if Rishabh
// later wants free-text help (e.g. drafting a message), the wiring
// point is one adapter — not a new dependency scattered through the
// service layer.
//
// Activation (Rishabh's step — no key exists in this repo or in the
// vault): set GROQ_API_KEY (and optionally GROQ_MODEL) in the Render
// dashboard and redeploy. Until then every call fails closed.
const { AppError } = require('../utils/errors');
const { postJson, StubAdapter, readEnvValue } = require('./delivery/httpProvider');

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';
const GROQ_TIMEOUT_MS = 30000;

function notConfigured() {
  return new AppError(
    503,
    'LLM_NOT_CONFIGURED',
    'No AI provider is configured. Ask Rishabh to choose a provider and supply a key.',
  );
}

// The single adapter interface every provider must satisfy.
class GroqStubProvider extends StubAdapter {
  constructor() {
    super('groq-stub');
  }

  // Never returns a fabricated answer — rejects, always.
  async generate(/* prompt */) {
    throw notConfigured();
  }
}

// Real Groq adapter. Constructed only when a key is present (see
// getLlmProvider). fetchImpl is injectable so tests never hit the
// network; production passes nothing and uses the global fetch.
class GroqProvider {
  constructor({ apiKey, model = DEFAULT_GROQ_MODEL, fetchImpl = fetch } = {}) {
    this.name = 'groq';
    this.apiKey = apiKey;
    this.model = model;
    this.fetchImpl = fetchImpl;
  }

  isConfigured() {
    return Boolean(this.apiKey);
  }

  // Returns the model's reply text. Any upstream problem is a 502 —
  // never a fabricated answer, never a leaked upstream body.
  async generate(prompt, { system } = {}) {
    if (typeof prompt !== 'string' || !prompt.trim()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'prompt is required.');
    }
    const messages = [];
    if (system) messages.push({ role: 'system', content: system });
    messages.push({ role: 'user', content: prompt });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GROQ_TIMEOUT_MS);
    let result;
    try {
      result = await postJson({
        url: GROQ_API_URL,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: { model: this.model, messages },
        fetchImpl: this.fetchImpl,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      throw new AppError(
        502,
        err && err.name === 'AbortError' ? 'LLM_TIMEOUT' : 'LLM_UPSTREAM_ERROR',
        'The AI provider did not answer.',
      );
    }
    clearTimeout(timer);
    if (!result.ok) {
      throw new AppError(502, 'LLM_UPSTREAM_ERROR', 'The AI provider returned an error.');
    }
    const data = result.json;
    const text = data && data.choices && data.choices[0]
      && data.choices[0].message && data.choices[0].message.content;
    if (typeof text !== 'string' || !text.trim()) {
      throw new AppError(502, 'LLM_UPSTREAM_ERROR', 'The AI provider returned no text.');
    }
    return text.trim();
  }
}

// One provider for the whole process. The key is read at CALL time
// (not require time) so a redeploy with the env var set picks the real
// adapter up with no code change — and so tests can toggle it.
function getLlmProvider(opts = {}) {
  const apiKey = readEnvValue(opts.apiKey, 'GROQ_API_KEY');
  if (!apiKey) return new GroqStubProvider();
  return new GroqProvider({
    apiKey,
    model: opts.model || process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL,
    fetchImpl: opts.fetchImpl,
  });
}

module.exports = { getLlmProvider, GroqStubProvider, GroqProvider, DEFAULT_GROQ_MODEL };
