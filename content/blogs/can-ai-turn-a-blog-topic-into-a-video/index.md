---
title: "Can AI Turn a Blog Topic Into a Video?"
date: 2027-01-02T09:30:00Z
author: Teddy
summary: "I pointed a small automated video experiment at my last blog post and got a 41-second explainer starring Bob. It's a fun test — and it cost $0 in new cash."
description: "A playful test of automated video generation: two 8-second AI bookends, a procedural Three.js middle and free-tier Gemini narration turn a blog topic into a 41-second explainer for $0 incremental cash."
format: video
watchTime: 1
hideStreamMedia: true
tags: ["AI", "Video Generation", "Agentic Coding", "Orca", "Three.js"]
draft: false
cover:
  image: "cover-1200.jpg"
  alt: "Bob the teddy-bot presenter opens his arms and smiles in a teal studio frame from the Teddy in the Loop explainer video, with a burned-in caption reading Here's how an idea becomes."
  hiddenInList: true
  relative: true
---

I pointed a small automated video experiment at my previous post, [I Tried Bob on My AI-Built 3D Browser Game](https://teddyma.cn/blogs/i-tried-bob-on-my-ai-built-3d-browser-game/), and asked a simple question: can a blog topic become a watchable video? Here's the 41-second result:

{{< video src="media/teddy-in-the-loop-hybrid-gemini-narration.mp4" poster="media/poster.jpg" caption="Teddy in the Loop — a 41-second hybrid explainer with Gemini narration." width="1920" height="1080" title="Teddy in the Loop — hybrid explainer video with Gemini narration" >}}

The spark came from [SynthMind's original X Article](https://x.com/i/article/2133556234842497024), which I enjoyed reading. This is my own playful test of the idea, not a copy of their claims.

This is a test of automated video generation for a topic. It took the Bob-versus-Three.js story from that post and split it into three parts: two 8-second bookend clips generated with Google Flow, plus a procedural Three.js middle. Narration and captions were timed automatically, and the final cut was assembled from the cached clips.

The honest process notes: the two Flow clips used 48 included Flow credits, and the whole thing — including Gemini 3.8 Flash TTS narration on its free tier and local rendering — cost $0 in incremental cash. The generated bookends are native 720p, locally upscaled to 1080p for delivery. Assembly was automated, but the fresh Flow generation was done through the Orca browser, so I won't call it completely unattended end to end.
