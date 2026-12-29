---
title: "How many AI agents do I actually need?"
date: 2026-12-29T16:34:00Z
author: Teddy
summary: "Single bot, multiple bots, or just coding threads?"
description: "Why one bot, several bots or simple coding threads are all valid starting points, and how to choose based on responsibilities, permissions, context and the real cost of finishing a task."
format: text
tags: ["AI", "Agentic Coding", "Orca"]
cover:
  image: "cover-1200.jpg"
  alt: "Editorial illustration in cream, blue, teal, ochre and coral: a hand in a navy sleeve places a yellow diamond block among blue layered-stack and teal bar-chart blocks on a branching connector line above three cards and three glowing tiles, beside a plant, coffee mug, notebook, pen, tray of colored shapes and a stack of gold tokens."
  hiddenInList: true
  relative: true
---

Having worked with AI agents across different development workflows, I have been thinking about a more fundamental question: what should an agentic development platform (ADP) actually look like?

My recent experience redesigning this blog with ChatGPT Dot and Orca is one practical example.

Some developers prefer managing coding threads in tools like T3 Code. Others use persistent bots in Orca, or a combination of Grok Bot and Grok Build. There is also the increasingly popular idea of having a team of AI agents working together.

I understand the appeal of all three. But I am not convinced that the answer is simply to have more agents. LLM tokens cost money, and my attention is limited too.

## Bots, threads, models and skills

I think it helps to separate four concepts.

- **Bot:** a persistent identity with responsibilities, memory and access to tools.
- **Thread:** the working context of a particular task.
- **Model:** the LLM doing the reasoning.
- **Skill:** reusable knowledge about how to do something.

These are independent design choices. I don't necessarily need a new bot to use a different model, or a different model to start with a clean context. And I shouldn't need to teach every agent the same project-specific knowledge.

This distinction becomes important when choosing how to organize an ADP.

## Why I still like bots

If all I want to do is fix a bug in a repository, a terminal coding agent may be perfectly sufficient. I can open a thread, select a model, work on the change and review the result.

But much of what I want from an ADP goes beyond interactive coding.

**Continuity.** I want to be able to delegate work from my phone, leave my machine at home doing the actual implementation, and come back when the result is ready. A persistent bot gives me somewhere to return to and can remember my preferences across tasks.

**Permission boundaries.** Different bots may need different access to repositories, systems and credentials. For example, an implementation bot may be allowed to create pull requests but not deploy to production. Of course, naming a bot “reviewer” does not make it a security boundary. Those permissions must be enforced outside the LLM.

**Clean context.** A new task shouldn't inherit every discussion, failed experiment and unrelated decision from previous tasks. I want a bot to retain useful knowledge while being able to delegate work to a fresh thread.

**Specialization.** Over time, a bot can develop better ways of handling its responsibilities. But I would prefer reusable skills and documented procedures to an ever-growing conversation history.

**My own attention.** I don't really want to monitor ten coding sessions. I want an orchestrator that keeps track of them, handles routine decisions and tells me when something genuinely needs my attention.

This last point is one of the main reasons I like my current Dot + Orca setup.

## One bot per role, or one bot per project?

It is tempting to copy the structure of a traditional software engineering team: architect, developer, tester, reviewer, perhaps a project manager.

But AI agents are not human employees. I can create a worker on demand in seconds. I can give it the skills of a tester or a reviewer without maintaining another permanent bot.

My current preference is to organize persistent bots around **responsibility and authority**, rather than rigid job titles or the number of projects.

For example, implementation and production operations might deserve separate bots because their permissions and responsibilities differ. An independent reviewer can be useful for high-risk changes. That doesn't mean I need a permanent reviewing bot for every repository.

Project knowledge, meanwhile, should live with the project.

I have just moved this blog's table, diagram and code-rendering guidance into repository-level Agent Skills. My Orca workers can now discover and use the relevant skill, with repository instructions as a fallback. Nova doesn't need to remember all the details of how this blog was built, and neither does its next worker.

I also use one Slack conversation per project and bot to keep communication manageable. That does not mean every implementation task has to reuse the same LLM context.

## Orca, T3 Code and Grok Bot

The recent discussions around these tools are interesting because they represent slightly different ways of working.

**T3 Code** is particularly attractive if I want to work directly with coding threads. Its portable handoffs start a fresh session with a different provider, carrying over selected conversation history rather than the original provider's full session state. It also supports subagents with different models, worktrees and even machines, as well as experimental durable workflows. [\[1\]](#references)

I can see why developers who prefer a simple, thread-oriented interface might choose it.

