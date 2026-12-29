---
author: Teddy
title: "Fixture interactive note: a tiny queue simulator"
date: 2026-02-10
summary: "An interactive fixture entry with a self-contained HTML demo running inside a sandboxed iframe, plus an Open embed fallback link."
tags: ["RabbitMQ", "Simulator"]
format: interactive
readingTime: 7
---

This fixture post embeds a self-contained HTML demo from `static/embeds/queue-simulator.html`. The iframe is sandboxed with `allow-scripts` only, lazy-loads, and has a visible navigation fallback link.

{{< embed src="/embeds/queue-simulator.html" title="Queue simulator demo" caption="Queue simulator — enqueue, drain, and change workers inside the sandboxed embed." height="380" >}}

## Try the controls

Inside the embed, press **Enqueue** to add a message, change **workers**, and press **Drain** to process messages. The state panel should update after every click. The same interactive preview appears inline on the stream card.
