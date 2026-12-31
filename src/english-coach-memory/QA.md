# English-coach memory comic strips — local preview and QA note

Two minimal self-contained interactive comic strips for the article **What Should an AI Agent Remember, and How?** They use the shared verified fixture and deterministic engine (fictional learner Mina, January 2026). No network calls, model calls, analytics or persistence; characters are inline SVG/CSS only.

## What each strip shows

- **Strip 1 — “How does the coach remember?”** (`static/embeds/english-coach-memory-compare.html`)
  - Scene 1: Mina says “I am knowing the answer.” and the coach replies “We say I know the answer.”; lesson chips show Mina’s goal, two errors (“am knowing”, “is wanting”) and temporary preference.
  - Scene 2: A week passes — three visual storage styles: a stack of chat bubbles (Full replay), a short notebook summary (Rolling summary), and individual memory cards with evidence (Selective memory).
  - Scene 3: Mina returns. Each robot coach shows what it had to read (visual stack, fact chips, token meter scaled to measured context size) and suggests practice from the deterministic next lesson. Plain-English trade-off/why captions are computed from actual measurements; selective memory is shown as largest here (1,718 chars) because metadata/evidence outweigh the short transcript.
  - Controls: one large `Next scene` button that becomes `Start next lesson` on scene 3 and `Play again` after recall, plus `Replay`. No autoplay.
  - No memory is a tiny reference strip only (generic lesson + ~59 tokens estimate).
  - Below the strip, collapsed **“For the curious: full comparison & evidence”** holds exact contexts, scoring, complexity, cost drivers, implementation notes and full fixture details.

- **Strip 2 — “Can the coach really forget?”** (`static/embeds/english-coach-memory-lifecycle.html`)
  - Scene 1: Mina asks the coach to forget her mistake; artifact chips show the lesson lives in history, summary and retrieved records.
  - Scene 2: Two ways to forget — hiding only the visible card (without safeguards: history, summary and retrieved records still mention “am knowing”) versus removing its influence everywhere (with safeguards: history redacted, summary rebuilt, records deleted with 2 content-free tombstones).
  - Scene 3: Mina returns; one coach still brings up “am knowing”, the safeguarded coach does not and instead practises “is wanting”.
  - Scene 4 (another short scene): switching to learner Leo — without isolation Mina’s records leak into Leo’s packet; with isolation only Leo’s goal and mistake are shown.
  - Controls: one large `Next scene` button (`Play again` on scene 4), plus `Replay`. Safeguards explanation is in the story, not switches on the opening screen.
  - Below the strip, collapsed **“For the curious: full comparison & evidence”** holds extra cases (Expire preference, Untrusted note, Update curriculum), the selective ledger/tombstones, contexts, scoring, complexity, cost drivers, implementation notes and full fixture details.

- **Measured fixture sizes** (unchanged): Full replay **996 chars / 152 words / ~249 tokens**; Rolling summary **743 / 103 / ~186**; Selective memory **1,718 / 194 / ~430**; No memory **233 / 34 / ~59**. Approximate tokens are `chars ÷ 4` and labelled “estimate, not a tokenizer”.

## Files

- `src/english-coach-memory/fixture.mjs` — shared fixture, strategies, safeguards, implementation paths/links and qualitative cost profiles.
- `src/english-coach-memory/engine.mjs` — context generators (lifecycle-managed and naïve), exact measurement, marker-based scoring, compact/full next lesson, dynamic size/trade-off wording, story why-sentences, token percentages, fact chips, send sentences, Demo 2 outcome summaries/result chips, ledger, safeguard diffs/effects, complexity counts.
- `src/english-coach-memory/ui-shared.mjs`, `ui-compare.mjs`, `ui-lifecycle.mjs`, `styles.css` — inline SVG characters, comic-strip scenes, controls, animations and responsive/light-dark styles.
- `src/english-coach-memory/build.mjs` — inlines shared source, CSS and JS into self-contained HTML.
- `src/english-coach-memory/test.mjs` — Node logic tests.
- `src/english-coach-memory/browser-qa.mjs` — local Chrome CDP browser QA (no external dependencies).
- `static/embeds/english-coach-memory-compare.html` — Strip 1.
- `static/embeds/english-coach-memory-lifecycle.html` — Strip 2.

## Rebuild and preview

