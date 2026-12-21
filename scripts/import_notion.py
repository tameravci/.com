#!/usr/bin/env python3
"""
One-time importer: converts a Notion Markdown & CSV export folder into
clean, self-contained Markdown posts under content/blog/<slug>/.

Features:
- Maps all 52 blog entries + 1 nested subpage to their exact Super.site slugs
- Extracts exact dates and tags from Notion's Entries CSV into YAML frontmatter
- Optimizes local images (EXIF transpose, strips EXIF/GPS & Pixel Motion Photo
  trailers, caps width at 1600px, converts to WebP) and localizes external images
- Rewrites internal Notion .md links and old super.site / blog.tameravci.com links
- Cleans Notion export quirks (Untitled alt text, duplicated caption paragraphs)
"""

import csv
import datetime
import io
import os
import re
import shutil
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from PIL import Image, ImageOps

REPO_ROOT = Path(__file__).resolve().parent.parent
CONTENT_DIR = REPO_ROOT / "content" / "blog"

# Exact Super.site slug overrides where the Notion title changed after publishing
SLUG_OVERRIDES = {
    "How to reheat your Popeyes/Chick-Fil-A chicken sandwiches the RIGHT way":
        "how-to-reheat-your-popeyeschick-fil-a-chicken-sandwiches-the-right-way",
    "2025 investment playbook": "investing-in-2025",
    "New phone/laptop transfer checklist": "new-phone-transfer-checklist",
    "Principles that I live by": "objectively-true-quotes-that-i-live-by",
    "Where can we live beyond 2050?": "uninhabitable-places-in-the-united-states-by-2050",
    "Upgrades to my road bike": "updates-to-my-road-bike",
    "A Tale of Automation in the Green Card Journey":
        "uscis-green-card-case-tracker-bot-a-tale-of-automation-in-the-immigration-journey",
    "2017 Diamondback Century 1": "updates-to-my-road-bike/2017-diamondback-century-1",
}


def norm_title(s: str) -> str:
    return re.sub(r"\s+", " ", s.strip()).lower()


def slugify(title: str) -> str:
    if title in SLUG_OVERRIDES:
        return SLUG_OVERRIDES[title]
    s = title.lower()
    s = s.replace("\u2019", "").replace("'", "").replace('"', "")
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s


