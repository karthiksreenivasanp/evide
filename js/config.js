// Site settings for the AI helpers (reading pasted scene lists and spoken scenes).
// aiBase: address of the AI service. Empty means Sarvam's own API (https://api.sarvam.ai).
//         A small server of your own that adds the key and forwards to Sarvam also works here;
//         then add its address to connect-src in the Content-Security-Policy in index.html.
// aiKey:  a Sarvam API subscription key. Keep it empty in the repository: the publish workflow fills it
//         from the SARVAM_API_KEY secret. Anyone who opens the published site can read it.
// With neither set, Evide reads scene numbers and times on the device and uses the browser's own voice typing.
export const CONFIG = {
  aiBase: '',
  aiKey: ''
};
