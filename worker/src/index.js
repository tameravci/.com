const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9/-]{0,160}$/;

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowed =
    origin === "https://tameravci.com" ||
    origin === "https://www.tameravci.com" ||
    origin.startsWith("http://localhost:") ||
    origin.startsWith("http://127.0.0.1:");

  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://tameravci.com",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function json(data, status = 200, request) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request),
    },
  });
}

async function hashIp(ip) {
  if (!ip) return "unknown";
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  return [...new Uint8Array(buf)].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function handleSubscribe(request, env) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Invalid request body." }, 400, request);
  }

  // Honeypot check: pretend success so bots move on
  if (payload.website && String(payload.website).trim() !== "") {
    return json({ ok: true, message: "Subscribed! Thanks for reading." }, 200, request);
  }

  const email = String(payload.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return json({ error: "Please enter a valid email address." }, 400, request);
  }

  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO subscribers (email) VALUES (?)"
  )
    .bind(email)
    .run();

  const already = res.meta && res.meta.changes === 0;
  return json(
    {
      ok: true,
      message: already
        ? "You're already subscribed!"
        : "Subscribed! Thanks for reading.",
    },
    200,
    request
  );
}

async function handleGetComments(request, env, url) {
  const slug = String(url.searchParams.get("slug") || "").trim().replace(/^\/+|\/+$/g, "");
  if (!SLUG_RE.test(slug)) {
    return json({ error: "Invalid post slug." }, 400, request);
  }

  const { results } = await env.DB.prepare(
    "SELECT id, author, body, created_at FROM comments WHERE slug = ? ORDER BY created_at ASC LIMIT 200"
  )
    .bind(slug)
    .all();

  return json({ comments: results || [] }, 200, request);
}

async function handlePostComment(request, env) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Invalid request body." }, 400, request);
  }

  // Honeypot check
  if (payload.website && String(payload.website).trim() !== "") {
    return json({ ok: true }, 201, request);
  }

  const slug = String(payload.slug || "").trim().replace(/^\/+|\/+$/g, "");
  const author = String(payload.author || "").trim();
  const body = String(payload.body || "").trim();

  if (!SLUG_RE.test(slug)) {
    return json({ error: "Invalid post slug." }, 400, request);
  }
  if (author.length < 1 || author.length > 60) {
    return json({ error: "Name must be between 1 and 60 characters." }, 400, request);
  }
  if (body.length < 1 || body.length > 2000) {
    return json({ error: "Comment must be between 1 and 2000 characters." }, 400, request);
  }

  // Simple spam rate limit: max 5 comments per 10 minutes per hashed IP
  const ipHash = await hashIp(request.headers.get("CF-Connecting-IP") || "");
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM comments WHERE ip_hash = ? AND created_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 minutes')"
  )
    .bind(ipHash)
    .first();

  if (recent && recent.cnt >= 5) {
    return json({ error: "You're commenting a bit fast. Please try again in a few minutes." }, 429, request);
  }

  const inserted = await env.DB.prepare(
    "INSERT INTO comments (slug, author, body, ip_hash) VALUES (?, ?, ?, ?) RETURNING id, author, body, created_at"
  )
    .bind(slug, author, body, ipHash)
    .first();

  return json({ ok: true, comment: inserted }, 201, request);
}

function handleLegacyBlogRedirect(url) {
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path === "/" || path === "/entries" || path === "/bookmarks" || path.startsWith("/bookmarks/")) {
    return Response.redirect("https://tameravci.com/blog/", 301);
  }
  if (path === "/2025-investment-theory") {
    return Response.redirect("https://tameravci.com/blog/investing-in-2025/", 301);
  }
  if (path.startsWith("/entries/")) {
    const slug = path.slice("/entries/".length).replace(/^\/+|\/+$/g, "");
    const target = slug ? `https://tameravci.com/blog/${slug}/` : "https://tameravci.com/blog/";
    return Response.redirect(target, 301);
  }

  const slug = path.replace(/^\/+|\/+$/g, "");
  return Response.redirect(`https://tameravci.com/blog/${slug}/`, 301);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.hostname === "blog.tameravci.com") {
      return handleLegacyBlogRedirect(url);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    try {
      if (url.pathname === "/api/subscribe" && request.method === "POST") {
        return await handleSubscribe(request, env);
      }
      if (url.pathname === "/api/comments" && request.method === "GET") {
        return await handleGetComments(request, env, url);
      }
      if (url.pathname === "/api/comments" && request.method === "POST") {
        return await handlePostComment(request, env);
      }
      return json({ error: "Not found." }, 404, request);
    } catch (err) {
      return json({ error: "Internal server error." }, 500, request);
    }
  },
};
