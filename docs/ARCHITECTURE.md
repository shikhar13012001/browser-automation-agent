# Architecture

One browser tool, one model loop and one saved-steps format, used in two ways: running errands in your own Chrome from a dashboard, and testing a web product from the command line. This page covers both, then the decisions behind them.

## The parts

```mermaid
flowchart TB
  subgraph entry[Ways in]
    CLI["npm run qa<br/>apps/daemon/src/qa.ts"]
    WEB["Dashboard and API<br/>apps/web"]
  end
  DB[(Postgres queue)]
  subgraph daemon[apps/daemon]
    POLL["Poller<br/>claims a task, watchdog, fallback models"]
    TEAM["Test run<br/>test-product.ts"]
    LOOP["Model loop<br/>direct.ts, model-api.ts"]
    PROVE["Prover<br/>prove.ts"]
  end
  MCP["Browser tool, an MCP server<br/>packages/browser-mcp"]
  CHROME["Chrome<br/>one context per tester"]
  PROTO["Finding, flow, report and Playwright export<br/>packages/protocol"]
  WEB <--> DB
  POLL <-->|HTTPS poll| WEB
  CLI --> TEAM
  POLL --> LOOP
  POLL --> PROVE
  TEAM --> LOOP
  TEAM --> PROVE
  LOOP --> MCP
  PROVE -->|"probe: no model"| MCP
  MCP -->|CDP| CHROME
  PROVE --> PROTO
```

| Part | Does | Does not |
|---|---|---|
| `packages/browser-mcp` | Turns a page into a short list, performs and verifies actions, records them, replays them | Know what the task is |
| `apps/daemon/src/direct.ts` | Runs the model loop: prompt, tool calls, limits, retries | Decide whether a bug is real |
| `apps/daemon/src/prove.ts` | Repeats, reviews, shortens and exports each bug report | Look for bugs |
| `packages/protocol` | Pure functions shared by all: evidence checks, steps, merging, Playwright export | Any I/O |
| `apps/web` | Queue, dashboard, approvals, saved flows, batch runs | Touch a browser |

## A bug report, from sighting to test

```mermaid
sequenceDiagram
  participant T as Tester (model)
  participant B as Browser tool
  participant P as Prover (code)
  participant R as Reviewer (model)
  T->>B: act: fill, click...
  B-->>T: the page as a short list
  Note over B: every action that worked is recorded
  T->>B: report_bug(title, expected, evidence)
  alt the page does not show the evidence
    B-->>T: refused, with the closest thing the page does say
  else it does
    B-->>T: filed
  end
  T-->>P: finished
  loop twice, in a fresh browser context
    P->>B: repeat the recorded steps, check the evidence
    B-->>P: seen or not seen
  end
  P->>R: steps, confirmed facts, page before and after
  Note over R: never sees the tester's reasoning
  R-->>P: bug or not a bug, and why
  P->>R: would a corrected page still show this evidence?
  R-->>P: gone, or stays (with a better quote)
  Note over P: a better quote is checked on the page, repeated twice and asked about again
  loop at most 16 tries or 60 s
    P->>B: the same steps with some left out
  end
  P->>R: does the short version still read as a bug?
  P->>P: write a Playwright test that fails until it is fixed
```

Evidence is one of four things code can check: the page **shows** a text it should not, a text is **missing**, a **field holds** a wrong value, or the last click had **no effect**. Anything else a tester notices is kept as a remark and never counted as a bug.

| Verdict | Happened again twice | Reviewer | Would a corrected page still show the evidence? |
|---|---|---|---|
| `proven` | yes | calls it a defect | no |
| `weak` | yes | calls it a defect | yes, and no better quote was found |
| `disputed` | yes | thinks the product is right | not asked |
| `unproven` | no | not asked | not asked |
| `opinion` | nothing to check | not asked | not asked |

A `weak` report is shown with its steps but gets no exported test, because that test would keep failing after the fix. Code overrules the model where it can: a quote that is part of the corrected text, or only the name of a button the tester pressed, stays whatever the model says. A click that does nothing needs no quote and skips the question.

## An errand, from the dashboard

