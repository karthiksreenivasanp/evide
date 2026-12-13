// Calls the real Groq API with the sample list and prints what the AI reader would offer.
// Run: GROQ_API_KEY=your_key node tests/ai-live.mjs   (behind a proxy on Node 22+: add NODE_USE_ENV_PROXY=1)
import * as C from '../js/core.js';

const key = process.env.GROQ_API_KEY;
if (!key) { console.error('Set GROQ_API_KEY first.'); process.exit(1); }
const model = process.env.GROQ_MODEL || C.AI_DEFAULT_MODEL;
const st = C.demoState();
const text = `DAY 28, Kurukkanmoola
Sc 61 — Jaison and Josemon test his strength on the mango tree. EXT, day. 7:15 AM
സീൻ 62 — ഷിബു ചായക്കടയിൽ നിന്ന് ഉഷയെ കാണാൻ ഇറങ്ങുന്നു. പകൽ 10.30
Scene 63 - Biji travel agency-il ticket book cheyyunnu. Interior, day 1 PM
Lunch break 1:30 PM
Scene 64 - Saajan and Jaison at the police station, after lunch`;

const t0 = Date.now();
const { rows, model: used } = await C.requestAiScenes({ text, cast: st.cast, key, model });
console.log(`${used} answered in ${Date.now() - t0} ms\n`);
for (const r of rows) {
  const cast = C.castNames(st, r.castIds).map(c => c.character.split('/').pop().trim());
  console.log(`${r.ok ? 'ready  ' : 'check  '} ${r.number || '-'} ${r.time || '--:--'} ${[r.setting, r.storyTime].filter(Boolean).join('/') || ''} | ${r.description} | ${r.location || ''} | ${cast.join(', ')}${r.issues.length ? ' | ' + r.issues.join('; ') : ''}`);
}
