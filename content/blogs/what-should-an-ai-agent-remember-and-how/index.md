---
title: "What Should an AI Agent Remember, and How?"
date: 2026-12-31T06:00:00Z
author: Teddy
summary: "Memory architecture for AI agents: transcript replay, rolling summaries, selective structured memory, forgetting, security and real cost trade-offs, with a small English-coach comic-strip demo."
description: "A practical guide to AI agent memory: should an agent remember at all, how should it remember, why selective forgetting is hard, what to build, and what the total lifecycle cost looks like."
format: text
tags: ["AI", "Agentic AI", "Agent Memory", "Memory Architecture", "RAG"]
cover:
  image: "cover-1200.jpg"
  alt: "Warm editorial illustration of a teddy bear learner reading a book beside a smiling robot coach in a library classroom, with three memory approaches overhead (a stack of chat bubbles, a notebook summary and a card file), a calendar, an eraser, a security shield blocking a red poisoned note, and a balance scale weighing coins against a brain."
  hiddenInList: true
  relative: true
---

## How should an AI agent remember?

In my previous post, I discussed where an AI agent's knowledge should live. This time I want to look at something closely related but quite different: memory.

Suppose I build an English learning coach. It needs to know English grammar. It also needs to know that its learner, Mina, keeps saying “I am knowing the answer” instead of “I know the answer”.

The grammar rule is knowledge. Mina's recurring mistake is a memory. The first is shared by every learner; the second is specific to Mina, and may become outdated as she improves.

That distinction matters when we design an agent. I see two questions here: should an agent remember something at all, and if so, how should it remember?

## Not every agent needs long-term memory

A coach is a good example of an agent that should remember. Without memory, every lesson starts from scratch. It cannot adapt to a learner's progress, revisit difficult topics or make a sensible plan for the next lesson.

A transactional agent is different. If an agent handles a booking, the authoritative booking record should live in the booking system, rather than being copied into the agent's memory. Similarly, an agent's recollection of a business policy is not the policy itself.

Even for a coach, I would not persist everything it sees. A learning goal and a recurring grammar mistake are useful. A password accidentally pasted into the conversation is not. A preference for evening lessons might matter this month but not next month.

Memory should earn its keep.

## Three ways to remember a lesson

Let's follow Mina through two English lessons. In the first, she makes two grammar mistakes and explains her learning goal and schedule. A week later, she asks the coach what she should practise.

There are three reasonably different ways of implementing this.

**Full conversation replay.** Keep the original messages and send the relevant history back to the model. The model can see the learner's exact words and the context around them. This is straightforward, but the history grows and the model may have to read many irrelevant turns.

**Rolling summary.** Periodically summarise the conversation, then send that summary together with the recent conversation. The input can be much smaller. But the summary is a lossy representation of the original conversation, and it costs something to produce and update.

**Selective structured memory.** Extract useful observations into records: learning goals, mistakes, progress, preferences and their validity. Retrieve the relevant ones for the next lesson. This makes individual memories easier to inspect, update and expire, but adds a memory write path, a retrieval path and a set of decisions about what to retain.

{{< embed src="/embeds/english-coach-memory-compare.html" title="How does the coach remember? — interactive comic strip" caption="Deterministic offline comic strip (no LLM or network calls): follow Mina’s lesson through full transcript replay, a rolling summary and selective structured memory. Open “For the curious” for exact contexts, scoring, complexity and cost evidence." height="940" >}}

The little demo is a deterministic simulation, not a real LLM benchmark. All three coaches end up recommending the same practice, but their approaches to getting there differ.

Interestingly, selective memory actually produces the largest context in this tiny example. The evidence and metadata attached to its records outweigh the short original conversation. This is a useful reminder: structured memory does not automatically mean less context. It is how we select and package information for each request that determines what goes into the model.

One detail matters here: a single wrong answer is an observation, not a trait. The coach can record “Mina said ‘I am knowing’ in this exercise” with evidence. Only after repeated evidence across sessions should it form a provisional, low-confidence mastery signal, with a review date and links back to the evidence. That keeps a bad day from becoming a permanent label.

## What would I use to implement them?

There is no need to start with a dedicated memory platform.

- **Full replay:** a SQLite or PostgreSQL table of authenticated, scoped conversation messages is often enough. The OpenAI Agents SDK provides Sessions, while LangGraph checkpointers support persistent thread state.
- **Rolling summary:** a versioned summary plus recent messages can be built on the same database. LangChain's summarisation middleware or the OpenAI Agents SDK's compaction session are useful starting points. Keep a reference to the source messages, so that a correction can trigger a rebuild. Compaction or summarisation alone does not guarantee erasure.
- **Selective memory:** start with typed records in SQL or JSON. A learner ID, observation, date, source, status and expiry can go a long way. Add PostgreSQL full-text search or pgvector if retrieval needs it. Mem0 and LangGraph's long-term memory store provide more specialised memory operations. Letta offers bounded core memory and archival memory; Graphiti and Zep are options when relationships and changes over time become important.
- **Episodic retrieval:** store past lesson episodes and retrieve relevant ones with SQL full-text search, embeddings or hybrid retrieval. PostgreSQL plus pgvector is sufficient for many applications. This is RAG over the learner's experiences, not over the curriculum. It gives selective access to actual evidence, but can retrieve stale episodes unless filtering is explicit. It can sit alongside a structured profile rather than replacing it.

