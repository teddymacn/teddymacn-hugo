---
author: Teddy
title: "Fixture image note: diagrams from a deployment walkthrough"
date: 2026-02-20
summary: "A photo-led fixture entry with a wide full-bleed figure, an inline markdown image, and a three-up gallery that stacks on mobile."
tags: ["RabbitMQ", "Diagrams"]
format: image
readingTime: 4
---

This fixture post leads with a wide page-bundle image. The figure spans the full approved content width while the prose stays at a calm measure.

{{< image src="images/deployment-wide.png" alt="Deployment diagram showing three service boxes connected to a shared queue" caption="Figure 1 — deployment walkthrough diagram (generated fixture PNG)" width="1200" height="675" >}}

## Inline image in the measure

Ordinary Markdown images stay inside the reading column and lazy-load. The image below is also a page-bundle resource:

![Inline queue note diagram showing a list of events](images/inline-note.png)

## Image strip

A three-up gallery sits side by side on desktop and stacks to one column on narrow screens.

{{< gallery >}}
{{< gallery-item src="images/strip-1.svg" alt="Enqueue step illustration with two boxes and an arrow" caption="Step 01 — enqueue" >}}
{{< gallery-item src="images/strip-2.svg" alt="Dispatch step illustration with a grid and three markers" caption="Step 02 — dispatch" >}}
{{< gallery-item src="images/strip-3.svg" alt="Acknowledge step illustration with concentric circles" caption="Step 03 — acknowledge" >}}
{{< /gallery >}}

The stream card for this post should show the first image inline as a wide preview.
