export async function onRequestGet({ env }) {
  return Response.json(
    {
      ok: true,
      service: 'audit.farkhanmaul.id',
      modules: ['web', 'person'],
      integrations: {
        pagespeed: Boolean(env.PAGESPEED_API_KEY),
        tavily: Boolean(env.TAVILY_API_KEY),
        cerebras: Boolean(env.CEREBRAS_API_KEY),
        groq: Boolean(env.GROQ_API_KEY),
        cohere: Boolean(env.COHERE_API_KEY),
        openrouter: Boolean(env.OPENROUTER_API_KEY),
        ipinfo: Boolean(env.IPINFO_TOKEN),
        virustotal: Boolean(env.VIRUSTOTAL_API_KEY),
        github: Boolean(env.GITHUB_TOKEN),
        gravatar: Boolean(env.GRAVATAR_API_KEY),
        googleKnowledgeGraph: Boolean(env.GOOGLE_KG_API_KEY),
      },
    },
    { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }
  );
}