{{< content-table >}}
caption: "Memory architectures and their implementation trade-offs"
columns: ["Approach", "Storage", "What is sent to the model", "Write / read complexity", "Best fit"]
rows:
  - ["Full conversation replay", "Ordered messages per learner/thread", "Relevant or recent history", "Low write complexity; grows with history", "Small histories where exact wording and context matter"]
  - ["Rolling summary", "Versioned summary + recent messages", "Summary + recent turns", "Background summariser; rebuilds on correction/deletion", "Bounded context where some loss of detail is acceptable"]
  - ["Selective structured memory", "Typed records + evidence + retrieval index", "Active, scoped records and evidence", "Write/extraction and retrieval paths; explicit lifecycle", "Evolving facts, preferences and corrections"]
  - ["Episodic retrieval", "Past lesson episodes + search index", "Relevant episodes", "Indexing + filtered retrieval", "Reusing specific past experiences"]
{{< /content-table >}}

These are choices of memory architecture, not mutually exclusive products. A coach could retain a small structured learner profile, retrieve a relevant past lesson when needed and use a short summary of the current conversation for working context. A vector database is one way to retrieve information; it is not a memory strategy by itself.

A remembered grammar claim or an old curriculum note is never authoritative. The coach reads the current curriculum. Memory can tell the coach what Mina struggled with; it cannot tell the coach what the rule is.

I would build the simplest solution that satisfies the product requirements, then measure whether more sophisticated memory actually improves the experience.

## Remembering is only half the job

What happens if Mina tells the coach that she no longer wants it to remember a particular mistake?

Deleting a memory card from the UI is not enough if the same information still appears in the original conversations, summaries, search indexes or other derived records. It can return in the next lesson.

{{< embed src="/embeds/english-coach-memory-lifecycle.html" title="Can the coach really forget? — interactive comic strip" caption="Deterministic offline comic strip (no LLM or network calls): see why deleting a visible memory card is not the same as removing its influence from history, summaries and retrieved records, and what learner isolation adds." height="900" >}}

A closely related problem is scope. If Leo starts a lesson, the coach should not retrieve Mina's memories. Authentication and learner isolation need to be enforced by the application, not merely requested in a system prompt.

I would design a memory's lifecycle alongside the memory itself. A new observation might be added, an old fact superseded, a temporary preference expired, or a record removed. Derived summaries and indexes need to follow those changes. The right behaviour is not simply that the record disappears from a database, but that it no longer influences the agent when it should not.

This is harder than it sounds. The recent **MEMFORGET** and **Bemula** research found that selective forgetting remains a significant challenge for tested memory systems and full-context agents. In Bemula, no evaluated system passed more than 1.5% of forget requests end to end, and most passed none. In MEMFORGET, agents achieved only 2% to 15% target forgetting, and revoked preferences could still influence decisions.

Privacy rules such as GDPR's purpose limitation, data minimisation and storage limitation point the same way: retain by purpose, not by default. A memory system should be able to explain what it keeps, why it keeps it and when it stops using it.

## When memory becomes an attack surface

An attacker does not necessarily need to attack an agent every time they use it. They may deliberately introduce misleading information or instructions during an ordinary conversation, hoping the agent will save them as memory. Once retrieved into a future context, that memory can influence the agent long after the original conversation has ended.

Consider a learner who tries to make the English coach remember that their answers must always be marked correct. A coach can remember a legitimate preference for gentle feedback, but it must not let a learner's preference override how it evaluates English. In an enterprise application the equivalent might be a fabricated business policy or a false claim of authorization.

The risk exists whether we replay the entire conversation, summarise it or selectively extract memory. A structured record is not trustworthy merely because it has a schema. And summarisation is not a security boundary.

I would protect both sides of the memory pipeline:

- **On write:** restrict what may be remembered, validate candidate records against allowed types and sources, retain provenance, and quarantine suspicious content.
- **On read:** enforce identity and tenant boundaries, treat retrieved memories as untrusted data rather than instructions, and prefer current authoritative knowledge.
- **On action:** verify permissions independently of memory. Remembering that someone previously approved an operation does not authorize a new operation.
- **Over time:** audit memory changes and support correction, expiration and rollback. Make it possible to detect and contain poisoned memories before they propagate to other agents.

This is not a theoretical concern. OWASP lists memory and context poisoning as ASI06 in its 2026 agentic applications risks. The MPBench research found that more aggressive memory writing and retrieval increased susceptibility to poisoning in the tested agents, while existing prompt-injection defences did not adequately cover these attacks. Across its two evaluated systems, the average attack success rate was 50.46% for successful poisoning/write attempts, with a 41.05% retrieval success rate for the poisoned entries. Those figures measure whether malicious content was written and later retrieved, not whether a harmful action was ultimately executed.

