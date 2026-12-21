# Blog API Worker (Subscribe + Comments)

A tiny zero-dependency Cloudflare Worker + D1 SQLite database serving:
- `POST https://tameravci.com/api/subscribe`
- `GET  https://tameravci.com/api/comments?slug=<slug>`
- `POST https://tameravci.com/api/comments`
- `301` redirects from `https://blog.tameravci.com/*` to `https://tameravci.com/blog/...`

## One-time setup (~2 minutes)

```bash
cd worker

# 1. Authenticate with Cloudflare (if not already logged in)
npx wrangler login

# 2. Create the D1 database and paste the printed database_id into wrangler.toml
npx wrangler d1 create tameravci-blog

# 3. Apply the schema
npx wrangler d1 execute tameravci-blog --remote --file=./schema.sql

# 4. Deploy the Worker on tameravci.com/api/*
npx wrangler deploy
```

## Handy admin commands

```bash
# Export all subscribers
npx wrangler d1 execute tameravci-blog --remote \
  --command "SELECT email, created_at FROM subscribers ORDER BY created_at DESC;"

# View recent comments
npx wrangler d1 execute tameravci-blog --remote \
  --command "SELECT id, slug, author, body, created_at FROM comments ORDER BY id DESC LIMIT 20;"

# Delete a spam comment by ID
npx wrangler d1 execute tameravci-blog --remote \
  --command "DELETE FROM comments WHERE id = 123;"
```
