const valid = (p: string) => {
  const s = p.split("/").filter(Boolean);
  if (!s.length) return true;
  if (s[0] === "oauth") return s.length === 2 && s[1] === "callback";
  const v = s[0], r = s.slice(1);
  return (v === "market" && r.length <= 1) ||
    (v === "trade" && (r.length === 0 || (r.length === 1 && r[0] === "select") || (r.length === 2 && ["select","token","history"].includes(r[0])))) ||
    (v === "mint" && (r.length === 0 || (r.length === 2 && r[0] === "token"))) ||
    (v === "explorer" && (r.length === 0 || (r.length === 2 && ["block","transactions","tokens","inspect"].includes(r[0])))) ||
    (v === "wallet" && (r.length === 0 || (r.length === 2 && r[0] === "user"))) || (v === "activity" && (r.length === 0 || (r.length === 2 && r[0] === "user"))) ||
    ((v === "deploy" || v === "docs") && r.length === 0);
};
export const onRequest: PagesFunction = async ({ request, env, next }) => {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/assets/") || /\.[a-z0-9]+$/i.test(url.pathname)) return next();
  const asset = valid(url.pathname) ? "/index.html" : "/404.html";
  const res = await env.ASSETS.fetch(new URL(asset, url));
  let html = await res.text();
  const share = `${url.origin}${url.pathname}${url.search}`.replace(/"/g, "%22").replace(/</g, "%3C");
  if (html.includes('property="og:url"')) html = html.replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${share}" />`);
  else html = html.replace("</head>", `<meta property="og:title" content="XIA - Chia Inscription Asset" /><meta property="og:description" content="XIA is an on-chain inscription asset protocol on Chia, where fixed token lots live inside one-mojo coins and move by puzzle rules." /><meta property="og:image" content="${url.origin}/og-image.png" /><meta property="og:type" content="website" /><meta property="og:url" content="${share}" /><meta name="twitter:card" content="summary_large_image" /><meta name="twitter:image" content="${url.origin}/og-image.png" /></head>`);
  return new Response(html, { status: asset === "/404.html" ? 404 : 200, headers: { "content-type": "text/html; charset=utf-8" } });
};
