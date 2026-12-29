interface Env { DATA_WORKER_URL?: string }
export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DATA_WORKER_URL) return Response.json({ error: "DATA_WORKER_URL not configured" }, { status: 503 });
  const incoming = new URL(request.url);
  const target = new URL(incoming.pathname + incoming.search, env.DATA_WORKER_URL);
  const headers = new Headers(request.headers);
  headers.delete("host");
  return fetch(target, { method: request.method, headers, body: ["GET","HEAD"].includes(request.method) ? undefined : request.body, redirect: "manual" });
};
