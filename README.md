# Provebug

[![CI](https://github.com/shikhar13012001/browser-automation-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/shikhar13012001/browser-automation-agent/actions/workflows/ci.yml)

AI testers for web products that have to prove every bug they report.

Give it a URL and a journey. Several testers go through the product at once, each in its own browser. When one of them reports a bug, plain code repeats the steps twice in a clean browser and checks the evidence, a reviewer that never sees the tester's reasoning says whether it is really a defect, and what survives comes back with the steps that show it (shortened where that works), a screenshot, and a Playwright test that fails until it is fixed.

```bash
npm ci
npm run demo      # a shop with planted bugs, no API key needed
```

![One entry of the report: a booking fee labelled 5% that is charged at 8%, with the steps, what a program checked, and a screenshot with the line outlined](docs/images/report.png)

*From `npm run demo`, unedited.*

## Why

AI testers find real bugs and bury them in wrong ones. In [one study](https://arxiv.org/abs/2509.05197) 85% of the bugs an agent reported on 120 websites were false. In [another](https://arxiv.org/abs/2611.35635) the most precise agent was right about 31% of the time. Someone still has to check each report by hand, which is the work the agent was meant to save.

Whether something *happened* is a fact, and code can check facts. Whether it is *wrong* is a judgement. Provebug keeps the two apart.

```mermaid
flowchart LR
  T["Testers<br/>(models, side by side)"] -->|"bug + evidence"| C{"On the page<br/>right now?"}
  C -->|no| T
  C -->|yes| R["Repeat twice in a<br/>clean browser (code)"]
  R -->|not seen| U[Not repeated]
  R -->|seen| V["Reviewer (model): sees steps<br/>and facts, not the tester's reasoning"]
  V -->|"product is right"| D[Disputed]
  V -->|defect| Q{"Would a corrected page<br/>still show the evidence?"}
  Q -->|"yes, nothing better"| W[Weak]
  Q -->|no| S["Drop needless steps (code)"]
  S --> P["Proven: steps, screenshot,<br/>Playwright test"]
```

## Results

**Bugs found on two products that were kept out of development** (14 planted bugs, 20 runs, one mid-size open model):

| | reports that were right | bugs found per run | proven on bug-free pages |
|---|---|---|---|
| Before: a tester that just reports | 5 of 8 | 18% | – |
| One tester, proven reports only | 16 of 18 | 33% | 0 |
| Three personas, proven reports only | 18 of 18 | 57% | not run |
| The same tester three times | 16 of 18 | 57% | 0 |

It costs four to five times the tokens of the old tester. Personas found no more than simple repetition did. A stricter way of counting gives 30 of 36 for the proven reports together.

The two wrong ones were real bugs with evidence that doesn't show them. The tool now also asks whether the evidence would be gone after a fix. **On two more unseen products that check was right in 28 of 28 cases.** In full runs there it was too strict: all 3 proven reports were right, but 4 of 7 real bugs were held back as "weak". The two causes are fixed since, and 7 of those 8 reports now come out as proven. New unseen products have not been tried.

**Against other browser tools.** The same 14 everyday tasks, model and limits for all five, scored by what the site's server received:

| | done right, main model | done right, small model | input tokens, small model |
|---|---|---|---|
| **This project** | 12 of 12 | 21 of 28 | 10–17k |
| This project, before | 10 of 12 | 10 of 28 | 14–15k |
| Playwright MCP | 11 of 12 | 22 of 28 | 64–113k |
| Chrome DevTools MCP | 11 of 12 | 13 of 28 | 84–293k |
| browser-use | 12 of 12 | 6 of 28 | 134–170k |

It is about as reliable as Playwright MCP, at roughly a seventh of the tokens. On one more main-model task it failed too; [EVALUATIONS](docs/EVALUATIONS.md) explains why that one isn't in the table, lists every failure, and says what these numbers don't show.

**On somebody else's benchmark it lost, twice.** On 14 apps of [WebTestBench](https://arxiv.org/abs/2603.25226), a tester with Playwright MCP found 29 of the 57 broken items that could be scored, and this project 13. This project made 20 wrong reports instead of 60, and used about a third of the tokens. Only one of its proven reports matched a broken item, and two were wrong. [Details, causes and what changed since](docs/EVALUATIONS.md#somebody-elses-benchmark-webtestbench).

## Use it on your product

```bash
export OPENAI_API_KEY=...
npm run qa -- https://staging.example.com "Sign up, create a project and invite a colleague" \
  --about "Free plans allow two projects. Invites expire after 7 days."
```

You get `qa-report/report.html`, `report.json`, screenshots, and one Playwright test for each proven bug. The exit code is 1 when a bug was proven, so it can guard a pull request.

| Option | |
|---|---|
| `--persona newcomer,editor,breaker` | Who tests. Any other text becomes a persona of its own: `"You only use the keyboard"` |
| `--about "..."` | Rules a tester can't see on the page. The more you say, the fewer wrong guesses |
| `--sign-in` | For a product behind a login. A window opens once, you sign in with a test account, and every tester and replay starts signed in |
| `--session auth.json` | The same from a Playwright `storageState` file, for CI |
| `--reset "npm run db:seed"` | Run before every replay |
| `--model custom/<name>` | Any OpenAI-style chat API, with `INTENT_MODEL_URL` and `INTENT_MODEL_KEY` |
| `--show` | Watch the browsers |

**Use a test copy.** Testers send forms and delete things, and every report is repeated several times.

**Signing in.** You type the password into the browser window, never into a prompt, so single sign-on and codes sent to a phone are no problem. What is kept is the signed-in state, in `~/.intent-agent/sessions`, readable by you only. The model never sees that file, but it does read the pages behind the login, so use an account without real people's data. Testers share the account: the tool refuses to sign out, and if the session ends during a run you are told. Exported tests take the same file from `QA_SESSION`.

You need Node.js 22 and Chrome.

## What is in the repository

| | |
|---|---|
| `packages/browser-mcp` | The browser tool, usable from any MCP client: a page as a short list instead of raw HTML, batched and verified actions, recording and replay |
| `apps/daemon` | The model loop, the testers, the prover and the command line |
| `apps/web` | An optional dashboard: queue errands for your own Chrome, approve final steps, save runs as replayable flows. `npm run local` runs it on your machine with no accounts. See [DASHBOARD](docs/DASHBOARD.md) |
| `packages/protocol` | Shared logic without I/O: evidence, steps, merging, test export |
| `bench` | Practice products, the benchmarks and the browser checks |

| Read | For |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | How it fits together, and why it was built this way |
| [EVALUATIONS](docs/EVALUATIONS.md) | How it was measured, all results, and what they don't show |
| [RESEARCH](docs/RESEARCH.md) | Related products and papers, and which parts are new |
| [MULTI_AGENT_GUIDE](docs/MULTI_AGENT_GUIDE.md) | When a second agent helps, and when it hurts |
| [DEMO](docs/DEMO.md) | What the demo shows and what in it is recorded |
| [CONTRIBUTING](CONTRIBUTING.md) | Checks and house rules |

MIT licensed, see [LICENSE](LICENSE).

## Limits

- It would rather lose a bug than claim one it can't show. The ones it holds back are in the report too, under "disputed" and "weak", so read those.
- It proves that something happens and that a reviewer calls it a defect. The reviewer is the same model in a fresh conversation, so the two share blind spots, and neither can know a rule nobody told it.
- Bugs that need timing, two users at once or a slow network usually don't repeat, and end up as "not repeated".
- What is drawn on a canvas, and colours or overlaps, are mostly invisible to it. It reads the page, not the picture.
- Signing in works for sessions kept in cookies or local storage. Products that keep them in IndexedDB or session storage, or that replace the token each time it is used, are not supported yet; the first kind is noticed before testing starts.
- The benchmark products are small and invented. Real products are messier.
