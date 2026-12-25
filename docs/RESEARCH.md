# Research

What others have built and measured, read in December 2026, and what this project took from it. **Stated** means the source says it. **Inferred** is my reading. Numbers from vendors are theirs and were not checked.

## The problem in numbers

AI testers find real bugs and bury them in wrong ones.

| Source | What was measured | Result |
|---|---|---|
| [WebProber](https://arxiv.org/abs/2509.05197) | An agent on 120 academic websites | 29 usability issues found; 85% of the reported bugs were false positives |
| [WebTestBench](https://arxiv.org/abs/2603.25226) | Computer-use agents testing web apps | Best F1 26.4%, best precision 34.8% |
| [GUITAR-Bench](https://arxiv.org/abs/2611.35635) | 20 web apps, 95 planted defects, no written requirements | Recall 6.3 to 72.6%; best precision 31.2% |
| [WebTestPilot](https://arxiv.org/abs/2602.11724) | Testing against requirements given in words | 96% precision and recall |

The last row matters: with the requirements in hand, checking is nearly solved. Without them it isn't, and most small teams have none written down. That is the case this project works on.

## Who does what

| Product | Approach | Checks a finding by | Open |
|---|---|---|---|
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) | Gives any agent a browser through accessibility snapshots | nothing, it is a tool | yes |
| [Playwright test agents](https://playwright.dev/docs/test-agents) | Planner, generator and healer write and repair scripted tests | running the test. The healer is told to "do the most reasonable thing possible to pass the test" and may mark it `test.fixme()` | yes |
| [browser-use](https://browser-use.com/posts/online-mind2web-benchmark) | General web agent; reports 97% on Online-Mind2Web, self-reported and scored by its own judge | not a testing product | yes |
| [Stagehand](https://docs.stagehand.dev) | `act`, `extract` and `observe` in code, with cached actions | your assertions | yes |
| [Skyvern](https://github.com/Skyvern-AI/skyvern) | Vision model plus page elements for workflows | not a testing product | yes |
| [Momentic](https://momentic.ai/docs) | Tests in plain language, and "bug bash your app" | recordings with reproduction steps; a classifier for failures | no |
| [QA.tech](https://qa.tech/) | Agents test pull requests and hand bugs back "with proof" | evidence attached to each | no |
| [BuildBetter QA Agent](https://blog.buildbetter.ai/best-ai-qa-agents-2026/) | Exploratory testers | **two repeats from a clean start**, splitting "Verified bugs" from "Needs a look" | no |
| [ai-exploratory-testing-agent](https://github.com/shinojav/ai-exploratory-testing-agent) | Explores with a local model; early prototype | **a replay in a fresh browser**; technical failures only (console errors, failed requests), "cannot find wrong prices" | yes |
| [Explorbot](https://github.com/testomatio/explorbot) | Exploratory agent that also writes specs | confirms each outcome and groups by cause | source available |

Outside testing, [Google's PageBreak](https://www.infoq.com/news/2026/10/google-pagebreak-security-agent/) is the clearest example of the idea: agents hunt for XSS, and a finding is reported "only after deterministic validators successfully reproduce the exploit". An exploit is easy to recognise by program. A wrong total is not, and that gap is what this project's evidence and reviewer are for.

## How new is this?

Honest labels, strongest first. None of it is claimed as a first: I searched and read what I could find, which is not proof that nothing else exists.

| Part | Label | Closest earlier work |
|---|---|---|
| **Evidence a program can check, refused on the spot if the page doesn't back it** | Original combination | Validators in PageBreak; assertions in WebTestPilot, which come from requirements |
| **Second review after shortening**, because a step can matter without changing the evidence | Potentially novel detail; found by getting it wrong | Delta debugging keeps whatever still fails |
| **A reviewer that sees facts and steps but never the reporter's reasoning** | Adaptation | LLM judges; blind review |
| **Exported test proven both ways**: fails with the bug, passes without | Adaptation | SWE-bench's fail-to-pass tests; [ReBug](https://arxiv.org/abs/2608.03598) for reproducing written web bug reports |
| **Scoring by twin pages**: a report is repeated on the clean page and on a page for each bug, so no judge reads its wording | Adaptation | GUITAR-Bench replays its *planted defects* this way; here it is applied to the *agent's reports* |
| Repeating a bug from a clean start before reporting it | Established | BuildBetter, ai-exploratory-testing-agent, PageBreak |
| Dropping steps that aren't needed | Established | Zeller's delta debugging, 1999 |
| Replay without a model, repair only the step that broke | Established | Stagehand's cache, Playwright's healer, [Agent Workflow Memory](https://arxiv.org/abs/2409.07429) |
| Personas side by side | Established | Any parallel agent setup |

## What was built, and what was only considered

| Idea | Decision |
|---|---|
| Proof-carrying reports (evidence, repeat, blind review) | **Built and measured** |
| Shortened steps and a two-way test for each bug | **Built and checked** on 28 bugs |
| Action-level personas, compared with the same budget spent on one tester | **Built and measured** |
| Reading the page once before the first model call | **Built and measured** |
| Dropping old pages from the conversation | **Built and measured** |
| Repairing only the broken step of a replay, never a final one | **Built** earlier |
| Learning a product's rules across runs | Not built. A wrongly learned rule would hide bugs, and it would need its own benchmark |
| A small model for easy steps, a large one for hard ones | Not built. Steps are few, and prompt caching is lost at each switch |
| Bugs caused by timing (double clicks, slow networks) | Not built. Interesting, and hard to repeat reliably |
| Comparing two versions of a product, as [RippleGUItester](https://arxiv.org/abs/2603.03121) does | Not built. The replay needed for it exists |
| Voting between testers | Rejected. Agreement between copies of one model says little; repeating the steps says more |

## Agent design

- [Towards a science of scaling agent systems](https://arxiv.org/abs/2512.08296): more agents helped on tasks that split and hurt on sequential ones. It is why one journey gets one agent. Details in [MULTI_AGENT_GUIDE](MULTI_AGENT_GUIDE.md).
- [An Illusion of Progress?](https://arxiv.org/abs/2504.01382) re-examined web agents on live sites and found published results more optimistic than careful evaluation supports. It is why the results here list each task, count failures, and name the held-out part.

## Which benchmarks apply

| Benchmark | Fit |
|---|---|
| GUITAR-Bench, WebTestBench | Closest to this project. I found no code release for GUITAR-Bench. A sample of 7 of WebTestBench's 100 apps has been run, see [EVALUATIONS](EVALUATIONS.md#somebody-elses-benchmark-webtestbench) |
| [WebArena-Verified](https://github.com/ServiceNow/webarena-verified) | Good for errands: 812 tasks with deterministic checks. Needs several heavy site images; not run here |
| Online-Mind2Web | Live sites, scored by a judge model. Results move with the sites; not run here |

So every number in [EVALUATIONS](EVALUATIONS.md) comes from this repository's own benchmarks, on small invented products. They compare versions and tools with each other. They are not comparable with the published numbers above.
