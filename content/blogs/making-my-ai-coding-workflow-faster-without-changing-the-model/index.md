---
title: "Making my AI coding workflow faster without changing the model"
date: 2026-12-29T06:14:39Z
author: Teddy
summary: "Measuring the bottlenecks in an AI coding workflow and making it faster without changing the model."
format: text
tags: ["AI", "Agentic Coding", "Orca"]
cover:
  image: "cover-1200.jpg"
  alt: "Editorial illustration in cream, teal, ochre and terracotta: a conveyor belt carries code from a laptop through an orca and a robot worker to a grid of checked page previews, while Teddy sits at a desk holding a clipboard and stopwatch beside a bar chart, magnifying glass and a stack of rejected previews."
  hiddenInList: true
  relative: true
---

In my [previous post](https://teddyma.cn/blogs/how-i-redesigned-my-blog-with-0-40-ai-quota/), I wrote about redesigning this blog with ChatGPT Dot, Orca, Slack and DeepSeek, using about $0.40 of my AI subscription quota.

The cost was impressive. The speed, sometimes, was not.

One of the redesign tasks took almost an hour. I initially wondered whether I had chosen a model that was too slow for coding. Before switching to a faster or more expensive model, I asked Nova, my Orca bot, to investigate what had actually happened.

## Where did the time go?

Nova analysed the logs from 37 Orca worker dispatches. The most interesting result was the main editorial redesign task, which took nearly 54 minutes.

{{< data-table >}}
caption: "Time breakdown for the editorial redesign task"
labelHeading: "Activity"
valueHeading: "Time"
max: 54
note: "Bars share one scale; the overhead bar is capped and shown as <1 min."
rows:
  - label: "Tool execution"
    value: "~47 min"
    bar: 47
    tone: "teal"
  - label: "Model inference"
    value: "~6 min 42 sec"
    bar: 6.7
    tone: "ochre"
  - label: "Worker startup and other overhead"
    value: "<1 min"
    bar: 0.75
    tone: "terracotta"
    cap: true
{{< /data-table >}}

Most of the time was spent running browser tests, taking screenshots and debugging test failures. The worker ran the full visual test suite more than ten times, and two runs hit a ten-minute timeout.

Orca itself was starting workers in roughly 1.5 seconds. DeepSeek was not particularly slow either. The problem was how we were using the tools.

## Changing the workflow, not the model

We introduced two levels of automated visual testing for the blog.

The *smoke test* checks the most important pages and basic layout behaviour on desktop and mobile. It takes around eight seconds and produces four screenshots.

The *full test* checks 32 screenshots, 102 layout measurements, accessibility, navigation and archive behaviour. It is still required before the final review, but there is little reason to run it again after every small CSS adjustment.

We also added timeouts, reusable test scripts and guidance for handing independent stages of a task to fresh workers rather than extending a long-running conversation indefinitely.

The implementation is now part of the blog repository itself ([PR #11](https://github.com/teddymacn/teddymacn-hugo/pull/11), [PR #12](https://github.com/teddymacn/teddymacn-hugo/pull/12)). Future workers can reuse it rather than inventing their own test procedures.

## Measuring the improvement

We ran a controlled benchmark with three representative tasks, twice before and twice after the changes, using the same DeepSeek V4.1 Flash 1214 model through Fireworks Nexus.

{{< comparison-table >}}
caption: "Benchmark task durations before and after the workflow changes"
labelHeading: "Task"
beforeHeading: "Before"
afterHeading: "After"
max: 140
note: "All bars share one 0–140 s scale. Status labels compare After with Before; the full visual gate was slightly slower."
rows:
  - label: "Read-only audit"
    before: "60.1s"
    after: "90.8s"
    beforeBar: 60.1
    afterBar: 90.8
    trend: "slower"
  - label: "CSS change and QA"
    before: "130.8s"
    after: "15.2s"
    beforeBar: 130.8
    afterBar: 15.2
    trend: "faster"
  - label: "Full visual verification"
    before: "131.8s"
    after: "133.4s"
    beforeBar: 131.8
    afterBar: 133.4
    trend: "slightly slower"
{{< /comparison-table >}}

The average duration of the two browser-heavy tasks fell by approximately *43%*. All 12 benchmark runs succeeded, and the full verification retained identical test coverage.

 Interestingly, the read-only audit actually took longer. This was a small benchmark, so model variability matters. The clear improvement came from eliminating unnecessary work, not making every type of task faster.

**The biggest time saving came from running the full verification less often, not from making it faster. Use the eight-second smoke test during iteration, then run the full suite once at the final review gate (and repeat only when a material change invalidates the result).**

## A real-world check

The controlled benchmark was small, so I also compared the measured worker time on two real posts.

{{< data-table >}}
caption: "Measured worker preview time for the first and second posts"
labelHeading: "Post preview"
valueHeading: "Worker time"
max: 20
note: "Bars share one 0–20 min scale. Pre-publication worker preview time from Orca logs; excludes approvals/deploy, later table/docs follow-ups, and analysis/reporting. Scope differs: the first post included responsive diagram redesign, cover and mobile fixes; the second supplied the cover and article."
rows:
  - label: "First post — cover/diagram preview (workers)"
    value: "18m23s"
    bar: 18.38
    tone: "ochre"
  - label: "Second post — base article + cover preview (workers)"
    value: "13m04s"
    bar: 13.07
    tone: "teal"
{{< /data-table >}}

The second post's measured worker preview time was 5m19s shorter (~29% less) than the first post's. This is a comparison of measured worker time, not a controlled experiment: the first preview included responsive diagram redesign, cover and mobile fixes, while the second supplied the cover and article. Both figures are pre-publication worker preview time and exclude approvals/deploy, later table/docs follow-ups, and analysis/reporting.

The full test gate itself did not get faster: the controlled benchmark moved from 131.8s to 133.4s, essentially unchanged. Running it less often does not remove every timeout — one full attempt in the second preview still hit a 300s timeout from the existing harness flake, before passing runs of 127.88s and 127.94s and a rendered check of about 24s (about 647s of QA wall time including the failed run, and about 161s for the final passing set).

## What about LLM cost?

There is another reason to care about this: context grows quickly during agentic coding. One worker’s largest request reached about 424,000 prompt tokens, including cached input, partly because it repeatedly processed tool outputs, test results and earlier debugging attempts.

Running fewer unnecessary tests means fewer tool calls, fewer results to interpret, and fewer tokens generated while diagnosing the same problem. Reusing scripts and starting fresh workers for independent tasks should also help keep context smaller.

The controlled CSS-change task was more mixed. Generated tokens (output plus reasoning) were about 1,123 before and 1,035 after, essentially unchanged, while uncached input rose from 5,433 to 9,891 and cached input from 66,748 to 76,483. So the faster workflow did not prove a quota saving. The second post's real token totals were lower than the first post's, but the scopes differed (the first included a full publish and a cover/diagram upgrade; the second is measured through pre-publication preview), so that reduction is not a controlled saving either.

## A small lesson in AI engineering

What I like about this experiment is that the solution was quite familiar. As software engineers, we have spent years making systems faster by measuring bottlenecks, reducing unnecessary work and automating repeatable processes.

AI-powered development is no different. Sometimes the most effective optimisation is simply to give the agents a better way to work.

The human still decides what matters. The agents can get better at doing it.

*Human ideas. Built with AI.*
