export async function onRequestGet({ env }) {
  return Response.json(
    {
      ok: true,
      pagespeedConfigured: Boolean(env.PAGESPEED_API_KEY),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
