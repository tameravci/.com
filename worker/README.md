# Blog API + Admin Worker

A tiny zero-dependency Cloudflare Worker + D1 SQLite database serving:
- `POST https://tameravci.com/api/subscribe`
- `GET  https://tameravci.com/api/comments?slug=<slug>`
- `POST https://tameravci.com/api/comments`
- `https://tameravci.com/api/admin/*` (protected by Cloudflare Access JWT verification — powers `/blog/admin/` drafts, atomic GitHub publishing, image uploads, subscriber export, and comment moderation)
- `301` redirects from `https://blog.tameravci.com/*` to `https://tameravci.com/blog/...`

## Cloudflare Access Email OTP Setup (1-month session)

1. In **Cloudflare Zero Trust** (`one.dash.cloudflare.com`) → **Access** → **Applications** → **Add an application** → **Self-hosted**:
   - **Application name**: `tameravci.com blog admin`
   - **Session Duration**: `1 month` *(maximum allowed by Cloudflare Access)*
   - **Application domains** (add two paths under the same app so one OTP session covers both):
     1. Domain: `tameravci.com`, Path: `blog/admin`
     2. Domain: `tameravci.com`, Path: `api/admin`
   - **Policy**: Action `Allow`, Include → **Emails**: your email(s)
   - **Authentication**: Enable **One-time PIN** (Email OTP)
2. After saving, copy:
   - Your **Team Domain** (e.g. `yourteam.cloudflareaccess.com`)
   - The application's **Application Audience (AUD) Tag**
3. Create a GitHub fine-grained Personal Access Token (`github.com/settings/personal-access-tokens/new`):
   - Repository access: **Only select repositories** → `tameravci/.com`
   - Repository permissions → **Contents**: `Read and write`
4. Set the 3 Worker secrets:
   ```bash
   cd worker
   npx wrangler secret put CF_ACCESS_TEAM_DOMAIN
   npx wrangler secret put CF_ACCESS_AUD
   npx wrangler secret put GITHUB_TOKEN
   ```

## Deploy / Schema updates

```bash
cd worker
npx wrangler d1 execute tameravci-blog --remote --file=./schema.sql
npx wrangler deploy
```

## Handy admin CLI commands

```bash
# Export all subscribers
npx wrangler d1 execute tameravci-blog --remote \
  --command "SELECT email, created_at FROM subscribers ORDER BY created_at DESC;"

# View recent comments
npx wrangler d1 execute tameravci-blog --remote \
  --command "SELECT id, slug, author, body, created_at FROM comments ORDER BY id DESC LIMIT 20;"
```