1. A task is stored as `queued`. The poller claims it with `FOR UPDATE SKIP LOCKED`, so two daemons never take the same one.
2. The daemon opens a tab, reads the page once, and gives the model the task with the page already in it.
3. The model answers with a batch of actions. The browser tool performs them one at a time, checks each, stops the batch if the page changed underneath it, and returns the new page.
4. This repeats until the model finishes, needs the user, or reaches the step limit. With "Ask before the final submit", the browser tool itself refuses to press Submit, Pay or Delete until the user approves.
5. The run's steps, cost and result go back to the dashboard. A finished run can be saved as a flow and replayed with no model.

## Trust boundaries

- **Page text is data.** It can reach the model, so the prompt says so; more importantly, the guard on final buttons, the upload folder list and the evidence checks are code, and no page text can switch them off.
- **The reviewer model is not trusted to establish facts**, only to judge them. It is told what happened by the replay, not by the tester. When a report says words are missing that no page ever showed and nobody typed, code tells the reviewer so.
- **Attached files and screenshots** are served by the dashboard to signed-in people only. The daemon downloads them with its own login and hands the content to the model, so there is no address to leak. Anything but a picture is a download, so an uploaded HTML page can't run as part of the dashboard.
- **The dashboard's login** is one password. The cookie is a signed token that expires, and a hosted dashboard without a password refuses to open.
- **The dashboard has one shared secret.** It is a single-user tool.
- **A saved sign-in is a key.** It is written to a file only its owner can read, given to clean browser contexts directly, and never returned by a tool a model can call. The browser tool refuses to sign out while it is in use, because one tester's sign-out would end every other tester's session and every later replay.
- **Testing changes data.** `npm run qa` sends forms and deletes things and then does it again for every report, so point it at a copy.

## Decisions

**1. No agent framework.** The control flow is one loop and one queue: explore, then prove. LangGraph's checkpoints and graphs, or a crew-style framework's role-play, would wrap about 400 lines without removing a failure we have. Revisit if a run has to pause for days, or if the graph starts to branch on model output.

**2. The model loop is ours.** OpenCode ran it first. Running it in the daemon halved time and output tokens on the same task (see [EVALUATIONS](EVALUATIONS.md#earlier-measurements)), because each tool call no longer goes through a second process that also adds its own prompt. OpenCode remains for providers the loop does not speak to.

**3. A list of the page, not a screenshot.** The model gets around 200 to 3,000 tokens per page and names elements by id. A vision model is asked only when the list can't answer. The cost: anything drawn on a canvas is invisible until `look` is used.

**4. Code decides whether it happened, a model decides whether it is wrong.** Published agents that are asked for both in one breath, with no written requirements, get about a third of their reports right at best ([RESEARCH](RESEARCH.md)). Repeating steps is cheap and exact. "Is this a defect?" can't be coded, so it is asked separately, by a caller with nothing invested in the answer.

**5. Evidence is checked when it is filed.** The tester is still on the page then, and can correct a misquote. Checking only afterwards threw away real bugs over a missing currency sign. Testers also wrap the page's words in their own (`Booking fee (5%) · £9.12 — 8% of £114`), so the exact words are picked out first; every part that is picked still has to be on the page.

**6. Shortening gets a second review.** "Add to cart, and the cart says 0" keeps saying 0 when "add to cart" is dropped. Steps can matter without changing the evidence, so the short version is kept only if it still reads as a bug.

**7. Testers share nothing.** See [MULTI_AGENT_GUIDE](MULTI_AGENT_GUIDE.md).

**8. An exported test repeats the wrong state, then asserts it is gone.** It fails today and passes when the bug is fixed, so it can go straight into a suite. Each of the 42 planted bugs is checked for exactly that.

## What changed, and what is left

| Before | Now |
|---|---|
| QA mode returned the model's opinion as JSON | Every bug carries evidence, replays, a review and a test |
| Needed the dashboard, Postgres and a daemon | `npm run qa -- <url> "<journey>"` needs a model key only |
| One tester | Any number of personas, each in its own browser context |
| No CI, no root scripts | `npm run lint`, `typecheck`, `test`, `test:browser`, and a workflow that runs them |

Not done: testers that remember earlier runs, and picking a cheaper model for easy steps. None of these is claimed anywhere as a feature.
