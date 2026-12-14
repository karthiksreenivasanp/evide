// Calls the real Sarvam API: reads the sample scene list, then transcribes any audio files given on the command line.
// Run: SARVAM_API_KEY=your_key node tests/ai-live.mjs [clip.wav ...]
// Behind a proxy on Node 22+, add NODE_USE_ENV_PROXY=1. The key is read from the environment only.
import { readFile } from 'node:fs/promises';
import * as C from '../js/core.js';

const key = process.env.SARVAM_API_KEY;
if (!key) { console.error('Set SARVAM_API_KEY first.'); process.exit(1); }
const st = C.demoState();
const text = `DAY 28, Kurukkanmoola
Sc 61 — Jaison and Josemon test his strength on the mango tree. EXT, day. 7:15 AM
സീൻ 62 — ഷിബു ചായക്കടയിൽ നിന്ന് ഉഷയെ കാണാൻ ഇറങ്ങുന്നു. പകൽ 10.30
Scene 63 - Biji travel agency-il ticket book cheyyunnu. Interior, day 1 PM
Lunch break 1:30 PM
Scene 64 - Saajan and Jaison at the police station, after lunch`;

let t0 = Date.now();
const { rows, model } = await C.requestAiScenes({ text, cast: st.cast, key });
console.log(`${model} answered in ${Date.now() - t0} ms\n`);
for (const r of rows) {
  const cast = C.castNames(st, r.castIds).map(c => c.character.split('/').pop().trim());
  console.log(`${r.ok ? 'ready  ' : 'check  '} ${r.number || '-'} ${r.time || '--:--'} ${[r.setting, r.storyTime].filter(Boolean).join('/') || ''} | ${r.description} | ${r.location || ''} | ${cast.join(', ')}${r.issues.length ? ' | ' + r.issues.join('; ') : ''}`);
}

const types = { wav: 'audio/wav', webm: 'audio/webm', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg' };
for (const file of process.argv.slice(2)) {
  const ext = file.split('.').pop().toLowerCase();
  const blob = new Blob([await readFile(file)], { type: types[ext] || 'application/octet-stream' });
  t0 = Date.now();
  const res = await C.transcribeAudio({ blob, key, keyterms: C.speechKeyterms(st), filename: `speech.${ext}` });
  const line = C.normalizeSpoken(res.text);
  const scene = C.parseSceneLine(line);
  console.log(`\n${file}: ${C.languageName(res.language) || 'unknown language'} (${res.probability ?? '?'}) in ${Date.now() - t0} ms\n  heard: ${res.text}\n  line:  ${line}\n  scene: ${scene.number || '-'} ${scene.time || '--:--'} ${scene.description}`);
}
