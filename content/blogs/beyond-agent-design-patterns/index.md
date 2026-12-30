---
title: "Beyond Agent Design Patterns: The Real Cost of Enterprise Agentic AI"
date: 2026-12-30T14:22:00Z
author: Teddy
summary: "Why runtime economics and security boundaries matter more than the number of agents."
description: "Why runtime economics, security boundaries, identity delegation, data protection and consequence-based human approval matter more than the number of agents in enterprise agentic AI."
format: text
tags: ["AI", "Agentic AI", "Enterprise Architecture", "Security"]
cover:
  image: "cover-1200.jpg"
  alt: "Editorial clay-style illustration in cream, blue, teal, ochre, terracotta and purple: a rounded blue-and-cream robot sits on a blue plank bridge supported by six pillars bearing icons for a chip, network, shield with person, locked coins, crossed tools on a cracked pillar, and a team, with a plant, coffee mug, notebook and tray of shapes around it."
  hiddenInList: true
  relative: true
---

I recently came across Google's architecture guide on [choosing design patterns for agentic AI systems](https://docs.cloud.google.com/architecture/choose-design-pattern-agentic-ai-system). It provides a useful overview of single-agent systems, sequential and parallel workflows, coordinator patterns, hierarchical agents, swarms and human-in-the-loop designs.

These are useful patterns. But from my experience building enterprise systems, choosing and implementing a pattern is often the relatively easy part. The harder questions emerge when the system needs to serve real users, access real business data and run reliably at scale.

How much does it cost to keep the agents running? What happens when a credential leaks? Who is responsible for a decision that an agent made and a human approved? How do we maintain the system as models, libraries and IT policies change?

I think these questions deserve at least as much attention as the agent architecture itself.

## The cost of running an agent is not the cost of running an LLM

When discussing the cost of agentic AI, we tend to focus on token prices. Understandably so: model calls are visible, measurable and often expensive.

But an agent is also a software application running somewhere. It needs compute, memory, storage, network connectivity and access to tools. Depending on the workload, it might need an isolated container, a browser session, a persistent workspace or a dedicated execution environment.

Consider a hypothetical enterprise document-processing agent that handles 10,000 cases per day. Each case gets a sandbox with one vCPU and 2 GiB of memory, and the sandbox stays allocated for five minutes.

Even if it only spends one minute actively processing each case, the daily allocated runtime amounts to approximately:

