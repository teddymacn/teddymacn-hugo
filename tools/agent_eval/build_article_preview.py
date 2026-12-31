#!/usr/bin/env python3
"""Build a self-contained mobile-friendly preview HTML from the Hugo draft output.

Usage:
  hugo --buildDrafts --destination <build-dir> --baseURL http://127.0.0.1:1313/
  python3 tools/agent_eval/build_article_preview.py \
    --built-html <build-dir>/blogs/how-do-you-know-an-ai-agent-actually-works/index.html \
    --out tools/agent_eval/article-preview.html

Inlines the site stylesheet, cover artwork and the deterministic widget iframe
(srcdoc), and replaces the local avatar with a data URI so the preview opens
directly from disk with no local server or network dependency.
"""

from __future__ import annotations

import argparse
import base64
import html
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]


def _data_uri(path: Path, mime: str) -> str:
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def _find_build_root(built_html: Path) -> Path:
    for parent in built_html.parents:
        if (parent / "assets" / "css").is_dir():
            return parent
    raise RuntimeError("could not locate Hugo build root from built HTML path")


def build_preview(built_html: Path, out_path: Path) -> str:
    text = built_html.read_text(encoding="utf-8")
    build_root = _find_build_root(built_html)
    # Inline the site stylesheet.
    css_match = re.search(
        r'<link[^>]+href=(?:"|)(/assets/css/[^"\s>]+\.css)(?:"|)[^>]*>', text
    )
    if not css_match:
        raise RuntimeError("stylesheet link not found in built article HTML")
    css_path = build_root / css_match.group(1).lstrip("/")
    css = css_path.read_text(encoding="utf-8")
    text = text.replace(css_match.group(0), f"<style>{css}</style>", 1)

    # Remove external/local favicon and canonical/alternate links.
    text = re.sub(r"<link[^>]+rel=(?:canonical|alternate|icon|apple-touch-icon|mask-icon|preload)[^>]*>", "", text)
    text = text.replace("<head>", '<head><link rel="icon" href="data:,">', 1)

    # Inline the masthead avatar.
    avatar = build_root / "images/teddy-avatar.jpg"
    if avatar.exists():
        text = text.replace(
            'src=/images/teddy-avatar.jpg',
            f'src="{_data_uri(avatar, "image/jpeg")}"',
        )

    # Replace responsive cover <picture> with a single embedded WebP.
    picture_match = re.search(r"<picture>.*?</picture>", text, re.DOTALL)
    if picture_match:
        alt_match = re.search(r'alt="([^"]*)"', picture_match.group(0))
        alt = html.unescape(alt_match.group(1)) if alt_match else ""
        cover = built_html.parent / "cover-800.webp"
        img = (
            f'<img src="{_data_uri(cover, "image/webp")}" alt="{html.escape(alt, quote=True)}" '
            'width="800" height="450" loading="eager" decoding="async">'
        )
        text = text.replace(picture_match.group(0), img, 1)

    # Embed the deterministic widget directly via iframe srcdoc.
    widget_path = REPO_ROOT / "static/embeds/agent-eval-widget.html"
    widget_html = widget_path.read_text(encoding="utf-8")
    iframe_match = re.search(r"<iframe\b[^>]*></iframe>", text, re.DOTALL)
    if iframe_match:
        old = iframe_match.group(0)
        src_match = re.search(r'src="([^"]*)"', old)
        title_match = re.search(r'title="([^"]*)"', old)
        style_match = re.search(r'style="([^"]*)"', old)
        title = title_match.group(1) if title_match else "Agent evaluation widget"
        style = style_match.group(1) if style_match else "--embed-height:860px;"
        new_iframe = (
            f'<iframe class="d7-embed-frame" srcdoc="{html.escape(widget_html, quote=True)}" '
            f'title="{title}" sandbox="allow-scripts" loading="lazy" referrerpolicy="no-referrer" '
            f'style="{style}"></iframe>'
        )
        text = text.replace(old, new_iframe, 1)

    # Keep navigation links pointing at the public site if clicked, but no
    # resource loads depend on them. Prevent the Disqus snippet from loading
    # an external script when the preview is opened via file://.
    text = text.replace("http://127.0.0.1:1313", "https://teddyma.cn")
    text = text.replace("http%3a%2f%2f127.0.0.1%3a1313", "https%3a%2f%2fteddyma.cn")
    text = text.replace("http%3A%2F%2F127.0.0.1%3A1313", "https%3A%2F%2Fteddyma.cn")
    text = text.replace(
        'if(["localhost","127.0.0.1"].indexOf(window.location.hostname)!=-1)',
        "if(true)",
    )
    text = text.replace('//teddymacn.disqus.com/embed.js', "")
    text = re.sub(
        r'href=(?:"|)(/[^"\s>]+)',
        lambda m: 'href="https://teddyma.cn' + m.group(1) + '"',
        text,
    )

    # Remove any remaining local asset paths from src/href attributes that
    # could trigger file:// misses; report if any exist.
    leftovers = re.findall(r'(?:src|href)=(?:"|)(/[^"\s>]+)', text)
    leftovers = [x for x in leftovers if not x.startswith("/embeds/")]
    out_path.write_text(text, encoding="utf-8")
    return f"leftover local links: {sorted(set(leftovers))[:10]}"


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Build standalone article preview HTML.")
    parser.add_argument("--built-html", required=True)
    parser.add_argument("--out", default=str(REPO_ROOT / "tools/agent_eval/article-preview.html"))
    args = parser.parse_args(argv)
    out = Path(args.out)
    note = build_preview(Path(args.built_html), out)
    print(f"Wrote {out} ({out.stat().st_size} bytes); {note}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
