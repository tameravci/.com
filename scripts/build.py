#!/usr/bin/env python3
"""
Static site builder for tameravci.com + /blog.

Reads Markdown posts from content/blog/**/index.md and builds the complete
deployable static site into dist/:
- Copies root static assets (index.html, classic/, retro.*, style.css, blog.*, etc.)
- Renders dist/blog/index.html and dist/blog/<slug>/index.html in /classic style
- Generates dist/blog/rss.xml, dist/sitemap.xml, and enriches dist/llms.txt
"""

from __future__ import annotations

import datetime
import email.utils
import html
import json
import math
import re
import shutil
import urllib.parse
from collections import Counter, defaultdict
from pathlib import Path

import yaml
from markdown_it import MarkdownIt

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTENT_DIR = REPO_ROOT / "content" / "blog"
DIST_DIR = REPO_ROOT / "dist"
SITE_URL = "https://tameravci.com"

# Root files/folders to copy verbatim into dist/
STATIC_ROOT_ITEMS = [
    "index.html",
    "classic",
    "retro.css",
    "retro.js",
    "style.css",
    "blog.css",
    "blog.js",
    "forty-column.woff2",
    "favicon.png",
    "favicon.svg",
    "apple-touch-icon.png",
    "og-image.jpg",
    "one.jpeg",
    "portfolio-breakdown.png",
    "profile.jpg",
    "tamer-hgr.png",
    "tamer.jpg",
    "Tamer_Avci_CV.yaml",
    "Tamer_Avci_resume.pdf",
    "robots.txt",
]

MD = MarkdownIt("commonmark", {"html": True, "linkify": False, "typographer": False}).enable(
    ["table", "strikethrough"]
)


def parse_post(md_path: Path) -> dict:
    raw = md_path.read_text(encoding="utf-8")
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)$", raw, re.S)
    if not m:
        raise ValueError(f"Missing YAML frontmatter in {md_path}")
    meta = yaml.safe_load(m.group(1)) or {}
    body_md = m.group(2).strip()

    slug = str(meta.get("slug") or md_path.parent.relative_to(CONTENT_DIR).as_posix()).strip("/")
    raw_date = meta.get("date")
    if isinstance(raw_date, datetime.datetime):
        date_obj = raw_date.date()
    elif isinstance(raw_date, datetime.date):
        date_obj = raw_date
    elif isinstance(raw_date, str) and raw_date.strip():
        date_obj = datetime.date.fromisoformat(raw_date.strip())
    else:
        date_obj = datetime.date(2020, 1, 1)

    tags = [str(t).strip() for t in (meta.get("tags") or []) if str(t).strip()]
    words = len(re.findall(r"\b\w+\b", body_md))
    read_mins = max(1, math.ceil(words / 220))

    # Find first local image for og:image
    first_img = None
    for im in re.finditer(r"!\[[^\]]*\]\(([^)]+)\)", body_md):
        cand = im.group(1).strip()
        if not cand.startswith(("http://", "https://")) and not cand.lower().endswith(".pdf"):
            first_img = f"{SITE_URL}/blog/{slug}/{cand}"
            break

    return {
        "title": str(meta["title"]).strip(),
        "slug": slug,
        "date": date_obj,
        "date_iso": date_obj.isoformat(),
        "date_pretty": date_obj.strftime("%B %-d, %Y"),
        "date_short": date_obj.strftime("%b %d"),
        "year": date_obj.year,
        "description": str(meta.get("description") or meta["title"]).strip(),
        "tags": tags,
        "draft": bool(meta.get("draft", False)),
        "unlisted": bool(meta.get("unlisted", False)),
        "read_mins": read_mins,
        "body_md": body_md,
        "src_dir": md_path.parent,
        "url_path": f"/blog/{slug}/",
        "full_url": f"{SITE_URL}/blog/{slug}/",
        "og_image": first_img or f"{SITE_URL}/og-image.jpg",
    }


FILENAME_ALT_RE = re.compile(
    r"^(?:image|untitled|screenshot[\w.-]*|pxl_[\w.-]*|img_[\w.-]*|[\w.-]+\.(?:png|jpe?g|webp|gif|heic))$",
    re.I,
)


