import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/groq-proxy.js';

const env = { GROQ_API_KEY: 'gsk_server_side', ALLOWED_ORIGINS: 'https://evide.example' };
const req = (path, { method = 'POST', origin = 'https://evide.example', body } = {}) =>
  new Request(`https://proxy.example/${path}`, { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

test('proxy adds the server key and forwards allowed models only', async () => {
  const realFetch = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => { sent = { url, init }; return new Response('{"choices":[]}', { status: 200 }); };
  try {
    const ok = await worker.fetch(req('chat/completions', { body: { model: 'openai/gpt-oss-120b', messages: [], max_completion_tokens: 99999 } }), env);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://evide.example');
    assert.equal(sent.url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(sent.init.headers.Authorization, 'Bearer gsk_server_side');
    assert.equal(JSON.parse(sent.init.body).max_completion_tokens, 4096);
    const badModel = await worker.fetch(req('chat/completions', { body: { model: 'some/other', messages: [] } }), env);
    assert.equal(badModel.status, 400);
  } finally { globalThis.fetch = realFetch; }
});

test('proxy refuses other websites and unknown paths', async () => {
  assert.equal((await worker.fetch(req('chat/completions', { origin: 'https://elsewhere.example', body: { model: 'openai/gpt-oss-120b' } }), env)).status, 403);
  assert.equal((await worker.fetch(req('admin', { method: 'GET' }), env)).status, 404);
  const models = await worker.fetch(req('models', { method: 'GET' }), env);
  assert.deepEqual((await models.json()).data.map(m => m.id), ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
});