```bash
# From the repo root
node src/english-coach-memory/build.mjs

# Local static preview
python3 -m http.server 8000 --directory static/embeds
# Open:
# http://127.0.0.1:8000/english-coach-memory-compare.html
# http://127.0.0.1:8000/english-coach-memory-lifecycle.html
```

Both files inline all CSS/JS/SVG, use a `default-src 'none'` CSP, and make no runtime fetches. Implementation notes contain plain external links only (not loaded by the page). No article was changed; when approved, embed with the existing shortcode convention, e.g. `{{< embed src="/embeds/english-coach-memory-compare.html" title="..." height="..." >}}`.

## Verification run (2026-12-31)

```bash
node src/english-coach-memory/build.mjs
# Built static/embeds/english-coach-memory-compare.html (153396 bytes)
# Built static/embeds/english-coach-memory-lifecycle.html (161138 bytes)

node --test src/english-coach-memory/test.mjs
# 19 tests, 19 pass, 0 fail (duration ~90ms)

node src/english-coach-memory/browser-qa.mjs --out /private/var/folders/4p/y_5fbtbs19bff9wfqbntjxsw0000gn/T/opencode/ecm-qa-comic
# QA PASS: 14 checks, 16 screenshots, ~17.7s
```

Browser QA covers both built HTML files at 1440×900, 390×844 and 320×640 in light and dark (`prefers-color-scheme`), plus a reduced-motion pass per strip (`prefers-reduced-motion: reduce`), asserting:

- zero console errors/exceptions, zero failed requests, only the initial document request (no network fetches);
- no horizontal overflow initially, after each scene, with evidence details open, and after interactions;
- first-screen visibility: comic strip and primary Next/Play button are on the first viewport at all three widths;
- inline SVG learner and robot characters present; `Deterministic simulation` label visible; detailed evidence collapsed by default;
- Strip 1: scene 1 dialogue/chips; Next scene → scene 2 storage visuals with readable notebook lines and “summary version 2”; Next scene → scene 3 token meters match measured chars/percentages (996 / 743 / 1,718 chars; 58% / 43.2% / 100%), dynamic trade-off/why wording says selective is largest and larger than replay, coaches recall “am knowing”/“is wanting”, fact chips and read stacks present, the rolling-summary read stack shows visible notebook text lines (“Goal…”, “Mistakes…”, “Preference…”) plus “short notebook summary · version 2” with non-transparent contrast in light and dark, no-memory strip shows ~59 tokens; Start next lesson state/animation trigger, Play again/Replay; evidence drawer opens with 3 strategy details, context/checks/cost/implementation/fixture;
- Strip 2: scene 2 artifact rows computed (naive still mentions “am knowing” in history/summary/records; lifecycle redacted/rebuilt/2 content-free tombstones); scene 3 naive coach mentions “am knowing”, safeguarded coach does not; scene 4 isolation replies computed; Play again/Replay; evidence drawer has extra cases (Forget, Expire preference, Untrusted note, Update curriculum), ledger with content-free tombstones, computed outcome flips for Untrusted/Curriculum, and 3 strategy evidence details;
- reduced motion: CSS animation name is `none`, transition disabled, content remains visible, Next/Play controls still work; light/dark body backgrounds differ.

Screenshots and `results.json` are in the QA output directory above (outside the repo).

## Verified vs not verified

- Verified: shared fixture used by both built bundles; exact character/word measurement from generated strings; marker-based scoring changes when context strings change; every safeguard toggle changes generated context and flips its expected check; dynamic relative-size wording, token bars, fact chips, send sentences, story why-sentences and Demo 2 outcomes/result chips are computed and flip with synthetic measurements/state/safeguards; selective cascade deletion and content-free tombstones; implementation links/caveats; qualitative cost profiles with no dollar prices; offline/no-network static and browser checks; 320/390/1440 responsive layout, light/dark, reduced motion, first-screen visibility.
- Not verified / not claimed: real LLM behaviour or latency, real tokenizer counts, provider pricing/cached-token discounts, storage bills, learning gains, production auth/consent/retention. Approximate tokens are `chars ÷ 4` and labelled “estimate, not a tokenizer”. No model latency is measured.
- The repository `tools/qa/visual-qa.mjs` gate was not run because no article/site page changed and the local Hugo is 0.173.2 (the harness requires pinned 0.156.0); no site or article files were edited.
