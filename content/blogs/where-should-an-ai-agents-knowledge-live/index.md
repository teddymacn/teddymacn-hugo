---
title: "Where Should an AI Agent’s Knowledge Live?"
date: 2026-12-30T22:30:00Z
author: Teddy
summary: "Agent instructions, AGENTS.md, Agent Skills, LLM Wikis and RAG, through the eyes of a space-travel concierge."
description: "A practical look at where an AI agent's knowledge should live: agent instructions, AGENTS.md, Agent Skills, LLM Wikis and RAG, explained through a small space-travel concierge sample."
format: text
tags: ["AI", "Agentic AI", "Agent Skills", "LLM Wiki", "RAG"]
cover:
  image: "cover-1200.jpg"
  alt: "Warm editorial clay illustration of Teddy in a blue vest at a spaceport, waving between a coding robot working on a laptop and a concierge robot at a desk with two small travellers, with a glowing shared knowledge library of planetary books and floating cards behind them and a rocket and ringed planet through the arch."
  hiddenInList: true
  relative: true
---

When I build an agentic application, one of the questions I keep coming back to is where the agent's knowledge should live.

It is easy to put everything in a system prompt. It is equally easy to create a large `AGENTS.md`, add some skills, or put hundreds of documents into a vector database. The harder question is what belongs in each place, who maintains it, and what happens when something changes.

This matters even more when we have two very different kinds of agents working on the same product: the coding agent that builds it and the business agent that runs inside it.

