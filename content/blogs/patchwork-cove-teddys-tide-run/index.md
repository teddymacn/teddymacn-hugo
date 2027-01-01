---
title: "Building a Real 3D Browser Game with Dot and DeepSeek Flash"
date: 2027-01-01T13:30:00Z
author: Teddy
summary: "I gave my AI agents four hours to build a playable 3D game for desktop and mobile. Here is the game, how Dot orchestrated the Orca bots, and what the experiment tells me about cheap coding models, cached context and independent verification."
format: interactive
hideStreamMedia: true
streamPlayLabel: "Patchwork Cove — Teddy's Tide Run"
tags: ["AI", "Agentic Coding", "Orca", "DeepSeek", "WebGL"]
draft: false
cover:
  image: "cover-1200.jpg"
  alt: "Approved concept board for Patchwork Cove: Teddy's Tide Run — a warm toy-harbour scene with a Teddy bear captain in a blue tugboat, floating yellow and red cargo crates, a wooden sea ramp, a red-and-white lighthouse with a glowing bank ring, a friendly Orca, and desktop and mobile gameplay layouts."
  hiddenInList: true
  relative: true
---

I wanted to try something a little different with my AI coding setup on New Year's Day. A game is a rather unforgiving test: it can compile, pass every unit test, and still be no fun to play. Could my everyday setup build a real 3D browser game that I could play on my phone, without reaching for an expensive coding model?

The rules were simple: four hours, one game, desktop and mobile browsers. I would approve the idea and inspect the finished result. Dot would lead the project, with Nova and Ansel in Orca supporting it. The implementation and QA workers would use DeepSeek V4.1 Flash 1214 via Fireworks Nexus, the same low-cost setup I used to [redesign this blog](/blogs/how-i-redesigned-my-blog-with-0-40-ai-quota/).

## Play: Patchwork Cove — Teddy's Tide Run

You're the captain of a tiny tugboat in a toy harbour. Scoop up floating cargo crates, ride the friendly Orca's waves, and bank your haul at the glowing lighthouse ring before the 60 seconds run out. Red crates and the sea ramp offer bonus points. Unbanked cargo doesn't count.

**Desktop:** WASD or arrow keys to steer and throttle, Space to boost, Esc or P to pause. **Mobile:** use the steering pad and Boost button. No account or API key required.

{{< embed src="/embeds/patchwork-cove.html" title="Patchwork Cove: Teddy's Tide Run — playable 3D harbour game" caption="Collect cargo, ride the Orca's waves, and bank your haul at the lighthouse before the bell." height="620" >}}

## How the agents worked together

We started with ideas, not code. Dot asked Nova and Ansel to brainstorm, chose the toy harbour concept and generated a visual board. I approved it and the four-hour clock started. The art set the mood, rather than promising a pixel-perfect recreation.

Dot translated the design into a concrete contract: one arena, a 60-second game loop, meaningful score and cargo rules, keyboard and touch controls, no runtime dependencies, and reproducible tests. From the cloud, Dot coordinated via Slack with Orca running on my home machine.

Nova owned implementation in a dedicated worktree. Its DeepSeek worker built the simulation, raw WebGL2 renderer, controls and Hugo integration. Ansel worked separately, creating independent acceptance tests and playing the actual game using keyboard and touch input. The two bots could coordinate directly in Orca without changing one another's worktrees. Dot reviewed the findings, kept the scope small and prepared this article. I didn't need to supervise individual coding steps.

## What did four hours buy?

The first runnable core was ready about 39 minutes after I approved the idea; the polished v2 candidate was frozen at 56 minutes. The article-integrated preview was handed to Ansel for final independent verification just under two hours after approval. The game is roughly 116 KiB of self-contained HTML, CSS and JavaScript, rendering a low-poly 3D harbour with around 12,700 triangles, without a backend or asset downloads.

On tokens: my rough figure for whole-project usage across the agents was about 150 million tokens. That is a rough project figure, not a count of generated tokens. In the local OpenCode records I could verify for the two worker sessions:

- **Implementation (Nova's worker, four phases, 11:56–13:35 UTC):** 486K uncached input, 43.2M cached input reads, 157K output, 153K reasoning, 0 cache writes. OpenCode's computed API-rate estimate was $0.39 (about $0.08 at the Nexus subscription rate).
- **Independent QA (Ansel's worker, four phases including the final v4 and article check, 11:58–13:50 UTC):** 663K uncached input, 70.4M cached input reads, 206K output, 140K reasoning, 0 cache writes. OpenCode's computed API-rate estimate was $0.52 (about $0.10 at the Nexus subscription rate).
- **Local total for those two sessions (355 assistant turns as of the final QA):** about 1.15M uncached input, 113.6M cached input reads, 363K output and 293K reasoning — 115.36M tokens in total, with 656K generated tokens (output plus reasoning). Reasoning is recorded separately from output, not inside it. 98.4% of the local tokens were cached context reads, and OpenCode's combined computed estimate was about $0.91 at API rates, or roughly $0.18 at the Nexus subscription rate.

Those dollar figures are OpenCode estimates, not the actual Fireworks bill. At the rate of my Fireworks Nexus subscription, about one-fifth of the standard API price, those two measured worker sessions represent roughly $0.18 of subscription-equivalent usage ($0.91 ÷ 5). This excludes the coordinator and Dot sessions, and is an estimate of quota value, not an extra charge or measured whole-project bill. I could not verify the actual Fireworks quota delta from this environment. The 150 million figure remains my rough number for the whole project rather than an independently reconciled sum.

## The difference independent QA made

Even after the game passed Nova's tests, Ansel found that the Start button was too small for our mobile touch-target contract. The fix was small, but it wasn't a failure that the game logic tests could discover. The expanded test also caught a clipped Play again button in the compact homepage preview. After the fixes, Ansel's independent verification passed 128 browser checks with 0 failures, the all-button matrix passed 219/219 checks (including Play again inside the compact 260px preview), and 10/10 independent simulation tests passed; Nova's expanded game QA passed 291/291 checks.

We tested the game on a Mac desktop GPU (headed Chrome, 120 FPS) and in Chrome mobile touch emulation; those are not tests on a physical iPhone or Android device. Headless QA ran both hardware-GPU and software-rendering passes, but absolute frame rate was measured in headed Chrome because headless animation frames are throttled, and mobile frame rate on real hardware was not measured. Safari remote automation was unavailable in this setup, so iOS Safari remains a manual check.

The experiment isn't a benchmark of coding models. What interests me is how much a low-cost model can produce when another agent gives it a clear design, a constrained scope and independent feedback. The final test is whether the result feels worth playing.
