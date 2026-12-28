---
title: "How I redesigned my blog with $0.40 of AI quota"
date: 2026-12-28
author: Teddy
summary: "ChatGPT Dot, Orca, Slack and DeepSeek: a practical experiment in human-directed, AI-powered software development."
format: text
tags: ["AI", "Agentic Coding", "Orca"]
cover:
  image: "cover-1200.jpg"
  alt: "Editorial illustration in cream, teal, ochre and terracotta: Teddy works on a laptop at a desk while envelopes connect a home computer with a chat bubble, a cloud robot, three small coding robots and a published blog page."
  hiddenInList: true
  relative: true
---

The first post on my redesigned blog is, appropriately, about how the blog itself was redesigned.

I wanted to try a different way of building software with AI. Instead of interacting directly with a coding agent for every task, I set up a small team of AI agents with different responsibilities. My role was to provide the ideas, make design decisions and review the results.

## The setup

The architecture is surprisingly simple:

{{< architecture-diagram >}}

ChatGPT Dot acts as my orchestrator. I describe what I want in natural language, and Dot translates my ideas into tasks, delegates them, follows progress and brings the results back to me.

[Orca](<https://orca.dev/>) runs on a machine at home. Its bot receives tasks through Slack and delegates the actual implementation to coding workers. Both the bot and its workers use [DeepSeek V4.1 Flash 1214](<https://fireworks.ai/models/deepseek-ai/deepseek-v4p1-flash-1214>) through Fireworks AI. The code runs on my home machine, while model inference happens in the cloud.

A single channel on Slack's free tier is the only integration point between Dot and Orca. It also gives me a record of the tasks, progress updates, screenshots and requests for approval.

## From idea to production

We started with my existing Hugo blog. I wanted to keep its clean black-and-white style while making it better suited to a new generation of posts: text, images, video and interactive HTML.

Dot coordinated the design iterations with Orca. I reviewed several rounds of layouts, selected the editorial stream design and requested refinements. The workers implemented the changes in an isolated Git worktree, built the site, generated screenshots and tested the responsive layouts at six screen widths.

When I noticed that my GitHub and X profile links were missing from a preview, I simply told Dot. It coordinated the correction and brought me the updated screenshots.

Once I was happy with the preview, Orca created a pull request. I approved the merge, and Orca published the changes, monitored the GitHub Pages deployment and verified the live site.

The [final pull request](<https://github.com/teddymacn/teddymacn-hugo/pull/8>) also contains the authoring documentation for future posts. All nine of my older posts remain accessible in the Archives.

## Why I like this approach

**Low cost.** The orchestrator is already included in my ChatGPT Plus subscription. The implementation runs on an inexpensive model that is capable enough for this type of coding work. I don't need to use an expensive frontier coding model for every iteration.

**Always available.** Dot lives in the cloud, while Orca runs on my home machine. As long as that machine stays online, I can start tasks, review results and receive updates from anywhere, without keeping my own coding session open.

**Security.** I disabled Dot's direct device access. It has no direct access to my home network or machine and communicates with Orca only through Slack. Orca retains control of local execution and asks me for approval before sensitive actions such as merging or publishing. I like having this clear access boundary between the cloud orchestrator and my local environment.

**Separation of responsibilities.** Dot manages the conversation and the overall goal. Orca manages the repository and coding workers. The workers write code, run builds and test their changes. I decide what to build and what is ready to publish.

**Human control.** AI agents are not infallible. They can misunderstand requirements, miss follow-up messages or introduce regressions. Isolated worktrees, visual previews, automated tests and explicit merge approval make it possible to catch those issues before they reach production.

## What did it cost?

The entire redesign consumed approximately 5% of my [Fireworks Nexus](<https://fireworks.ai/pricing>) subscription's monthly quota.

| Component | Allocated cost |
|---|---:|
| ChatGPT Dot (included in my existing Plus subscription) | $0 additional |
| Slack (free tier) | $0 |
| Fireworks Nexus ($8/month × 5%) | $0.40 |
| **Total AI quota cost** | **$0.40** |

That's around forty cents of my existing subscription allowance for the design iterations, implementation, testing, fixes and deployment. It is a proportional estimate, not a separate API bill, and it excludes the existing ChatGPT subscription, home hardware and electricity. Still, the economics are remarkable.

## Teddy in the Loop

I think this is where AI-powered software development is heading. We can choose different agents and models for different jobs, rather than relying on one model to do everything.

The human role changes, but it doesn't disappear. I still decide what matters, what looks right and what should ship.

The new name and subtitle of this blog capture that idea:

**Teddy in the Loop**

*Human ideas. Built with AI.*