**Orca** gives me persistent bots as well as coding workspaces and worker threads. It also supports switching agents, although transferring context between different providers is not necessarily seamless. [\[2\]](#references) For my workflow, being able to delegate from Dot through Slack and receive results without opening a coding session is particularly useful.

**Grok Bot + Grok Build** is conceptually similar to my setup: a persistent assistant that can delegate coding tasks. The difference is that Grok Build can execute those tasks in cloud environments, giving me another option instead of maintaining my own always-on coding machine. [\[3\]](#references)

These approaches are converging. Thread-oriented tools are adding delegation and long-running workflows, while bot-oriented tools are becoming more flexible about models and execution contexts.

I've been using Orca, but I haven't benchmarked the three products against one another. I don't think there is a universal winner here.

## Do more agents actually produce better results?

Sometimes. Independent investigation, competing designs and parallel implementation of well-separated components seem like good candidates.

But there is a cost to dividing work. Every additional agent needs context, may repeat investigation already done by another agent, and eventually has to communicate its findings to somebody.

Research from Google illustrates the difference: multi-agent systems performed much better on certain parallelizable tasks but substantially worse on sequential planning tasks. [\[4\]](#references)

A recent coding-agent preprint found that parallel subagents improved hidden-test pass rates by around one to five percentage points on randomly selected repository-construction tasks, while costing up to 3.8 times as much. [\[5\]](#references) In the same experiments, asking a single agent to probe the reference implementation recovered most of the parallel-agent benefit for one tested model, and fresh sessions helped early progress in extended runs. These are specific experimental settings, not predictions for my own projects, but they reinforce the value of improving a single worker's approach before adding more workers.

There are also interesting ideas in Lauren Tan's (@poteto) pstack project. [\[6\]](#references) It distinguishes between running agents to explore alternative approaches and distributing separate pieces of work among them. It also emphasizes turning recurring mistakes into reusable verification skills and improving the environment in which agents work.

I like that idea. If an agent keeps making the same mistake, perhaps the best solution is a better test, a clearer constraint or a small deterministic tool, rather than another agent checking its output every time.

## Different brains for different work

I also want to be able to choose models according to the complexity of a task.

For the redesign of this blog, Dot was my orchestrator, while Orca workers implemented the changes using an inexpensive DeepSeek Flash model. That worked well because much of the implementation was clearly defined and could be verified.

For a particularly difficult architecture decision or an ambiguous bug, I might prefer a stronger reasoning model. I might also use a different model to independently review a consequential change.

Interestingly, another recent study on coding-agent teams found that using cheaper planning workers around a strong lead worked better than delegating implementation to cheaper workers on its particular benchmark. [\[7\]](#references) That is a useful reminder not to assume that the most expensive model must always be the architect and the cheapest model must always be the developer.

What matters is identifying where model capability actually makes a difference.

## The token problem

My first blog post described a redesign that consumed about 5% of my $8 monthly Fireworks Nexus quota, equivalent to $0.40 of the subscription allowance. But that doesn't mean I should stop caring about efficiency.

If every reviewer, planner and developer gets a copy of the same large context, I can easily multiply the cost of a task without improving its result.

There are several things I would optimize before adding more agents:

- Use a capable, inexpensive model by default and escalate when necessary.
- Start with one worker. Add independent workers only when the work justifies it.
- Keep related iterations in the same context, but start unrelated tasks with a concise brief and fresh context.
- Store reusable knowledge in skills and repository documentation. Load only what is relevant.
- Use deterministic tools for routine checks. Avoid repeating full verification during small iterations, as I did in my previous workflow improvement.
- Set a budget or stopping condition for long-running agents, especially when they are struggling to make progress.

Model switching has its own cost too. A provider may not be able to reuse another provider's cached context, so switching to a cheaper model does not always make the overall task cheaper.

Ultimately, I care about the **cost of successfully completing a task**, not simply its token count. That includes retries, verification, elapsed time and how much of my own time is required. I would also measure real subscription quota consumption, rather than relying only on published API prices.

## Where I am now

My ideal setup is beginning to take shape:

- One orchestrator as my main point of contact.
- A small number of persistent bots with clear responsibilities and permission boundaries.
- Temporary workers with task-specific context and appropriately chosen models.
- Project knowledge and skills stored in the repository.
- Human approval for sensitive or irreversible actions.

I would still use a terminal coding thread directly when that is the simplest way to get things done.

As a software engineer, I have spent years trying to reduce unnecessary coupling between systems. I think the same principle applies to AI agents. The identity of the agent, its working context, the model it uses, and the knowledge it needs shouldn't be tightly coupled.

I'm still experimenting with this. My goal isn't to build the largest AI team. It's to get more useful work done without becoming the bottleneck myself, or paying for a lot of unnecessary reasoning.

## References

Product documentation and community discussions:

1. T3 Code: [Portable handoffs](https://t3.codes/docs/portable-handoffs), [Subagents](https://t3.codes/docs/subagents), [Workflows](https://t3.codes/docs/workflows).
2. Orca: [Bots](https://orca.dev/docs/bots), [Security](https://orca.dev/docs/bots/security), [Agent switching release notes](https://orca.dev/changelog/1-4-304), [Discussion on cross-provider sessions](https://github.com/stablyai/orca/issues/46834).
3. xAI: [How Grok Bot works](https://docs.grok.com/grok-bot/how-grok-bot-works), [Grok Build cloud agents](https://docs.grok.com/build/agents-window/cloud-agent).
4. Google Research: [Towards a science of scaling agent systems](https://research.google/blog/towards-a-science-of-scaling-agent-systems-when-and-why-agent-systems-work/).
5. [Research preprint on parallel coding subagents](https://arxiv.org/abs/2611.33893), November 2026.
6. Lauren Tan (@poteto): [pstack](https://github.com/cursor/plugins/blob/main/pstack/README.md).
7. [Research preprint on model allocation in coding-agent teams](https://arxiv.org/abs/2610.17471), October 2026.
8. Community discussion: [Orca vs T3 Code](https://www.reddit.com/r/t3code/comments/1ycjf9d/anyone_here_tried_orca_what_keeps_you_on_t3_code/), [Grok Build with Claude Code](https://www.reddit.com/r/GrokBot/comments/1ypmiqj/grok_build_x_claude_code/).

My previous posts:

- [How I redesigned my blog with $0.40 of AI quota](https://teddyma.cn/blogs/how-i-redesigned-my-blog-with-0-40-ai-quota/)
- [Making my AI coding workflow faster without changing the model](https://teddyma.cn/blogs/making-my-ai-coding-workflow-faster-without-changing-the-model/)