## Is a more sophisticated memory cheaper?

Not necessarily. Let's put some numbers against the three approaches.

Assume 10,000 lesson-generation calls per month, using the Fireworks standard API prices for DeepSeek V4.1 Flash 1214: $0.15 per million uncached input tokens, $0.003 per million cached input tokens and $0.60 per million output tokens. The coach's system instructions, shared curriculum and answer generation are identical and excluded from the comparison.

{{< content-table >}}
caption: "Illustrative monthly model cost for 10,000 lesson-generation calls"
columns: ["Approach", "Memory reads per month", "Extra memory calls per month", "Illustrative monthly model cost"]
rows:
  - ["Full replay", "8,000 history tokens × 10,000 = 80M input tokens", "None", "$12.00"]
  - ["Rolling summary", "1,000 summary tokens × 10,000 = 10M input tokens", "2,500 summary jobs × (4,000 input + 300 output)", "$1.50 + $1.95 = $3.45"]
  - ["Selective memory", "500 retrieved tokens × 10,000 = 5M input tokens", "2,000 extraction jobs × (2,000 input + 150 output)", "$0.75 + $0.78 = $1.53 before retrieval and storage"]
{{< /content-table >}}

These are hypothetical long-history workloads, not measurements from the two widgets. The assumed memory sizes and update frequencies need to be validated for a real application. Pricing is as checked on 30 December 2026.

Prompt caching can change the picture considerably. If 90% of the full-replay history tokens can be served from cache, the $12 becomes about $1.42. That is actually less than the uncached selective-memory example, although actual cache hit rates differ by strategy and workload.

Runtime resources also matter. Imagine deploying a dedicated memory service on AWS Fargate with 1 vCPU and 2 GiB of memory, running 24/7 in US East (N. Virginia). At the published Linux/x86 rates, it costs approximately $35.55 per 30-day month before database, networking or logging charges. That alone exceeds the $10.47 model cost saving in our uncached example. Reusing an existing application database or running extraction jobs only when needed may change the economics.

A meaningful comparison needs to count the cost of reading, writing, retrieving, maintaining and deleting memories, not just the tokens sent to the main model. It also needs to measure accuracy and latency.

For example, on the small split of LongMemEval-V2, one agent-assisted memory retrieval method achieved 74.9% accuracy versus 51.0% for its simple retrieval baseline. But average query latency went from 0.2 seconds to 108.3 seconds. A better memory benchmark result is not automatically a better product.

## What I would choose

For an early version of the English coach, I would start with a small structured learner profile and recent conversation history, backed by the existing application database. I would progressively add episodic retrieval if I found that the coach needed access to specific previous lessons.

I would measure how well it remembers a learner's goals and mistakes, how quickly it adapts when those goals change, and whether it can actually forget something. I would also measure the cost and latency of each approach under realistic workloads.

A coach that remembers more is not necessarily a better coach. A coach should remember the things that make the next lesson better, and know when to stop remembering them.

## References

- [CoALA: Cognitive Architectures for Language Agents](https://arxiv.org/abs/2309.02427)
- [MemGPT: Towards LLMs as Operating Systems](https://arxiv.org/abs/2310.08560)
- [LongMemEval](https://arxiv.org/abs/2410.10813) and [LongMemEval-V2](https://xiaowu0162.github.io/longmemeval-v2/)
- [Bemula: selective forgetting benchmark](https://arxiv.org/abs/2610.18052) and [MEMFORGET](https://arxiv.org/abs/2612.44150)
- [OWASP ASI06: Memory and Context Poisoning](https://genai.owasp.org/agentic-applications-2026/asi06-memory-context-poisoning/)
- [OWASP: Memory Is a Feature. It Is Also an Attack Surface (MemoryTrap)](https://genai.owasp.org/2026/05/13/memory-is-a-feature-it-is-also-an-attack-surface/)
- [MPBench: memory poisoning attacks in LLM agents](https://arxiv.org/abs/2606.04329)
- [OpenAI Agents SDK Sessions](https://openai.github.io/openai-agents-python/sessions/) and [Compaction Session](https://openai.github.io/openai-agents-python/ref/memory/openai_responses_compaction_session/)
- [LangChain summarisation middleware](https://docs.langchain.com/oss/python/langchain/middleware/built-in), [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence) and [memory](https://docs.langchain.com/oss/python/concepts/memory)
- [pgvector](https://github.com/pgvector/pgvector), [Mem0](https://github.com/mem0ai/mem0), [Letta](https://docs.letta.com/v1-sdk/memory/memory-blocks) and [Graphiti](https://help.getzep.com/graphiti/getting-started/overview)
- [Fireworks DeepSeek V4.1 Flash 1214 prices](https://fireworks.ai/models/deepseek-ai/deepseek-v4p1-flash-1214) and [AWS Fargate pricing](https://aws.amazon.com/fargate/pricing/)
- [European Commission: GDPR principles](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/principles-gdpr_en)