def parse_youtube_url(url: str) -> tuple[str, int] | None:
    """Return (video_id, start_seconds) if url is a YouTube watch/short/youtu.be URL."""
    parsed = urllib.parse.urlparse(url)
    host = parsed.netloc.lower().removeprefix("www.").removeprefix("m.")
    qs = urllib.parse.parse_qs(parsed.query)
    vid = None
    if host == "youtu.be":
        vid = parsed.path.strip("/").split("/")[0]
    elif host == "youtube.com":
        if parsed.path == "/watch":
            vid = (qs.get("v") or [None])[0]
        elif parsed.path.startswith("/shorts/"):
            vid = parsed.path.split("/shorts/", 1)[1].split("/")[0]
        elif parsed.path.startswith("/embed/"):
            vid = parsed.path.split("/embed/", 1)[1].split("/")[0]
    if not vid or not re.match(r"^[A-Za-z0-9_-]{11}$", vid):
        return None
    start = 0
    t_raw = (qs.get("t") or qs.get("start") or [""])[0]
    if t_raw:
        m = re.match(r"^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$", t_raw)
        if m and any(m.groups()):
            start = int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + int(m.group(3) or 0)
    return vid, start


def parse_tweet_url(url: str) -> tuple[str, str] | None:
    """Return (user, status_id) if url is a Twitter/X status URL."""
    m = re.match(
        r"^https?://(?:www\.|mobile\.)?(?:twitter\.com|x\.com)/([A-Za-z0-9_]+)/status/(\d+)",
        url,
    )
    return (m.group(1), m.group(2)) if m else None


def parse_spotify_url(url: str) -> tuple[str, str] | None:
    """Return (kind, spotify_id) if url is a Spotify track/episode/album/playlist/show URL."""
    m = re.match(
        r"^https?://open\.spotify\.com/(?:embed-podcast/|embed/)?(episode|track|album|playlist|show)/([A-Za-z0-9]+)",
        url,
    )
    return (m.group(1), m.group(2)) if m else None


def make_embed_html(url: str) -> tuple[str, bool] | None:
    """Return (embed_html, needs_twitter_widgets) if url is an embeddable YouTube/Tweet/Spotify URL."""
    yt = parse_youtube_url(url)
    if yt:
        vid, start = yt
        q = f"?start={start}" if start > 0 else ""
        return (
            f'<div class="embed-video">'
            f'<iframe src="https://www.youtube-nocookie.com/embed/{vid}{q}" '
            f'title="YouTube video" loading="lazy" '
            f'allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" '
            f'referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>'
            f"</div>",
            False,
        )

    tw = parse_tweet_url(url)
    if tw:
        user, status_id = tw
        canonical = f"https://twitter.com/{user}/status/{status_id}"
        display = f"https://x.com/{user}/status/{status_id}"
        return (
            f'<div class="embed-tweet">'
            f'<blockquote class="twitter-tweet" data-dnt="true">'
            f'<a href="{canonical}">{display}</a>'
            f"</blockquote>"
            f"</div>",
            True,
        )

    sp = parse_spotify_url(url)
    if sp:
        kind, sp_id = sp
        height = 152 if kind in ("episode", "track") else 352
        return (
            f'<div class="embed-spotify">'
            f'<iframe src="https://open.spotify.com/embed/{kind}/{sp_id}?utm_source=generator&amp;theme=0" '
            f'width="100%" height="{height}" '
            f'allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" '
            f'loading="lazy"></iframe>'
            f"</div>",
            False,
        )

    return None


def linkify_bare_urls(html_str: str) -> str:
    """Turn bare https?:// URLs in text nodes into clickable links without touching attributes or code."""
    parts = re.split(r"(<pre\b.*?</pre>|<code\b.*?</code>|<a\b.*?</a>|<[^>]+>)", html_str, flags=re.S | re.I)
    out = []
    for part in parts:
        if not part or part.startswith("<"):
            out.append(part)
            continue

        def repl(m: re.Match) -> str:
            url = m.group(0)
            trail = ""
            while url and url[-1] in ".,;:!?)":
                if url[-1] == ")" and url.count("(") >= url.count(")"):
                    break
                trail = url[-1] + trail
                url = url[:-1]
            return f'<a href="{url}" target="_blank" rel="noopener">{url}</a>{trail}'

        out.append(re.sub(r"https?://[^\s<\"']+", repl, part))
    return "".join(out)


