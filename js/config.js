// Site settings.
// aiEndpoint: URL of the small server that holds the AI key (worker/groq-proxy.js).
// Leave it empty here. The publish workflow fills it in on the live site when the
// repository has the secrets GROQ_API_KEY and CLOUDFLARE_API_TOKEN. The key itself
// never reaches the browser or this repository.
export const CONFIG = {
  aiEndpoint: ''
};