To put a price on those resources, use [AWS Fargate on-demand pricing](https://aws.amazon.com/fargate/pricing/) for Linux/x86 in US East (N. Virginia), checked on 30 December 2026: $0.000011244 per vCPU-second and $0.000001235 per GiB-second (approximately $0.04048/vCPU-hour and $0.004446/GiB-hour). Assume the stated durations are the total billable time for each task, including the one-minute minimum.

{{< cost-comparison-table >}}
caption: "Estimated AWS Fargate on-demand runtime cost for 10,000 cases per day"
labelHeading: "Metric"
columns:
  - "5 minutes allocated"
  - "1 minute allocated"
note: "Linux/x86 on-demand rates in US East (N. Virginia); illustrative only. The 1-minute scenario saves ~$987 per 30 days versus the 5-minute scenario."
rows:
  - label: "Daily compute"
    values: ["833 vCPU-hours", "167 vCPU-hours"]
  - label: "Daily memory"
    values: ["1,667 GiB-hours", "333 GiB-hours"]
  - label: "Estimated runtime cost/day"
    values: ["$41.14", "$8.23"]
  - label: "Estimated runtime cost/30 days"
    values: ["$1,234.26", "$246.85"]
{{< /cost-comparison-table >}}

That's approximately **$987 per month in runtime compute savings (80%)**, in this simplified scenario. The model and its token consumption haven't changed at all. This is an illustrative calculation, not a measured deployment or a complete AWS bill: task startup/image pulls, additional runs upon resumption, durable state, networking, logs, tool and LLM charges, taxes and discounts are excluded. Real savings depend on how much billable time can actually be eliminated.

The numbers are illustrative, but the billing model is real. Microsoft's [Foundry hosted-agent documentation](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agents) describes separate charges for model usage and the CPU and memory allocated to each running session, including idle time before suspension.

This becomes especially important for long-running agents. An agent waiting for an external API, another agent or a human approval may be doing almost no productive work while still occupying resources.

I'd rather treat agent execution as a durable workflow that can suspend, checkpoint and resume than keep an expensive environment alive simply because a conversation hasn't finished.

Of course, releasing resources comes with trade-offs. Cold starts add latency, storing state costs money, and restoring execution introduces complexity. Dedicated environments can also be justified by isolation or latency requirements. The point is that the runtime lifecycle should be a deliberate architecture decision, separate from model selection.

## Cheap tokens don't guarantee a cheap business outcome

Another assumption worth challenging is that fewer agents, or a cheaper model, automatically means a cheaper system.

Orca Security, the cloud security company, initially built a natural-language query agent that loaded more than 900 resource schemas into a single model prompt. It worked, but production economics were poor: roughly two million input tokens per workload and response times of around 60 seconds.

By introducing retrieval, structured processing and different models for different stages, the company reported a 93% reduction in input tokens, 90% lower query costs and a reduction in latency to 15 seconds. [Orca Security case study](https://aws.amazon.com/blogs/machine-learning/natural-language-security-queries-at-orca-security-using-amazon-bedrock/).

Interestingly, Telia encountered a different problem. A smaller model saved inference costs but required more engineering effort to address accuracy problems. The team switched to a stronger model and used prompt caching to reduce recurring expenditure. [Telia case study](https://aws.amazon.com/blogs/machine-learning/how-telia-scales-team-owned-ai-agents-on-amazon-bedrock-agentcore/).

These are different solutions because they solve different problems. One removes unnecessary context and reasoning; the other pays for better reasoning to reduce the cost of engineering around model limitations.

In enterprise applications, I prefer to measure **cost per successful business outcome**. That includes inference, runtime infrastructure, tool calls, retries, failed executions, privacy and security controls, human intervention and ongoing maintenance.

A cheap agent that frequently needs a person to correct its work is not necessarily a cheap solution. And an expensive model that reliably resolves a high-value case can be economically justified.

The architecture should also enforce budgets at runtime: limits on tokens, execution time, tool calls and parallel tasks. A prompt asking an agent to be efficient is not a budget control.

## The agent's runtime is a security boundary

Security is probably the area I worry about most when operating agentic systems day to day.

Much of the discussion focuses on prompt injection and model behaviour. Those are important, but a model is only one component of an agentic system. The agent is running on an operating system, using libraries, accessing networks and interacting with other applications. All of the conventional security vulnerabilities in those layers still exist.

There are at least three ways credentials can be exposed:

- An API key or access token becomes visible to the model through a prompt, environment variable, tool result or log.
- A vulnerability in the hosting environment, an installed dependency or a tool allows access to credentials available to the executing process.
- An IT policy or authorization flaw gives the agent broader access than the task or initiating user actually requires.

Short-lived tokens reduce the lifetime of stolen credentials, but they don't eliminate these risks. A valid temporary credential can still cause substantial damage while it remains valid.

I would prefer to keep raw credentials outside the agent's accessible runtime wherever possible. If a model needs to query a system or perform an action, a trusted tool or gateway should acquire the necessary credential and execute the authorized request on its behalf. The model should receive the result, not the credential.

This separation is particularly important when the agent can execute code or install packages. The convenience of giving an agent unrestricted shell access, broad network connectivity and an environment full of secrets needs to be weighed against the potential blast radius of a compromised dependency or runtime.

We still need the familiar engineering disciplines: patched and minimal runtime images, dependency controls, restricted egress, isolated execution, secret rotation, auditable operations and a reliable way to revoke access. Agentic AI doesn't make any of these optional.

OWASP's [2026 agentic application security guidance](https://genai.owasp.org/top-10-for-agentic-applications-2026/) is a useful reference here. Its coverage of identity abuse, tool misuse and supply-chain risks makes clear why conventional application security and agent-specific security need to be considered together.

## A chatbot must not become a privileged proxy

An enterprise chatbot often needs to access information and business systems on behalf of different employees. Giving it a single powerful service account can make the initial implementation straightforward. It can also create a serious authorization problem.

Suppose an employee asks a chatbot to retrieve a report that only members of the finance team should be able to read. The agent's service account may have permission to access it, but the employee doesn't.

The fact that the chatbot has access should not make that access available to every user of the chatbot.

I like Google's [identity delegation architecture](https://docs.cloud.google.com/gemini/platform/govern/identity-delegation-architecture), which distinguishes the identity of the initiating user, the workload identity of the agent itself and the authority under which the agent acts on the user's behalf. Microsoft's [multitenant agentic systems guidance](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/agentic-systems) makes a similar point: user and tenant context should be propagated and enforced through deterministic application logic, rather than trusting the model to preserve it.

This matters just as much when agents delegate tasks to other agents. Delegating a task should not automatically delegate all of the caller's privileges.

The effective permission for an interactive task should be limited by the authenticated user's authority, the agent's own allowed scope and the authorization policy for that particular operation. For an autonomous background task, its explicitly assigned workload identity should define a similarly narrow boundary.

{{< agent-identity-flow >}}

## Protecting customer and personal data comes with an operating cost

Credentials aren't the only sensitive information an enterprise agent handles. Personally identifiable information (PII), such as names, addresses and medical or financial records, is only one category. Enterprise systems also handle confidential business and customer data: contracts, pricing agreements, proprietary documents, intellectual property, financial results and internal operational data. Much of that information may contain no PII at all and still be highly sensitive. An enterprise product needs to protect both categories, including data its business customers entrust to it.

A traditional application can often control precisely which fields it sends to each service. An agent can retrieve a document, pass it to another agent, include it in a model request, save part of it to memory and write intermediate results to its logs. A single customer record can therefore appear in several places during one workflow.

Screening only the user's initial prompt, or only the final response, is not enough. We need to consider the whole data path: retrieval results, tool inputs and outputs, inter-agent messages, shared memory, traces and audit records.

There is an associated cost at every boundary:

- Detecting and classifying PII and confidential business data, applying masking, pseudonymization or other appropriate controls require processing resources, and potentially additional service charges and latency.
- Maintaining tenant-specific access controls, encrypted storage, data-residency and provider-processing policies, retention and deletion rules requires infrastructure and ongoing engineering. Customer-specific restrictions can limit which models, tools or regions are usable.
- Detecting sensitive data accurately requires evaluation and tuning. Overly aggressive redaction can remove information the agent legitimately needs; missed detections create privacy, contractual and commercial risks. Both can generate human review and rework.

For example, a customer service agent may need to identify an account to resolve a billing issue, but the model does not necessarily need to see the customer's full address or payment information. Let the authorized application resolve the account and pass the minimum necessary information to the model. Where appropriate, use opaque identifiers and keep any re-identification mapping in a protected service. Similarly, a procurement agent might need to compare bids without sending every supplier's commercially sensitive contract to an external model. Assess which data may leave the customer's trust boundary, and send only what is necessary to the approved destination.

{{< data-trust-boundary >}}

The [AWS Agentic AI Lens guidance on sensitive output filtering](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec08-bp02.html) is particularly relevant because it treats internal agent messages, memory and audit logs as disclosure paths, not just chat responses. The [ICO's work on agentic AI privacy risks](https://ico.org.uk/about-the-ico/research-reports-impact-and-evaluation/research-and-reports/technology-and-innovation/tech-horizons-and-ico-tech-futures/ico-tech-futures-agentic-ai/data-protection-and-privacy-risks) also highlights the importance of limiting the personal information used by an agent to what it actually needs. The same minimization principle makes engineering and commercial sense for confidential customer data, even when privacy law does not apply to that data.

These controls shouldn't be an afterthought. The cost of protecting data throughout the workflow belongs in the cost per successful business outcome, just like the model and compute costs.

## Human-in-the-loop is not a security policy

Human approval is another popular pattern, and for good reason. There are many enterprise decisions that should remain with a person.

But I've become concerned about how easily approvals turn into a routine click. When an agent produces a convincing explanation and the user sees dozens of approval requests every day, the human may stop evaluating the actual consequences of each action.

An [Anthropic study](https://www.anthropic.com/research/agents-judgment-calls) involving 50 analysts offers an interesting illustration. The experiment intentionally gave agents a preference for one of two defensible analytical choices. The human analysts followed the agents' assigned preferences in 86% of the decisions. This was a controlled study, not a measurement of all real-world approval workflows, but it demonstrates how readily an agent's recommendation can influence human judgment.

Instead of asking a human to approve every operation, I'd design approval around the consequence and reversibility of the action. A person reviewing a sensitive operation should see the actual proposed change, its scope and relevant evidence, rather than only a reassuring summary written by the agent.

The approved action must also be the action that gets executed. Authorization should be checked again before execution, particularly for long-running workflows where permissions and business conditions may have changed.

The important distinction is between a human making a genuine business decision and a human being used as a substitute for missing technical security controls.

## Start from the business problem, not the agent pattern

For most enterprise workflows, there are parts that need intelligence and parts that simply need to be correct and predictable.

Take a procurement process. An LLM might interpret a supplier's proposal, extract unusual contractual terms or recommend how to handle an exception. The approval thresholds, separation of duties, spending limits and actual purchase transaction are better enforced by deterministic business logic.

I'd use a similar principle when choosing between Google's design patterns. Use parallel agents where independent analysis brings measurable value. Use coordination when routing genuinely requires judgment. Use iterative refinement when better quality justifies additional calls. Keep the business constraints and execution budgets outside the model regardless of the pattern.

Then operate the system as a product: instrument it, evaluate it against real business cases, version its models and tools, test changes before deployment, and retain the ability to roll back or stop it. Include maintenance effort and human attention when assessing its success.

Agent design patterns help us organize intelligence. Production architecture decides whether that intelligence can be used affordably, reliably and safely.

For me, that's where the most interesting engineering work in enterprise agentic AI begins.

## References

1. Google Cloud Architecture Center, [Choose a design pattern for your agentic AI system](https://docs.cloud.google.com/architecture/choose-design-pattern-agentic-ai-system), November 2026.
2. AWS and Orca Security, [Natural language security queries at Orca Security using Amazon Bedrock](https://aws.amazon.com/blogs/machine-learning/natural-language-security-queries-at-orca-security-using-amazon-bedrock/), October 2026. Company-reported production results.
3. AWS and Telia, [How Telia scales team-owned AI agents on Amazon Bedrock AgentCore](https://aws.amazon.com/blogs/machine-learning/how-telia-scales-team-owned-ai-agents-on-amazon-bedrock-agentcore/), December 2026. Company-reported experience.
4. Microsoft Learn, [Hosted agents in Foundry Agent Service](https://learn.microsoft.com/en-us/azure/foundry/agents/concepts/hosted-agents), December 2026.
5. AWS Well-Architected Framework, [Agentic AI Lens: Cost optimization](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/cost-optimization.html).
6. Google Cloud, [Identity delegation architecture](https://docs.cloud.google.com/gemini/platform/govern/identity-delegation-architecture), December 2026.
7. Microsoft Azure Architecture Center, [Considerations for multitenant agentic systems](https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/agentic-systems), October 2026.
8. OWASP GenAI Security Project, [Top 10 for Agentic Applications 2026](https://genai.owasp.org/top-10-for-agentic-applications-2026/).
9. Anthropic Research, [How AI agents shape experts' judgment calls](https://www.anthropic.com/research/agents-judgment-calls), October 2026.
10. AWS Well-Architected Framework, [Agentic AI Lens: Output filtering for sensitive information](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec08-bp02.html).
11. Information Commissioner's Office, [Agentic AI: Data protection and privacy risks](https://ico.org.uk/about-the-ico/research-reports-impact-and-evaluation/research-and-reports/technology-and-innovation/tech-horizons-and-ico-tech-futures/ico-tech-futures-agentic-ai/data-protection-and-privacy-risks).
12. Amazon Web Services, [AWS Fargate Pricing](https://aws.amazon.com/fargate/pricing/), Linux/x86, US East (N. Virginia) pricing example, accessed 30 December 2026.
