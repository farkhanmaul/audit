export async function onRequestGet({ env }) {
  return Response.json(
    {
      ok: true,
      service: 'audit.farkhanmaul.id',
      modules: ['web', 'bot', 'apps', 'person'],
      integrations: {
        pagespeed: Boolean(env.PAGESPEED_API_KEY),
        gravatar: Boolean(env.GRAVATAR_API_KEY),
        googleKnowledgeGraph: Boolean(env.GOOGLE_KG_API_KEY),
        ipinfo: Boolean(env.IPINFO_TOKEN),
        virustotal: Boolean(env.VIRUSTOTAL_API_KEY),
        github: Boolean(env.GITHUB_TOKEN),
        urlscan: Boolean(env.URLSCAN_API_KEY),
      },
    },
    { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }
  );
}
