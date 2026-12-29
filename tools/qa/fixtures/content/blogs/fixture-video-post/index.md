---
author: Teddy
title: "Fixture video note: walking through a queue-backed workflow"
date: 2026-03-12
summary: "A video-led fixture entry with a real local WebM, a poster image, native controls, and no autoplay."
tags: ["RabbitMQ", "Walkthrough"]
watchTime: 9
---

This fixture post embeds a real, tiny WebM clip stored in the page bundle. The video uses native controls, metadata-only preload, and never autoplays. (Its format is inferred from the video shortcode because `format` is omitted.)

{{< video src="media/queue-demo.webm" poster="media/queue-poster.svg" caption="Queue fixture clip — local WebM with native controls" width="1280" height="720" >}}

## What to check

- Native play/pause controls are present and the clip is playable.
- The video starts paused: no `autoplay` attribute and `paused === true` on load.
- The 16:9 player spans the full approved content width.
- The stream card shows the same video inline with working controls.
