# When more than one agent helps

A guide written around this repository: what the common arrangements are, which one is used here, and why the others are not.

## The question to ask first

An extra agent adds tokens, a new way to fail, and a hand-off where context gets lost. It pays for itself in three cases:

1. **Parts are independent**, so they can run side by side.
2. **One context must not see another**, for example a reviewer that would be swayed by the author's reasoning.
3. **Permissions differ**, for example one part may press "Pay" and the other may not.

"It feels like a different role" is not on the list. A step that code can do should not be an agent at all.

A [study of 180 configurations](https://arxiv.org/abs/2512.08296) (Google and MIT, December 2025) puts numbers on this. On a finance task that splits cleanly, central coordination scored 80.9% higher than one agent. On sequential planning, every multi-agent setup did 39 to 70% worse. Agents working independently amplified errors 17.2 times, against 4.4 times with a coordinator that checked their work.

Browsing one journey is sequential: each step depends on the page the last one left. So one journey gets one agent.

## Nine arrangements, for this problem

| Arrangement | In one line | Here |
|---|---|---|
| Single loop | One model, tools, until done | **Used** for each journey |
| Prompt chain | Fixed steps, each feeding the next | **Used**: explore, prove, review |
| Router | A classifier picks who handles it | Used without a model: the provider and task mode decide in code |
| Parallel, independent | Same task or slices of it, merged after | **Used**: personas |
| Orchestrator and workers | A model splits work and hands it out | No. The user names the journey, so there is nothing to split that code can't |
| Generator and critic | One makes, one judges, possibly in a loop | **Used once, no loop**: the reviewer judges, and can't ask for a rewrite |
| Hierarchy | Managers of managers | No. Nothing here is that large |
| Debate or vote | Several answer, then argue or count | No. Replaying the steps settles facts better than a vote does |
| Shared blackboard | Agents read and write a common state | No. One tester's false alarm would become everyone's |

## What runs here

```mermaid
flowchart LR
  J[Journey] --> N[Newcomer]
  J --> E[Editor]
  J --> K[Breaker]
  N --> PN[Repeat twice: code]
  E --> PE[Repeat twice: code]
  K --> PK[Repeat twice: code]
  PN & PE & PK --> R[Reviewer: model, one call per bug]
  R --> S[Shorten: code]
  S --> M[Merge and export: code]
```

Only the testers and the reviewer are models. The independent testers would multiply errors, as in the study, if their reports were simply added up. What keeps that in check is that none of their output is trusted: each report has to happen again in front of code.

**Personas say what to do, not who to be.** "You are a busy parent" changes the tone of a report. "Change your mind: go back, edit, remove one of several things" changes which pages and states get visited, and so which bugs can be met.

**The honest baseline** for three personas is not one tester. It is the same tester run three times, for the same money. `bench/bugs/run.ts` measures both.

**The result: a draw.** On the two held-out products, three personas and the same tester three times each found 8 of 14 bugs, with 570k and 642k input tokens. All 18 of the personas' proven reports were right, and 16 of the other's 18, which is too little to call. So the gain comes from looking more than once, not from the roles. Personas stay the default because they cost no more and word their reports from a user's point of view, not because they were shown to be better. Details in [EVALUATIONS](EVALUATIONS.md).

## Failure modes, and where each is handled

| Failure | Handling |
|---|---|
| A tester invents a bug | Evidence is checked on the spot, then repeated in a fresh context |
| The reviewer trusts the tester | It is never shown the tester's reasoning or severity |
| Two testers file the same bug | Merged by last step, evidence and wording (`report.ts`), never by a model |
| Testers trip over each other's data | A browser context each. A shared database still needs `--reset`, and replays then run one at a time |
| One tester crashes | What it filed before still counts, and the report says it stopped early |
| Endless loops | A step limit, a refusal of the third identical batch, a time limit for each request |
| Costs run away | Shortening is capped at 16 tries or 60 seconds per bug, reviews at two per bug |

## Try it

- Add a persona: `--persona "newcomer,You only use the keyboard"`. Any text that isn't a known name becomes one.
- Take the reviewer out: call `proveFindings` with `review: false` and compare `bench/bugs/report.ts` with and without it.
- Swap in a stronger reviewer than tester: `ProveOptions.model` is separate from the tester's model.
