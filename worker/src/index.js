const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9/-]{0,160}$/;
const FILENAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/;

let jwksCache = { keys: null, fetchedAt: 0, domain: "" };

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowed =
    origin === "https://tameravci.com" ||
    origin === "https://www.tameravci.com" ||
    origin.startsWith("http://localhost:") ||
    origin.startsWith("http://127.0.0.1:");

  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://tameravci.com",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Credentials": "true",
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

/* ---------- Legacy blog.tameravci.com 301 redirects ---------- */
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

/* ---------- Public Subscribe + Comments ---------- */
async function handleSubscribe(request, env) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Invalid request body." }, 400, request);
  }

  if (payload.website && String(payload.website).trim() !== "") {
    return json({ ok: true, message: "Subscribed! Thanks for reading." }, 200, request);
  }

  const email = String(payload.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return json({ error: "Please enter a valid email address." }, 400, request);
  }

  const res = await env.DB.prepare("INSERT OR IGNORE INTO subscribers (email) VALUES (?)")
    .bind(email)
    .run();

  const already = res.meta && res.meta.changes === 0;
  return json(
    {
      ok: true,
      message: already ? "You're already subscribed!" : "Subscribed! Thanks for reading.",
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

/* ---------- Cloudflare Access JWT Verification ---------- */
function base64UrlToUint8Array(str) {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function getAccessJwtFromRequest(request) {
  const hdr = request.headers.get("Cf-Access-Jwt-Assertion");
  if (hdr) return hdr.trim();
  const cookie = request.headers.get("Cookie") || "";
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

async function getAccessJwks(teamDomain, forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && jwksCache.keys && jwksCache.domain === teamDomain && now - jwksCache.fetchedAt < 3600_000) {
    return jwksCache.keys;
  }
  const cleanDomain = teamDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const res = await fetch(`https://${cleanDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("Failed to fetch Cloudflare Access JWKS");
  const data = await res.json();
  jwksCache = { keys: data.keys || [], fetchedAt: now, domain: teamDomain };
  return jwksCache.keys;
}

async function verifyAccessJwt(request, env) {
  const teamDomain = (env.CF_ACCESS_TEAM_DOMAIN || "").trim();
  const expectedAud = (env.CF_ACCESS_AUD || "").trim();
  if (!teamDomain || !expectedAud) {
    return { ok: false, status: 503, error: "Cloudflare Access is not configured on this Worker yet (missing CF_ACCESS_TEAM_DOMAIN / CF_ACCESS_AUD)." };
  }

  const token = getAccessJwtFromRequest(request);
  if (!token) {
    return { ok: false, status: 401, error: "Authentication required (Cloudflare Access token missing)." };
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: "Invalid Access token format." };
  }

  let header, claims;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[1])));
  } catch {
    return { ok: false, status: 401, error: "Malformed Access token." };
  }

  const audList = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audList.includes(expectedAud)) {
    return { ok: false, status: 403, error: "Access token audience mismatch." };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!claims.exp || claims.exp < nowSec) {
    return { ok: false, status: 401, error: "Access session expired. Please refresh to sign in again." };
  }

  let keys = await getAccessJwks(teamDomain, false);
  let jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) {
    keys = await getAccessJwks(teamDomain, true);
    jwk = keys.find(k => k.kid === header.kid);
  }
  if (!jwk) {
    return { ok: false, status: 401, error: "Unknown signing key." };
  }

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const sigBytes = base64UrlToUint8Array(parts[2]);
  const msgBytes = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, sigBytes, msgBytes);
  if (!valid) {
    return { ok: false, status: 401, error: "Invalid Access token signature." };
  }

  const email = String(claims.email || "").toLowerCase();
  if (env.ADMIN_EMAILS) {
    const allowed = env.ADMIN_EMAILS.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    if (allowed.length && !allowed.includes(email)) {
      return { ok: false, status: 403, error: "Email not authorized for admin access." };
    }
  }

  return { ok: true, email };
}

/* ---------- GitHub Helpers (Read & Atomic Publish) ---------- */
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function base64ToUtf8(b64) {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function ghFetch(env, path, opts = {}) {
  if (!env.GITHUB_TOKEN) {
    throw new Error("GITHUB_TOKEN secret is not configured on this Worker.");
  }
  const owner = env.GITHUB_OWNER || "tameravci";
  const repo = env.GITHUB_REPO || ".com";
  const url = `https://api.github.com/repos/${owner}/${repo}${path}`;
  const res = await fetch(url, {
    ...opts,
    headers: {
      "Authorization": `Bearer ${env.GITHUB_TOKEN}`,
      "Accept": "application/vnd.github+json",
      "User-Agent": "tameravci-blog-admin/1.0",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data.message || `GitHub API error (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

function yamlEscape(val) {
  return `"${String(val || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function deriveDescription(body, fallback) {
  const paras = String(body || "").split(/\n\s*\n/);
  for (const raw of paras) {
    let p = raw.trim();
    if (!p || /^(#|!\[|```|\||---|<|https?:\/\/\S+$)/.test(p)) continue;
    p = p.replace(/!\[[^\]]*\]\([^)]+\)/g, "");
    p = p.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    p = p.replace(/[*_`~]+/g, "");
    p = p.replace(/<[^>]+>/g, "");
    p = p.replace(/\s+/g, " ").trim();
    if (p.length < 20) continue;
    if (p.length > 165) {
      p = p.slice(0, 162).replace(/\s+\S*$/, "").replace(/[.,;:-]+$/, "") + "...";
    }
    return p;
  }
  return fallback;
}

function serializeMarkdownPost({ title, slug, date, tags, description, body, draft }) {
  const cleanTags = Array.isArray(tags)
    ? tags.map(t => String(t).trim()).filter(Boolean)
    : String(tags || "").split(",").map(t => t.trim()).filter(Boolean);
  const desc = String(description || "").trim() || deriveDescription(body, title);
  const lines = [
    "---",
    `title: ${yamlEscape(title)}`,
    `slug: ${yamlEscape(slug)}`,
    `date: ${date}`,
    `description: ${yamlEscape(desc)}`,
    `tags: [${cleanTags.map(yamlEscape).join(", ")}]`,
  ];
  if (draft) lines.push("draft: true");
  lines.push("---");
  return lines.join("\n") + "\n\n" + String(body || "").trim() + "\n";
}

function parseMarkdownPost(raw, fallbackSlug) {
  const m = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
  if (!m) {
    return { title: fallbackSlug, slug: fallbackSlug, date: "", tags: [], description: "", draft: false, body: raw };
  }
  const fm = m[1];
  const body = m[2].trim();
  const readScalar = (key) => {
    const r = fm.match(new RegExp(`^${key}:\\s*(.*)$`, "m"));
    if (!r) return "";
    let v = r[1].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    return v;
  };
  let tags = [];
  const tm = fm.match(/^tags:\s*\[(.*)\]\s*$/m);
  if (tm && tm[1].trim()) {
    tags = tm[1].split(",").map(s => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  }
  return {
    title: readScalar("title") || fallbackSlug,
    slug: readScalar("slug") || fallbackSlug,
    date: readScalar("date") || "",
    description: readScalar("description") || "",
    draft: readScalar("draft").toLowerCase() === "true",
    tags,
    body,
  };
}

async function listPublishedPosts(env) {
  const owner = env.GITHUB_OWNER || "tameravci";
  const repo = env.GITHUB_REPO || ".com";
  const branch = env.GITHUB_BRANCH || "master";

  // Single GraphQL call fetches frontmatter for all posts under content/blog (including 1-level nested)
  try {
    if (!env.GITHUB_TOKEN) {
      throw new Error("GITHUB_TOKEN secret is not configured on this Worker.");
    }
    const query = `
      query($owner: String!, $repo: String!, $expr: String!) {
        repository(owner: $owner, name: $repo) {
          object(expression: $expr) {
            ... on Tree {
              entries {
                name
                type
                object {
                  ... on Tree {
                    entries {
                      name
                      type
                      object {
                        ... on Blob { text }
                        ... on Tree {
                          entries {
                            name
                            type
                            object {
                              ... on Blob { text }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    `;
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.GITHUB_TOKEN}`,
        "Content-Type": "application/json",
        "User-Agent": "tameravci-blog-admin/1.0",
      },
      body: JSON.stringify({
        query,
        variables: { owner, repo, expr: `${branch}:content/blog` },
      }),
    });
    const gql = await res.json();
    if (!res.ok || gql.errors) {
      throw new Error(gql.errors?.[0]?.message || `GitHub GraphQL error (${res.status})`);
    }
    const entries = gql.data?.repository?.object?.entries || [];
    const posts = [];
    for (const dir of entries) {
      if (dir.type !== "tree") continue;
      for (const child of dir.object?.entries || []) {
        if (child.type === "blob" && child.name === "index.md" && typeof child.object?.text === "string") {
          const parsed = parseMarkdownPost(child.object.text, dir.name);
          posts.push({
            slug: dir.name,
            title: parsed.title || dir.name,
            date: parsed.date || "",
            draft: Boolean(parsed.draft),
          });
        } else if (child.type === "tree") {
          for (const sub of child.object?.entries || []) {
            if (sub.type === "blob" && sub.name === "index.md" && typeof sub.object?.text === "string") {
              const nestedSlug = `${dir.name}/${child.name}`;
              const parsed = parseMarkdownPost(sub.object.text, nestedSlug);
              posts.push({
                slug: nestedSlug,
                title: parsed.title || nestedSlug,
                date: parsed.date || "",
                draft: Boolean(parsed.draft),
              });
            }
          }
        }
      }
    }
    posts.sort((a, b) => (b.date || "").localeCompare(a.date || "") || a.slug.localeCompare(b.slug));
    return posts;
  } catch (gqlErr) {
    // Fallback to REST git tree if GraphQL fails
    const ref = await ghFetch(env, `/git/ref/heads/${branch}`);
    const tree = await ghFetch(env, `/git/trees/${ref.object.sha}?recursive=1`);
    const posts = [];
    for (const item of tree.tree || []) {
      if (item.type === "blob" && item.path.startsWith("content/blog/") && item.path.endsWith("/index.md")) {
        const slug = item.path.slice("content/blog/".length, -"/index.md".length);
        posts.push({ slug, title: slug, date: "", draft: false });
      }
    }
    return posts.sort((a, b) => a.slug.localeCompare(b.slug));
  }
}

async function atomicGitHubCommit(env, files, message) {
  const branch = env.GITHUB_BRANCH || "master";
  const ref = await ghFetch(env, `/git/ref/heads/${branch}`);
  const parentSha = ref.object.sha;
  const parentCommit = await ghFetch(env, `/git/commits/${parentSha}`);
  const baseTreeSha = parentCommit.tree.sha;

  const treeEntries = [];
  for (const f of files) {
    const blob = await ghFetch(env, "/git/blobs", {
      method: "POST",
      body: JSON.stringify({
        content: f.contentBase64,
        encoding: "base64",
      }),
    });
    treeEntries.push({
      path: f.path,
      mode: "100644",
      type: "blob",
      sha: blob.sha,
    });
  }

  const newTree = await ghFetch(env, "/git/trees", {
    method: "POST",
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeEntries,
    }),
  });

  const newCommit = await ghFetch(env, "/git/commits", {
    method: "POST",
    body: JSON.stringify({
      message,
      tree: newTree.sha,
      parents: [parentSha],
    }),
  });

  await ghFetch(env, `/git/refs/heads/${branch}`, {
    method: "PATCH",
    body: JSON.stringify({ sha: newCommit.sha, force: false }),
  });

  return newCommit.sha;
}

/* ---------- Admin Route Handlers ---------- */
async function handleAdmin(request, env, url) {
  const auth = await verifyAccessJwt(request, env);
  if (!auth.ok) {
    return json({ error: auth.error }, auth.status, request);
  }

  const path = url.pathname;

  if (path === "/api/admin/me" && request.method === "GET") {
    return json({ ok: true, email: auth.email }, 200, request);
  }

  if (path === "/api/admin/posts" && request.method === "GET") {
    const { results: drafts } = await env.DB.prepare(
      "SELECT slug, title, date, tags, description, updated_at FROM drafts ORDER BY updated_at DESC"
    ).all();

    let published = [];
    let githubError = null;
    try {
      published = await listPublishedPosts(env);
    } catch (err) {
      githubError = err.message;
    }

    return json(
      {
        drafts: (drafts || []).map(d => ({
          ...d,
          tags: (() => { try { return JSON.parse(d.tags || "[]"); } catch { return []; } })(),
        })),
        published,
        githubError,
      },
      200,
      request
    );
  }

  if (path === "/api/admin/post" && request.method === "GET") {
    const slug = String(url.searchParams.get("slug") || "").trim().replace(/^\/+|\/+$/g, "");
    const source = url.searchParams.get("source") || "draft";
    if (!SLUG_RE.test(slug)) {
      return json({ error: "Invalid slug." }, 400, request);
    }

    if (source === "draft") {
      const row = await env.DB.prepare(
        "SELECT slug, title, date, tags, description, body, updated_at FROM drafts WHERE slug = ?"
      )
        .bind(slug)
        .first();
      if (!row) return json({ error: "Draft not found." }, 404, request);
      const { results: assets } = await env.DB.prepare(
        "SELECT filename, mime_type FROM draft_assets WHERE slug = ? ORDER BY filename ASC"
      )
        .bind(slug)
        .all();
      return json(
        {
          post: {
            ...row,
            tags: (() => { try { return JSON.parse(row.tags || "[]"); } catch { return []; } })(),
            source: "draft",
            assets: (assets || []).map(a => a.filename),
          },
        },
        200,
        request
      );
    }

    const branch = env.GITHUB_BRANCH || "master";
    const ghFile = await ghFetch(env, `/contents/content/blog/${slug}/index.md?ref=${encodeURIComponent(branch)}`);
    const raw = base64ToUtf8(ghFile.content || "");
    const parsed = parseMarkdownPost(raw, slug);
    const { results: draftAssets } = await env.DB.prepare(
      "SELECT filename FROM draft_assets WHERE slug = ? ORDER BY filename ASC"
    )
      .bind(slug)
      .all();
    return json(
      {
        post: {
          ...parsed,
          source: "published",
          assets: (draftAssets || []).map(a => a.filename),
        },
      },
      200,
      request
    );
  }

  if (path === "/api/admin/draft" && request.method === "POST") {
    const payload = await request.json().catch(() => null);
    if (!payload) return json({ error: "Invalid JSON." }, 400, request);

    const slug = String(payload.slug || "").trim().replace(/^\/+|\/+$/g, "");
    if (!SLUG_RE.test(slug)) {
      return json({ error: "Slug must use lowercase letters, numbers, and hyphens." }, 400, request);
    }

    const title = String(payload.title || "").trim();
    const date = String(payload.date || new Date().toISOString().slice(0, 10)).trim();
    const tagsArr = Array.isArray(payload.tags)
      ? payload.tags.map(t => String(t).trim()).filter(Boolean)
      : String(payload.tags || "").split(",").map(t => t.trim()).filter(Boolean);
    const description = String(payload.description || "").trim();
    const body = String(payload.body || "");

    await env.DB.prepare(
      `INSERT INTO drafts (slug, title, date, tags, description, body, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
       ON CONFLICT(slug) DO UPDATE SET
         title = excluded.title,
         date = excluded.date,
         tags = excluded.tags,
         description = excluded.description,
         body = excluded.body,
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
    )
      .bind(slug, title, date, JSON.stringify(tagsArr), description, body)
      .run();

    return json({ ok: true, slug, message: "Draft saved." }, 200, request);
  }

  if (path === "/api/admin/draft" && request.method === "DELETE") {
    const slug = String(url.searchParams.get("slug") || "").trim().replace(/^\/+|\/+$/g, "");
    if (!SLUG_RE.test(slug)) return json({ error: "Invalid slug." }, 400, request);
    await env.DB.prepare("DELETE FROM draft_assets WHERE slug = ?").bind(slug).run();
    await env.DB.prepare("DELETE FROM drafts WHERE slug = ?").bind(slug).run();
    return json({ ok: true }, 200, request);
  }

  if (path === "/api/admin/asset" && request.method === "POST") {
    const payload = await request.json().catch(() => null);
    if (!payload) return json({ error: "Invalid JSON." }, 400, request);

    const slug = String(payload.slug || "").trim().replace(/^\/+|\/+$/g, "");
    const filename = String(payload.filename || "").trim();
    const mimeType = String(payload.mime_type || "image/webp").trim();
    const dataBase64 = String(payload.data_base64 || "").replace(/^data:[^;]+;base64,/, "").trim();

    if (!SLUG_RE.test(slug)) return json({ error: "Enter a valid slug before uploading images." }, 400, request);
    if (!FILENAME_RE.test(filename)) return json({ error: "Invalid filename." }, 400, request);
    if (!dataBase64 || dataBase64.length > 1_400_000) {
      return json({ error: "Image is too large after compression (limit ~1MB)." }, 413, request);
    }

    await env.DB.prepare(
      `INSERT INTO draft_assets (slug, filename, mime_type, data_base64)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(slug, filename) DO UPDATE SET
         mime_type = excluded.mime_type,
         data_base64 = excluded.data_base64`
    )
      .bind(slug, filename, mimeType, dataBase64)
      .run();

    return json(
      {
        ok: true,
        filename,
        previewUrl: `/api/admin/asset?slug=${encodeURIComponent(slug)}&name=${encodeURIComponent(filename)}`,
      },
      200,
      request
    );
  }

  if (path === "/api/admin/asset" && request.method === "GET") {
    const slug = String(url.searchParams.get("slug") || "").trim().replace(/^\/+|\/+$/g, "");
    const name = String(url.searchParams.get("name") || "").trim();
    if (!SLUG_RE.test(slug) || !FILENAME_RE.test(name)) {
      return new Response("Bad request", { status: 400 });
    }
    const row = await env.DB.prepare(
      "SELECT mime_type, data_base64 FROM draft_assets WHERE slug = ? AND filename = ?"
    )
      .bind(slug, name)
      .first();
    if (!row) return new Response("Not found", { status: 404 });

    const bin = atob(row.data_base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": row.mime_type || "application/octet-stream",
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  if (path === "/api/admin/publish" && request.method === "POST") {
    const payload = await request.json().catch(() => null);
    if (!payload) return json({ error: "Invalid JSON." }, 400, request);

    const slug = String(payload.slug || "").trim().replace(/^\/+|\/+$/g, "");
    const title = String(payload.title || "").trim();
    const date = String(payload.date || new Date().toISOString().slice(0, 10)).trim();
    const unpublish = Boolean(payload.unpublish);

    if (!SLUG_RE.test(slug)) {
      return json({ error: "Slug must use lowercase letters, numbers, and hyphens." }, 400, request);
    }
    if (!title) return json({ error: "Title is required." }, 400, request);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return json({ error: "Date must be YYYY-MM-DD." }, 400, request);
    }

    const mdContent = serializeMarkdownPost({
      title,
      slug,
      date,
      tags: payload.tags,
      description: payload.description,
      body: payload.body || "",
      draft: unpublish,
    });

    const filesToCommit = [
      {
        path: `content/blog/${slug}/index.md`,
        contentBase64: utf8ToBase64(mdContent),
      },
    ];

    const { results: assets } = await env.DB.prepare(
      "SELECT filename, data_base64 FROM draft_assets WHERE slug = ?"
    )
      .bind(slug)
      .all();

    for (const a of assets || []) {
      filesToCommit.push({
        path: `content/blog/${slug}/${a.filename}`,
        contentBase64: a.data_base64,
      });
    }

    const commitMsg = unpublish ? `Unpublish blog post: ${title}` : `Publish blog post: ${title}`;
    const commitSha = await atomicGitHubCommit(env, filesToCommit, commitMsg);

    if (unpublish) {
      // Also keep an editable copy in D1 drafts
      const tagsArr = Array.isArray(payload.tags)
        ? payload.tags.map(t => String(t).trim()).filter(Boolean)
        : String(payload.tags || "").split(",").map(t => t.trim()).filter(Boolean);
      await env.DB.prepare(
        `INSERT INTO drafts (slug, title, date, tags, description, body, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
         ON CONFLICT(slug) DO UPDATE SET
           title = excluded.title, date = excluded.date, tags = excluded.tags,
           description = excluded.description, body = excluded.body,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
      )
        .bind(slug, title, date, JSON.stringify(tagsArr), String(payload.description || "").trim(), String(payload.body || ""))
        .run();
    } else {
      await env.DB.prepare("DELETE FROM draft_assets WHERE slug = ?").bind(slug).run();
      await env.DB.prepare("DELETE FROM drafts WHERE slug = ?").bind(slug).run();
    }

    return json(
      {
        ok: true,
        slug,
        commitSha,
        url: `https://tameravci.com/blog/${slug}/`,
        message: unpublish
          ? "Unpublished (moved to drafts). Site will rebuild in ~20s."
          : "Published! GitHub Actions is deploying now (~20s).",
      },
      200,
      request
    );
  }

  if (path === "/api/admin/subscribers" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, email, created_at FROM subscribers ORDER BY created_at DESC LIMIT 1000"
    ).all();
    return json({ subscribers: results || [] }, 200, request);
  }

  if (path === "/api/admin/subscribers" && request.method === "DELETE") {
    const id = Number(url.searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) return json({ error: "Invalid subscriber ID." }, 400, request);
    await env.DB.prepare("DELETE FROM subscribers WHERE id = ?").bind(id).run();
    return json({ ok: true }, 200, request);
  }

  if (path === "/api/admin/comments" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, slug, author, body, created_at FROM comments ORDER BY id DESC LIMIT 200"
    ).all();
    return json({ comments: results || [] }, 200, request);
  }

  if (path === "/api/admin/comments" && request.method === "DELETE") {
    const id = Number(url.searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) return json({ error: "Invalid comment ID." }, 400, request);
    await env.DB.prepare("DELETE FROM comments WHERE id = ?").bind(id).run();
    return json({ ok: true }, 200, request);
  }

  return json({ error: "Not found." }, 404, request);
}

/* ---------- Main Router ---------- */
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
      if (url.pathname.startsWith("/api/admin/")) {
        return await handleAdmin(request, env, url);
      }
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
      return json({ error: err.message || "Internal server error." }, err.status || 500, request);
    }
  },
};