To make this less abstract, I created a small open-source sample: [Teddy's Space Adventures](https://github.com/teddymacn/agent-knowledge-sample). It is a fictional space-travel agency. Its concierge can recommend destinations such as Lunar Lagoon, check availability, book a trip to Europa Thermal Spa, and reschedule an existing trip. It has policies, safety requirements and a supervisor approval process. No actual space travel is involved, unfortunately.

The point is not to build another agent framework. I wanted a working example of how to organise the knowledge around one.

## Two different agents, one application

Think about the coding agent working on Teddy's Space Adventures. It needs to know how the repository is structured, how to run its tests, and how to implement a new destination rule without breaking the existing workflow.

The travel concierge has different responsibilities. It needs to understand the customer's request, choose the right workflow, and explain why a trip can or cannot be booked.

They may use the same model or entirely different providers. They should not necessarily have the same instructions, skills or access rights. However, they both need to understand some of the same underlying business facts.

{{< image src="images/agent-knowledge-map.png" alt="Diagram titled Where should an agent's knowledge live? comparing a coding agent at development time with a business agent at runtime: each has role instructions, Agent Skills and scoped project or workspace context, while both read from one shared LLM Wiki, and a policy is enforced by the application." caption="Coding agents at development time and business agents at runtime, with separately scoped instructions and skills and shared domain knowledge." >}}

I separate the knowledge they use into four categories.

{{< content-table >}}
caption: "Four categories of agent knowledge"
columns: ["Artifact", "What it is for", "Where it lives", "Who owns it"]
rows:
  - ["Agent instructions / system prompt", "Role, mission, behavioural boundaries", "Agent harness or deployed runtime configuration", "Engineering for coding agents; product and domain owners for business agents"]
  - ["AGENTS.md", "Project-specific conventions and navigation", "Beside the application source code, optionally scoped to subdirectories", "Repository maintainers"]
  - ["Agent Skills", "Reusable procedures and supporting resources", "Development skill library or business runtime skill catalog", "Capability owners"]
  - ["LLM Wiki", "Curated, evolving domain facts and their evidence", "A versioned knowledge bundle, repository or managed knowledge service", "Domain and data owners"]
{{< /content-table >}}

The distinctions are about purpose, ownership and lifecycle, not just what we call a Markdown file.

## 1. Agent instructions: what kind of agent is this?

Instructions define the agent's role and the behaviour we expect of it. A coding agent may have harness-level guidance on using development tools and following the user's directions. Our travel concierge, on the other hand, is supposed to help a traveller, explain decisions and never tell someone that a booking is confirmed unless the backend confirms it.

In the sample the concierge's role instructions live in:

- `space-adventures/agents/travel-concierge/instructions.md`
- `space-adventures/agents/travel-concierge/config.yaml`

That configuration identifies the runtime's model, skill catalog, knowledge source and permitted tools. In a real product I would version and test the role instructions like any other application configuration. Product owners should decide the behaviour they need; engineers and security teams must govern how the agent executes it.

There is no universal path for the actual system prompt. A managed agent platform may keep its harness instructions outside the application repository. A business application might keep its instructions in a versioned file, a configuration service or a prompt registry. What matters is that the right agent receives the right instructions, and that changes are reviewed and evaluated.

Instructions tend to be loaded at startup or when constructing the model request, depending on the runtime. They should be concise. There is little benefit in repeatedly injecting the full company handbook into every conversation.

## 2. AGENTS.md: how do we work on this project?

The purpose of [AGENTS.md](https://agents.md/) is more local. It provides a coding agent with the working conventions for a repository: how to build and test, where things are, and what invariants it should preserve.

In our sample, `space-adventures/AGENTS.md` tells a coding agent where the backend, runtime assets, tests and knowledge bundle are. It describes important rules, such as not hard-coding booking policy values in a prompt and not letting the concierge approve its own requests.

It points to `space-adventures/docs/architecture.md` for more detail rather than trying to include everything itself.

I prefer to keep AGENTS.md small and versioned alongside the code. Engineers can review changes in the same way they review changes to build scripts or tests. In a large monorepo there can be additional instructions scoped to individual services, if the coding harness supports them.

The business agent does not need this file just because it is deployed from the repository. It needs its own product instructions. Loading development instructions into production would consume context and could expose internal details the runtime agent should not see.

## 3. Agent Skills: how do I do a particular job?

Skills are a useful way of sharing procedural knowledge without making all of it part of an agent's permanent context.

The [Agent Skills specification](https://agentskills.io/specification) defines a simple folder format built around a `SKILL.md` with metadata and instructions. It can include references, scripts and assets. A compatible runtime can discover a skill from its name and description, then load the detailed procedure when it is needed. The exact loading behaviour depends on its implementation.

In our application, the two kinds of agents have separate skill libraries:

{{< content-table >}}
caption: "Separate skill libraries for the coding agent and the business agent"
columns: ["Coding agent", "Business agent"]
rows:
  - ["`.agents/skills/run-tests/`", "`agents/travel-concierge/skills/choose-destination/`"]
  - ["`.agents/skills/add-destination-rule/`", "`agents/travel-concierge/skills/book-trip/`"]
  - ["Engineering procedures", "`agents/travel-concierge/skills/reschedule-trip/`"]
{{< /content-table >}}

All paths are relative to `space-adventures/`. The same skill format can serve both audiences even though their skills are deployed differently.

For example, the book-trip skill instructs the concierge to retrieve the current booking policy, check the destination and availability, collect the party details, get confirmation, and call the booking tool. It describes how to handle success, rejection or a supervisor approval requirement.

Notice what it does not contain: the maximum party size, the exact booking lead time or the monetary threshold above which approval is required.

Those values can change independently of the booking procedure. Duplicating them in skills across several agents means every policy change becomes a hunt for copies.

For coding skills I would use a repository directory for project-specific procedures and a shared engineering library for truly reusable ones. Business skills can be maintained in the product repository and packaged with the deployed agent, or distributed through an approved runtime skill registry. In either case, the skill's capability owner should maintain and test it.

## 4. LLM Wiki: what do we know?

In contrast to instructions and skills, the wiki is concerned with facts and their relationships.

Andrej Karpathy's [LLM Wiki idea](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) describes an approach where source material is retained and an LLM maintains interconnected knowledge pages as it ingests new information. Instead of repeatedly assembling an understanding from raw documents, agents can reuse a maintained synthesis.

For Teddy's Space Adventures, that means a shared bundle with three destinations, booking and safety policies, a metric definition and a launch-delay runbook. The package is located next to the application:

- `space-knowledge/index.md` helps an agent navigate the bundle.
- `space-knowledge/destinations/` describes each destination.
- `space-knowledge/policies/` carries the booking and safety policy.
- `space-knowledge/metrics/` and `space-knowledge/runbooks/` hold operational reference knowledge.
- `space-knowledge/log.md` records changes.

The sample keeps the application and the knowledge bundle in the same Git repository for convenience, but they are separate concerns. In an enterprise deployment they could be separate repositories, or the knowledge could be published to a managed catalog with its own review process and distribution interface.

The engineering team should be able to consult the business rules when implementing or testing the application. The concierge should only retrieve what it needs through a restricted interface. Policy owners, rather than either agent, are accountable for changes to policy. Agents can propose or synthesize knowledge, but they should not be able to declare their own changes authoritative.

## Where does OKF fit?

Google Cloud introduced the [Open Knowledge Format (OKF)](https://cloud.google.com/blog/products/data-analytics/how-the-open-knowledge-format-can-improve-data-sharing) in June 2026. Its initial problem was broader than coding agents: valuable business knowledge, such as schema meanings, joins, metrics and operational conventions, is often scattered across data catalogs and documents. Different tools then have to reconstruct it for themselves.

OKF proposes an exchange convention using Markdown and YAML metadata. The initial version was deliberately small. Subsequent versions added richer provenance, verification, freshness and lifecycle conventions; v0.3, announced in November 2026, formalises conformance and bundle versioning. The spec is now maintained in a standalone [open-source project](https://github.com/open-knowledge-format/open-knowledge-format). It is still pre-1.0.

Our example uses OKF-style concept files. Here is a simplified extract from the booking policy:

```yaml
type: Policy
title: Booking Policy
status: stable
x-space-policy-version: "2026.11"
x-space-supervisor-threshold-credits: 5000
```

The real file also records sources, generation and verification timestamps, and a review deadline (`stale_after`). The `x-space-*` fields are our domain-specific extension, not fields defined by OKF. The application knows how to validate them.

There is an important distinction here. OKF provides a common language for describing knowledge. It doesn't give us a knowledge store, retrieval engine or security model. A verification entry is not proof that an authorised reviewer actually signed off on a change. A review deadline tells us when to recheck a fact, not whether that fact is definitely false.

For a small project, linked Markdown files may be all we need. For shared knowledge produced and consumed by several teams or tools, the common metadata becomes more interesting. It can help us track why a page exists, where it came from, when it needs review and which revision is current. I would adopt those capabilities because the system needs them, not simply because a new specification appeared.

Nor would I assume OKF reduces LLM cost by itself. An independent [experiment by Joe Karlsson](https://www.joekarlsson.com/blog/claude-md-open-knowledge-format/) found benefits after reorganising a Claude Code knowledge base into smaller concepts with an index, but merely adding metadata did not improve its results. The experiment also changed the always-loaded context, so it cannot isolate the benefit of OKF as a format. Another [retrieval comparison by Kumar Abhinav](https://ssrn.com/abstract=7227678) found that strong lexical retrieval could outperform the OKF-derived representation on one regulatory filing. Different question, different workload, but a useful reminder to test the design against a meaningful baseline.

## RAG or LLM Wiki?

I don't see these as competing technologies.

[RAG](https://arxiv.org/abs/2005.11401) (Retrieval-Augmented Generation) is a technique for supplying a model with relevant information at query time. The original 2020 paper used dense retrieval, but today's systems can use keyword search, embeddings, hybrid retrieval, structured queries or a combination. A vector database is not a mandatory part of RAG.

An LLM Wiki is an approach to organising and maintaining knowledge, much of it curated before the user asks a question. RAG can retrieve pages from that wiki, just as it can retrieve the original documents.

{{< content-table >}}
caption: "When to use RAG and when to invest in an LLM Wiki"
columns: ["When I would use RAG", "When I would invest in a wiki"]
rows:
  - ["Search a large collection of brochures, FAQs, documents, tickets or logs.", "Maintain core domain facts and definitions repeatedly used by multiple agents."]
  - ["Find passages relevant to a specific question, even when that question is unusual.", "Give teams a consistent view of policy, decisions, concepts and their evidence."]
  - ["Index content that changes frequently and is impractical to curate in full.", "Review and version high-value knowledge that changes independently of the application."]
{{< /content-table >}}

For our space-travel agency, RAG could help answer an open-ended question about the history of a destination or retrieve a recent operational notice. The wiki would provide the structured, reviewed booking and safety policies and destination facts. We can also index the wiki itself for retrieval. If an operational notice contradicts a maintained policy, the system should surface the conflict, not automatically treat whichever result ranked higher as true.

There are costs on both sides. RAG requires ingestion, indexing, retrieval and repeated model processing of retrieved context. A wiki shifts some of that effort to compilation, curation and maintenance. Depending on the workload, a maintained summary can avoid repeating the same synthesis, but it creates a responsibility to keep that summary fresh. Neither replaces access control, source verification or monitoring.

The sample intentionally implements no RAG. A few local concept files are sufficient to demonstrate the architecture, and there is no reason to add a vector database for that.

## Policy in the wiki, enforcement in the backend

This is the part I care about most when designing a business agent.

Suppose a traveller books a 7,200-credit trip to Europa Thermal Spa. Under version 2026.11 of our fictional booking policy, bookings above 5,000 credits require supervisor approval.

The concierge can ask for approval. It cannot record the approval itself. The backend validates the current knowledge version, calculates the total, checks eligibility and accepts an approval only if it matches the intended operation. After a successful booking, the approval is consumed.

The tests and demo expose some interesting behaviour:

{{< content-table >}}
caption: "Booking scenarios and outcomes"
columns: ["Scenario", "Outcome"]
rows:
  - ["2,400-credit Lunar Lagoon booking", "Confirmed"]
  - ["Titan Ice Caves trip with an underage traveller or missing medical clearance", "Denied"]
  - ["7,200-credit Europa booking under policy 2026.11", "Requires supervisor approval"]
  - ["Attempt to reuse the same approval for a second booking", "Rejected; no second booking"]
  - ["Missing, stale or malformed policy", "Fails closed"]
  - ["Same Europa booking under reviewed policy 2026.12, threshold raised to 10,000 credits", "Confirmed without supervisor approval"]
{{< /content-table >}}

The last example is particularly useful. The demo publishes a revised policy in a temporary copy of the knowledge bundle. It changes the threshold, updates the version and review metadata, and records the change in the log. The same booking procedure now produces a different result. Neither the skill nor the backend code is changed.

One caveat: the machine-readable policy fields are the inputs to our deterministic backend checks. In a production application I would use an authorised policy publishing pipeline, a validated immutable policy artifact or policy service, authenticated identities, scoped tools, transactional single-use approvals and audit records. Letting an LLM write YAML with a `human:` verification label is not a substitute for those controls.

The sample shows the boundary with an in-memory service and simulated identities. It deliberately does not pretend to be production-ready security infrastructure.

## Try it yourself

The [sample repository](https://github.com/teddymacn/agent-knowledge-sample) includes the application, knowledge bundle, instructions, skills, a diagram and documentation. It is MIT-licensed, contains fictional data only, and the demo uses Python's standard library. The concierge is a deterministic, scripted stand-in for an LLM, so you don't need an API key, paid model or cloud account.

{{< embed src="/embeds/space-adventures-concierge.html" title="Try the Space Adventures concierge" caption="Interactive offline demo (no LLM or network calls): choose a destination, switch the booking policy, and watch the instructions, skill, wiki and backend enforcement in action." height="880" >}}

From the repository root:

```bash
python3 space-adventures/demo.py
python3 -m unittest discover -s space-adventures/tests
```

The demo prints the actual instructions, skill, policy concept and backend operations involved in each scenario. At the independently reviewed revision [dc93dee](https://github.com/teddymacn/agent-knowledge-sample/tree/dc93dee39d333b89679d4756677ff5f48a0038e4), all 146 unittest tests passed on Python 3.12, including the approval-replay regression. This validates the sample's behaviour, not LLM accuracy, retrieval performance or cost savings.

## My rule of thumb

When I add a new piece of knowledge to an agentic system, I ask a few questions.

- Does it describe the agent's role? Put it in that agent's instructions.
- Is it about working on one repository? Put it in AGENTS.md or a linked project document.
- Is it a reusable procedure? Make it a skill.
- Is it a fact that several agents need and that might evolve separately from the code? Give it a maintained knowledge home.
- Is it a rule that must never be violated? Enforce it outside the model.

I find this separation much more useful than deciding which new knowledge format or agent framework to adopt first. It makes the source of truth easier to find, lets people change the things they actually own, and prevents the same information from growing independently inside every agent.

The number of agents is ultimately less important than how well we manage what they know, what they can do, and who can change either.

## References

- [AGENTS.md](https://agents.md/)
- [Agent Skills specification](https://agentskills.io/specification)
- [Andrej Karpathy: LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)
- [Google Cloud: How the Open Knowledge Format can improve data sharing (v0.1)](https://cloud.google.com/blog/products/data-analytics/how-the-open-knowledge-format-can-improve-data-sharing)
- [Google Cloud: OKF v0.2 adds trust signals](https://cloud.google.com/blog/products/data-analytics/okf-v0-2-adds-trust-signals)
- [Google Cloud: Introducing OKF v0.3](https://cloud.google.com/blog/products/data-analytics/introducing-okf-v0-3)
- [Open Knowledge Format specification](https://github.com/open-knowledge-format/open-knowledge-format/blob/main/SPEC.md)
- [Joe Karlsson: Can Open Knowledge Format make Claude Code more accurate and cheaper? I tested it](https://www.joekarlsson.com/blog/claude-md-open-knowledge-format/)
- [Kumar Abhinav: OKF versus RAG evaluation (preprint)](https://ssrn.com/abstract=7227678)
- [Lewis et al.: Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (2020)](https://arxiv.org/abs/2005.11401)
- [AWS Strands Agents hands-on workshop](https://github.com/aws-samples/sample-strands-agents-hands-on-workshop), inspiration for the public sample's separation of runtime skills and enforcement.
- [Teddy's Space Adventures: agent knowledge sample](https://github.com/teddymacn/agent-knowledge-sample)
