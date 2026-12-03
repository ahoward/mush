---
name: drawohara-voice
description: Write or edit blog posts, essays, and drafts in Ara T. Howard's (drawohara.io / mountainhigh.codes) authentic voice and ro content format. Use when drafting, editing, or publishing posts for drawohara.io or personal writing.
---

# drawohara.io Writing & Publishing

## Standing Rules

- **Every post gets a `tl;dr;` at the top — ALWAYS.** Lowercase `tl;dr;` (with Ara's semicolon), near the top after the italic tagline, before the body. Example: `> **tl;dr;** ...`. Punchy, compressed, ending on the kicker.
- **Voice:** lowercase, blunt, concrete, irreverent, peer-to-peer. Short jagged lines (1–3 sentences). No essay cadence, no tidy "in summary", no AI balance, no corporate buzzwords (`leverage`, `utilize`, `in order to`, `due to the fact that`, `at this point in time`).
- **Hacker aesthetic:** preserve deliberate misspellings (`pythong`, `clod`, `skillz`, `tl;dr;`). Ask before "fixing" anything that looks weird — assume intentionality.
- **Show, don't tell:** runnable code, real numbers, dated receipts, plain-English inline glosses for jargon.

## ro Content Mechanics (`~/gh/ahoward/drawohara.io`)

- Post = `public/ro/io/<slug>/body.md` + `public/ro/io/<slug>.yml` (`published_at`, `og:` title/description/image).
- `body.md` is plain markdown, no H1 (title comes from `og`/slug), opens with an italic tagline line.
- Headings optional; a relentless headingless flow reads more in-voice.
- Publish = commit both under `public/ro/io/` + push `main` → GitHub Pages workflow (~90s). Verify live at `https://drawohara.io/io/<slug>/`.
- Never blind-overwrite a live post.
