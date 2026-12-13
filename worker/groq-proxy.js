// Optional: a tiny Cloudflare Worker that keeps the Groq key on a server,
// so everyone who opens Evide can use the AI reader without a key of their own.
//
// Deploy (free plan is enough):
//   npm create cloudflare@latest evide-ai -- --type hello-world   (or paste this file in the dashboard editor)
//   npx wrangler secret put GROQ_API_KEY        # paste the key here, never in the repo
//   set the variable ALLOWED_ORIGINS to your site, e.g. https://www.karthiksreenivasanp.social
//   npx wrangler deploy
// Then put the worker URL in js/config.js as aiProxy and push.

const MODELS = new Set(['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
const MAX_BODY = 60_000;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const okOrigin = allowed.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': okOrigin ? origin : 'null',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin'
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: okOrigin ? 204 : 403, headers: cors });
    if (!okOrigin) return json({ error: { message: 'Origin not allowed' } }, 403, cors);

    const path = new URL(request.url).pathname.replace(/^\/+/, '');
    if (request.method === 'GET' && path === 'models') {
      return json({ data: [...MODELS].map(id => ({ id })) }, 200, cors);
    }
    if (request.method !== 'POST' || path !== 'chat/completions') return json({ error: { message: 'Not found' } }, 404, cors);

    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: { message: 'Request too large' } }, 413, cors);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: { message: 'Bad JSON' } }, 400, cors); }
    if (!MODELS.has(body.model)) return json({ error: { message: 'Model not allowed' } }, 400, cors);
    body.max_completion_tokens = Math.min(Number(body.max_completion_tokens) || 4096, 4096);

    const upstream = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return new Response(upstream.body, { status: upstream.status, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
};

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}