def render_markdown(md_text: str) -> tuple[str, bool]:
    rendered = MD.render(md_text)
    has_tweet = False

    # Replace standalone paragraphs containing only a YouTube, Tweet, or Spotify link/URL with rich embeds
    def replace_standalone_embed(match: re.Match) -> str:
        nonlocal has_tweet
        inner = match.group(1).strip()
        url = None
        m_a = re.match(r'^<a\s+href="(https?://[^"]+)"[^>]*>.*?</a>$', inner, re.S)
        if m_a:
            url = html.unescape(m_a.group(1))
        elif re.match(r"^https?://\S+$", inner):
            url = html.unescape(inner.rstrip("."))
        if url:
            emb = make_embed_html(url)
            if emb:
                embed_html, is_tw = emb
                if is_tw:
                    has_tweet = True
                return embed_html
        return match.group(0)

    rendered = re.sub(r"<p>(.*?)</p>", replace_standalone_embed, rendered, flags=re.S)

    # Upgrade standalone <p><img ...></p> into <figure><img loading="lazy" decoding="async"> + real caption only
    def wrap_figure(match: re.Match) -> str:
        img_tag = match.group(1)
        if "loading=" not in img_tag:
            img_tag = img_tag.replace("<img ", '<img loading="lazy" decoding="async" ', 1)
        alt_m = re.search(r'alt="([^"]*)"', img_tag)
        alt_text = alt_m.group(1).strip() if alt_m else ""
        if alt_text and FILENAME_ALT_RE.match(alt_text):
            img_tag = re.sub(r'alt="[^"]*"', 'alt=""', img_tag, count=1)
            alt_text = ""
        if alt_text:
            return f"<figure>{img_tag}<figcaption>{alt_text}</figcaption></figure>"
        return f"<figure>{img_tag}</figure>"

    rendered = re.sub(r"<p>\s*(<img\b[^>]*>)\s*</p>", wrap_figure, rendered)

    # Add lazy loading to any remaining inline images
    def add_lazy(match: re.Match) -> str:
        tag = match.group(0)
        if "loading=" in tag:
            return tag
        return tag.replace("<img ", '<img loading="lazy" decoding="async" ', 1)

    rendered = re.sub(r"<img\b[^>]*>", add_lazy, rendered)

    # Convert GFM task list items (- [ ] / - [x]) into disabled checkboxes
    rendered = re.sub(
        r"<li>\s*\[ \]\s*",
        '<li class="task-item"><input type="checkbox" disabled aria-label="Unchecked item">',
        rendered,
    )
    rendered = re.sub(
        r"<li>\s*\[[xX]\]\s*",
        '<li class="task-item"><input type="checkbox" disabled checked aria-label="Checked item">',
        rendered,
    )

    # Open external links in a new tab safely
    def external_links(match: re.Match) -> str:
        tag = match.group(0)
        if "target=" in tag:
            return tag
        return tag[:-1] + ' target="_blank" rel="noopener">'

    rendered = re.sub(r'<a\s+href="https?://[^"]*"[^>]*>', external_links, rendered)
    rendered = linkify_bare_urls(rendered)
    return rendered, has_tweet


def render_nav(current: str) -> str:
    blog_attr = ' aria-current="page"' if current == "blog" else ""
    return f"""<nav class="blog-nav" aria-label="Site navigation">
  <a class="nav-home" href="/blog/"{blog_attr}>/blog</a>
  <a href="/">Home</a>
  <a href="/classic/">Classic</a>
  <a href="/blog/rss.xml">RSS</a>
</nav>"""


def render_subscribe_box(heading: str = "Subscribe") -> str:
    return f"""<section class="blog-box" aria-label="Email subscription">
  <h3>{html.escape(heading)}</h3>
  <p>Occasional posts on software, tech, investing, and life. No spam, ever.</p>
  <form class="subscribe-form" novalidate>
    <input type="email" name="email" placeholder="you@example.com" aria-label="Email address" autocomplete="email" required>
    <input class="hp-field" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
    <button class="btn-primary" type="submit">Subscribe</button>
  </form>
  <div class="form-status" role="status" aria-live="polite"></div>
</section>"""