def parse_notion_date(date_str: str) -> str:
    date_str = date_str.strip()
    if not date_str:
        return ""
    for fmt in ("%B %d, %Y", "%b %d, %Y", "%Y-%m-%d"):
        try:
            return datetime.datetime.strptime(date_str, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    raise ValueError(f"Unrecognized date format: {date_str!r}")


def yaml_escape(val: str) -> str:
    escaped = val.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def make_description(body: str, fallback: str) -> str:
    """Extract a clean ~160-char plain-text summary from the first prose paragraph."""
    for para in re.split(r"\n\s*\n", body):
        p = para.strip()
        if not p:
            continue
        if p.startswith(("#", "![", "```", "|", "---", "<")):
            continue
        # Strip markdown formatting
        p = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", p)
        p = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", p)
        p = re.sub(r"[*_`~]+", "", p)
        p = re.sub(r"<[^>]+>", "", p)
        p = re.sub(r"\s+", " ", p).strip()
        if len(p) < 20:
            continue
        if len(p) > 165:
            p = p[:162].rsplit(" ", 1)[0].rstrip(".,;:-") + "..."
        return p
    return fallback


def optimize_image_bytes(raw_bytes: bytes, dest_stem: Path, orig_ext: str) -> Path:
    """Optimize an image into WebP (or keep GIF animated) and strip EXIF/GPS."""
    ext = orig_ext.lower()
    if ext == ".gif":
        dest = dest_stem.with_suffix(".gif")
        dest.write_bytes(raw_bytes)
        return dest

    with Image.open(io.BytesIO(raw_bytes)) as img:
        img = ImageOps.exif_transpose(img)
        max_w = 1600
        if img.width > max_w:
            new_h = round(img.height * (max_w / img.width))
            img = img.resize((max_w, new_h), Image.Resampling.LANCZOS)

        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGBA" if "A" in img.getbands() else "RGB")

        dest = dest_stem.with_suffix(".webp")
        img.save(dest, format="WEBP", quality=82, method=6)
        return dest


def download_url(url: str) -> tuple[bytes, str]:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0 (compatible; tameravci-blog-migrator/1.0)"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = resp.read()
        ct = resp.headers.get("Content-Type", "")
    ext = Path(urllib.parse.urlparse(url).path).suffix.lower()
    if not ext or len(ext) > 5:
        if "png" in ct:
            ext = ".png"
        elif "gif" in ct:
            ext = ".gif"
        elif "webp" in ct:
            ext = ".webp"
        else:
            ext = ".jpg"
    return data, ext


def strip_notion_header(text: str) -> str:
    """Remove Notion's leading '# Title', 'Tags: ...', 'Date: ...' lines."""
    lines = text.splitlines()
    idx = 0
    if idx < len(lines) and lines[idx].startswith("# "):
        idx += 1
    while idx < len(lines) and not lines[idx].strip():
        idx += 1
    while idx < len(lines) and re.match(r"^(Tags|Date)\s*:", lines[idx]):
        idx += 1
    while idx < len(lines) and not lines[idx].strip():
        idx += 1
    return "\n".join(lines[idx:]).rstrip() + "\n"


def dedupe_image_captions(body: str) -> str:
    """When Notion exports ![caption](img) followed by the exact same caption line, drop the duplicate line."""
    lines = body.splitlines()
    out = []
    i = 0
    while i < len(lines):
        line = lines[i]
        m = re.match(r"^!\[([^\]]+)\]\(([^)]+)\)\s*$", line.strip())
        if m:
            alt = m.group(1).strip()
            target = m.group(2).strip()
            if alt.lower() == "untitled":
                out.append(f"![]({target})")
                i += 1
                continue
            out.append(line)
            # Check if next non-empty line is an identical duplicate caption
            j = i + 1
            while j < len(lines) and not lines[j].strip():
                j += 1
            if j < len(lines) and lines[j].strip() == alt:
                i = j + 1
                continue
            i += 1
        else:
            out.append(line)
            i += 1
    return "\n".join(out).rstrip() + "\n"


def main():
    if len(sys.argv) < 2:
        print("Usage: import_notion.py <path-to-extracted-notion-dir>")
        sys.exit(1)

    src_dir = Path(sys.argv[1]).resolve()
    csv_files = list(src_dir.glob("Entries *_all.csv"))
    if not csv_files:
        raise FileNotFoundError(f"No 'Entries *_all.csv' found in {src_dir}")

    with csv_files[0].open(encoding="utf-8-sig") as f:
        entries = list(csv.DictReader(f))

    # Map normalized H1 title -> source .md filename, and filename -> slug
    md_by_h1 = {}
    for p in src_dir.glob("*.md"):
        txt = p.read_text(encoding="utf-8", errors="replace")
        m = re.match(r"^#\s+(.*)", txt)
        if m:
            md_by_h1[norm_title(m.group(1))] = p

    posts = []
    md_file_to_slug = {}

    for row in entries:
        title = row["Name"].strip()
        src_md = md_by_h1[norm_title(title)]
        slug = slugify(title)
        date_iso = parse_notion_date(row["Date"])
        tags = [t.strip() for t in row["Tags"].split(",") if t.strip()]
        posts.append({
            "title": title,
            "slug": slug,
            "date": date_iso,
            "tags": tags,
            "src_md": src_md,
            "unlisted": False,
        })
        md_file_to_slug[src_md.name] = slug

    # Add nested subpage linked from Upgrades to my road bike
    bike_sub = md_by_h1.get(norm_title("2017 Diamondback Century 1"))
    if bike_sub:
        slug = slugify("2017 Diamondback Century 1")
        posts.append({
            "title": "2017 Diamondback Century 1",
            "slug": slug,
            "date": "2023-10-05",
            "tags": ["cycling"],
            "src_md": bike_sub,
            "unlisted": True,
        })
        md_file_to_slug[bike_sub.name] = slug

    if CONTENT_DIR.exists():
        shutil.rmtree(CONTENT_DIR)
    CONTENT_DIR.mkdir(parents=True, exist_ok=True)

    total_orig_bytes = 0
    total_opt_bytes = 0
    localized_ext = 0
    failed_ext = []

    for post in posts:
        post_dir = CONTENT_DIR / post["slug"]
        post_dir.mkdir(parents=True, exist_ok=True)

        raw = post["src_md"].read_text(encoding="utf-8")
        body = strip_notion_header(raw)
        # Replace non-breaking spaces that Notion sprinkles around italics
        body = body.replace("\u00a0", " ")

        img_counter = 0

        def rewrite_link(match: re.Match) -> str:
            nonlocal img_counter, total_orig_bytes, total_opt_bytes, localized_ext
            is_img = match.group(1) == "!"
            label = match.group(2)
            target = match.group(3).strip()

            # Clean Notion's default 'Untitled' image alt text
            if is_img and label.strip().lower() == "untitled":
                label = ""

            # 1. External image -> download & optimize locally
            if is_img and target.startswith(("http://", "https://")):
                img_counter += 1
                try:
                    data, ext = download_url(target)
                    total_orig_bytes += len(data)
                    dest = optimize_image_bytes(data, post_dir / f"img-{img_counter:02d}", ext)
                    total_opt_bytes += dest.stat().st_size
                    localized_ext += 1
                    return f"![{label}]({dest.name})"
                except Exception as exc:
                    failed_ext.append((post["slug"], target, str(exc)))
                    return f"![{label}]({target})"

            # 2. External link to old super.site or blog.tameravci.com
            if not is_img and target.startswith(("http://", "https://")):
                m_super = re.match(
                    r"^https?://tameravci-blog\.super\.site/entries/([^#?]+)(#.*)?$",
                    target,
                )
                if m_super:
                    target_slug = m_super.group(1).strip("/")
                    frag = m_super.group(2) or ""
                    return f"[{label}](/blog/{target_slug}/{frag})"
                if re.match(r"^https?://blog\.tameravci\.com/?$", target):
                    return f"[{label}](/blog/)"
                return match.group(0)

            # 3. Anchor or mailto
            if target.startswith(("#", "mailto:")):
                return match.group(0)

            # 4. Local file reference from Notion export
            decoded = urllib.parse.unquote(target)
            src_asset = src_dir / decoded
            if decoded.endswith(".md"):
                target_slug = md_file_to_slug.get(decoded)
                if target_slug:
                    return f"[{label}](/blog/{target_slug}/)"
                return match.group(0)

            if src_asset.exists():
                ext = src_asset.suffix.lower()
                raw_bytes = src_asset.read_bytes()
                total_orig_bytes += len(raw_bytes)
                if is_img or ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"):
                    img_counter += 1
                    dest = optimize_image_bytes(raw_bytes, post_dir / f"img-{img_counter:02d}", ext)
                    total_opt_bytes += dest.stat().st_size
                    prefix = "!" if is_img else ""
                    return f"{prefix}[{label}]({dest.name})"
                else:
                    # Non-image attachment (e.g., PDF)
                    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "-", src_asset.name)
                    dest = post_dir / safe_name
                    dest.write_bytes(raw_bytes)
                    total_opt_bytes += dest.stat().st_size
                    return f"[{label}]({dest.name})"

            return match.group(0)

        body = re.sub(r"(!?)\[([^\]]*)\]\(([^)]+)\)", rewrite_link, body)
        body = dedupe_image_captions(body)
        description = make_description(body, post["title"])

        # Compose YAML frontmatter
        fm_lines = [
            "---",
            f"title: {yaml_escape(post['title'])}",
            f"slug: {yaml_escape(post['slug'])}",
            f"date: {post['date']}",
            f"description: {yaml_escape(description)}",
        ]
        if post["tags"]:
            tags_yaml = ", ".join(yaml_escape(t) for t in post["tags"])
            fm_lines.append(f"tags: [{tags_yaml}]")
        else:
            fm_lines.append("tags: []")
        if post["unlisted"]:
            fm_lines.append("unlisted: true")
        fm_lines.append("---")

        out_md = "\n".join(fm_lines) + "\n\n" + body
        (post_dir / "index.md").write_text(out_md, encoding="utf-8")

    print(f"Imported {len(posts)} posts into {CONTENT_DIR}")
    print(f"Localized external images: {localized_ext} (failed: {len(failed_ext)})")
    for item in failed_ext:
        print("  EXT FAIL:", item)
    print(
        f"Media size: {total_orig_bytes / 1024 / 1024:.2f} MB -> "
        f"{total_opt_bytes / 1024 / 1024:.2f} MB "
        f"({100 * (1 - total_opt_bytes / max(1, total_orig_bytes)):.1f}% reduction)"
    )


if __name__ == "__main__":
    main()