def render_post_html(post: dict, prev_post: dict | None, next_post: dict | None) -> str:
    body_html, has_tweet = render_markdown(post["body_md"])
    title_esc = html.escape(post["title"])
    desc_esc = html.escape(post["description"])
    twitter_script = (
        '\n  <script async src="https://platform.twitter.com/widgets.js" charset="utf-8"></script>'
        if has_tweet
        else ""
    )

    tags_html = ""
    if post["tags"]:
        chips = "".join(
            f'<a class="tag-chip" href="/blog/?tag={urllib.parse.quote(t)}">{html.escape(t)}</a>'
            for t in post["tags"]
        )
        tags_html = f'<div class="article-tags">{chips}</div>'

    pager_html = ""
    if prev_post or next_post:
        left = (
            f'<div><span class="pager-label">&larr; Older</span>'
            f'<a href="{prev_post["url_path"]}">{html.escape(prev_post["title"])}</a></div>'
            if prev_post
            else "<div></div>"
        )
        right = (
            f'<div class="pager-next"><span class="pager-label">Newer &rarr;</span>'
            f'<a href="{next_post["url_path"]}">{html.escape(next_post["title"])}</a></div>'
            if next_post
            else "<div></div>"
        )
        pager_html = f'<nav class="post-pager" aria-label="Post navigation">{left}{right}</nav>'

    ld_json = json.dumps(
        {
            "@context": "https://schema.org",
            "@type": "BlogPosting",
            "headline": post["title"],
            "description": post["description"],
            "datePublished": post["date_iso"],
            "url": post["full_url"],
            "image": post["og_image"],
            "author": {
                "@type": "Person",
                "@id": f"{SITE_URL}/#tamer",
                "name": "Tamer Avcı",
                "url": f"{SITE_URL}/",
            },
            "keywords": post["tags"],
        },
        ensure_ascii=False,
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{title_esc} — Tamer Avcı</title>
  <link rel="canonical" href="{post["full_url"]}">
  <meta name="description" content="{desc_esc}">
  <meta name="author" content="Tamer Avcı">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">

  <meta property="og:type" content="article">
  <meta property="og:title" content="{title_esc}">
  <meta property="og:description" content="{desc_esc}">
  <meta property="og:url" content="{post["full_url"]}">
  <meta property="og:image" content="{post["og_image"]}">
  <meta property="og:site_name" content="Tamer Avcı">
  <meta property="article:published_time" content="{post["date_iso"]}">

  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@tamerica_94">
  <meta name="twitter:creator" content="@tamerica_94">
  <meta name="twitter:title" content="{title_esc}">
  <meta name="twitter:description" content="{desc_esc}">
  <meta name="twitter:image" content="{post["og_image"]}">

  <link rel="alternate" type="application/rss+xml" title="Tamer Avcı's Blog" href="/blog/rss.xml">
  <link rel="icon" type="image/png" sizes="48x48" href="/favicon.png">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/style.css?v=4">
  <link rel="stylesheet" href="/blog.css?v=2">

  <script type="application/ld+json">{ld_json}</script>
</head>
<body>
  <div class="theme-switcher" onclick="toggleTheme()" role="button" tabindex="0" aria-label="Toggle light and dark theme">🌙</div>
  <div class="blog-content">
    {render_nav("post")}

    <article>
      <header class="article-header">
        <h1>{title_esc}</h1>
        <div class="article-meta">
          <time datetime="{post["date_iso"]}">{post["date_pretty"]}</time>
          <span>&middot;</span>
          <span>{post["read_mins"]} min read</span>
        </div>
        {tags_html}
      </header>

      <div class="prose">
        {body_html}
      </div>
    </article>

    {pager_html}
    {render_subscribe_box("Enjoyed this post?")}

    <section class="comments-section" data-slug="{html.escape(post["slug"])}" aria-label="Comments">
      <h2>Comments</h2>
      <p class="comments-empty">Loading comments...</p>
      <ul class="comment-list"></ul>
      <form class="comment-form">
        <input type="text" name="author" placeholder="Your name" maxlength="60" aria-label="Your name" required>
        <textarea name="body" placeholder="Leave a comment..." maxlength="2000" aria-label="Your comment" required></textarea>
        <input class="hp-field" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
        <button class="btn-primary" type="submit">Post comment</button>
        <div class="form-status" role="status" aria-live="polite"></div>
      </form>
    </section>
  </div>
  <script src="/blog.js?v=2"></script>{twitter_script}
</body>
</html>
"""


def render_index_html(posts: list[dict]) -> str:
    tag_counts = Counter(t for p in posts for t in p["tags"])
    # Show tags that appear at least twice so the bar stays clean
    top_tags = [t for t, c in tag_counts.most_common() if c >= 2]

    tag_buttons = ['<button type="button" class="tag-btn active" data-tag="">All</button>']
    for t in top_tags:
        tag_buttons.append(
            f'<button type="button" class="tag-btn" data-tag="{html.escape(t)}">'
            f'{html.escape(t)} ({tag_counts[t]})</button>'
        )

    by_year: dict[int, list[dict]] = defaultdict(list)
    for p in posts:
        by_year[p["year"]].append(p)

    sections = []
    for year in sorted(by_year.keys(), reverse=True):
        rows = []
        for p in by_year[year]:
            tags_attr = html.escape("|".join(p["tags"]))
            rows.append(
                f'<li class="post-item" data-tags="{tags_attr}">'
                f'<time class="post-date" datetime="{p["date_iso"]}">{p["date_short"]}</time>'
                f'<a href="{p["url_path"]}">{html.escape(p["title"])}</a>'
                f"</li>"
            )
        sections.append(
            f'<section class="year-group">'
            f'<h2 class="year-heading">{year}</h2>'
            f'<ul class="post-list">{"".join(rows)}</ul>'
            f"</section>"
        )

    ld_json = json.dumps(
        {
            "@context": "https://schema.org",
            "@type": "Blog",
            "name": "Tamer Avcı's Blog",
            "url": f"{SITE_URL}/blog/",
            "description": "Writing by Tamer Avcı on software engineering, tech, investing, and life.",
            "author": {"@id": f"{SITE_URL}/#tamer"},
        },
        ensure_ascii=False,
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Blog — Tamer Avcı</title>
  <link rel="canonical" href="{SITE_URL}/blog/">
  <meta name="description" content="Writing by Tamer Avcı on software engineering, tech, investing, and life.">
  <meta name="author" content="Tamer Avcı">
  <meta name="robots" content="index, follow">

  <meta property="og:type" content="website">
  <meta property="og:title" content="Blog — Tamer Avcı">
  <meta property="og:description" content="Writing by Tamer Avcı on software engineering, tech, investing, and life.">
  <meta property="og:url" content="{SITE_URL}/blog/">
  <meta property="og:image" content="{SITE_URL}/og-image.jpg">
  <meta property="og:site_name" content="Tamer Avcı">

  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@tamerica_94">
  <meta name="twitter:title" content="Blog — Tamer Avcı">
  <meta name="twitter:description" content="Writing by Tamer Avcı on software engineering, tech, investing, and life.">
  <meta name="twitter:image" content="{SITE_URL}/og-image.jpg">

  <link rel="alternate" type="application/rss+xml" title="Tamer Avcı's Blog" href="/blog/rss.xml">
  <link rel="icon" type="image/png" sizes="48x48" href="/favicon.png">
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/style.css?v=4">
  <link rel="stylesheet" href="/blog.css?v=2">

  <script type="application/ld+json">{ld_json}</script>
</head>
<body>
  <div class="theme-switcher" onclick="toggleTheme()" role="button" tabindex="0" aria-label="Toggle light and dark theme">🌙</div>
  <div class="blog-content">
    {render_nav("blog")}

    <header class="blog-header">
      <h1 class="sr-only">Blog — Tamer Avcı</h1>
      <p class="blog-tagline">I write, therefore I am (not an NPC).</p>
    </header>

    {render_subscribe_box("Subscribe by email")}

    <div class="tag-filter" aria-label="Filter posts by tag">
      {"".join(tag_buttons)}
    </div>

    <main>
      {"".join(sections)}
    </main>
  </div>
  <script src="/blog.js?v=2"></script>
</body>
</html>
"""


def render_rss(posts: list[dict]) -> str:
    now_rfc = email.utils.format_datetime(datetime.datetime.now(datetime.timezone.utc))
    items = []
    for p in posts:
        dt = datetime.datetime(p["date"].year, p["date"].month, p["date"].day, tzinfo=datetime.timezone.utc)
        pub = email.utils.format_datetime(dt)
        cats = "".join(f"<category>{html.escape(t)}</category>" for t in p["tags"])
        items.append(
            f"""    <item>
      <title>{html.escape(p["title"])}</title>
      <link>{p["full_url"]}</link>
      <guid isPermaLink="true">{p["full_url"]}</guid>
      <pubDate>{pub}</pubDate>
      <description>{html.escape(p["description"])}</description>
      {cats}
    </item>"""
        )

    return f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Tamer Avcı's Blog</title>
    <link>{SITE_URL}/blog/</link>
    <atom:link href="{SITE_URL}/blog/rss.xml" rel="self" type="application/rss+xml"/>
    <description>Writing by Tamer Avcı on software engineering, tech, investing, and life.</description>
    <language>en-us</language>
    <lastBuildDate>{now_rfc}</lastBuildDate>
{chr(10).join(items)}
  </channel>
</rss>
"""


def render_sitemap(all_posts: list[dict]) -> str:
    latest_date = max((p["date_iso"] for p in all_posts), default="2026-12-19")
    urls = [
        f"""  <url>
    <loc>{SITE_URL}/</loc>
    <lastmod>{latest_date}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>1.0</priority>
  </url>""",
        f"""  <url>
    <loc>{SITE_URL}/blog/</loc>
    <lastmod>{latest_date}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>""",
    ]
    for p in all_posts:
        urls.append(
            f"""  <url>
    <loc>{p["full_url"]}</loc>
    <lastmod>{p["date_iso"]}</lastmod>
    <changefreq>yearly</changefreq>
    <priority>0.7</priority>
  </url>"""
        )

    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(urls)
        + "\n</urlset>\n"
    )


def render_llms_txt(listed_posts: list[dict]) -> str:
    base = (REPO_ROOT / "llms.txt").read_text(encoding="utf-8").rstrip()
    lines = [base, "", "## Blog Posts", f"- [All Posts]({SITE_URL}/blog/) | [RSS Feed]({SITE_URL}/blog/rss.xml)"]
    for p in listed_posts:
        lines.append(f"- [{p['title']}]({p['full_url']}) ({p['date_iso']})")
    return "\n".join(lines) + "\n"


def main() -> None:
    if DIST_DIR.exists():
        shutil.rmtree(DIST_DIR)
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Copy root static files
    for item in STATIC_ROOT_ITEMS:
        src = REPO_ROOT / item
        dst = DIST_DIR / item
        if src.is_dir():
            shutil.copytree(src, dst)
        elif src.is_file():
            shutil.copy2(src, dst)

    # 2. Load & sort posts
    all_posts = []
    for md_path in sorted(CONTENT_DIR.rglob("index.md")):
        post = parse_post(md_path)
        if not post["draft"]:
            all_posts.append(post)

    # Newest first
    all_posts.sort(key=lambda p: (p["date"], p["slug"]), reverse=True)
    listed_posts = [p for p in all_posts if not p["unlisted"]]

    # 3. Render each post & copy its co-located assets
    listed_idx = {p["slug"]: i for i, p in enumerate(listed_posts)}
    for post in all_posts:
        out_dir = DIST_DIR / "blog" / post["slug"]
        out_dir.mkdir(parents=True, exist_ok=True)

        prev_post = next_post = None
        if post["slug"] in listed_idx:
            i = listed_idx[post["slug"]]
            next_post = listed_posts[i - 1] if i > 0 else None
            prev_post = listed_posts[i + 1] if i + 1 < len(listed_posts) else None

        (out_dir / "index.html").write_text(
            render_post_html(post, prev_post, next_post), encoding="utf-8"
        )

        # Copy post-local assets (images, PDFs, etc.), excluding index.md and child post dirs
        for child in post["src_dir"].iterdir():
            if child.is_file() and child.name != "index.md":
                shutil.copy2(child, out_dir / child.name)

    # 4. Render /blog/ index, RSS, sitemap, and enriched llms.txt
    blog_dir = DIST_DIR / "blog"
    blog_dir.mkdir(parents=True, exist_ok=True)
    (blog_dir / "index.html").write_text(render_index_html(listed_posts), encoding="utf-8")
    (blog_dir / "rss.xml").write_text(render_rss(listed_posts), encoding="utf-8")
    admin_src = REPO_ROOT / "admin"
    if admin_src.is_dir():
        shutil.copytree(admin_src, blog_dir / "admin")
    (DIST_DIR / "sitemap.xml").write_text(render_sitemap(all_posts), encoding="utf-8")
    (DIST_DIR / "llms.txt").write_text(render_llms_txt(listed_posts), encoding="utf-8")

    print(
        f"Built {len(listed_posts)} blog posts (+{len(all_posts) - len(listed_posts)} unlisted) "
        f"into {DIST_DIR}"
    )


if __name__ == "__main__":
    main()
