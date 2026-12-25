# Demo

```bash
npm ci && npm run demo
```

No key, account or database. A small ticket shop with seven planted bugs starts on your machine, two testers go through it in headless Chrome, and `qa-report/report.html` opens at the end. It takes about three minutes: testing 15 seconds, proving the rest. Three of the seven bugs come out proven.

**What is recorded and what is live.** The testers' and reviewer's *words* come from `demo/replies.json`, recorded once from a real model. Everything else happens when you run it: each click, the refusal of a wrong quote, the replays in fresh contexts, the shortening, the screenshots and the exported tests. The report says so at the top. If the shop's pages change, the recorded steps fail like any wrong step would.

## With a real model

```bash
export OPENAI_API_KEY=...
npm run qa -- http://localhost:3000 "Sign up, create a project and invite a colleague" --about "Free plans allow two projects"
```

Any provider with an OpenAI-style chat API works: set `INTENT_MODEL_URL` and `INTENT_MODEL_KEY`, and pass `--model custom/<name>`.

## A 75-second walkthrough

| Time | On screen | Say |
|---|---|---|
| 0–8 s | The shop in a browser, a normal checkout | "This shop has seven bugs. An AI tester will find some and get others wrong. The hard part is telling which." |
| 8–22 s | `npm run demo`, two testers' lines side by side | "Two testers, each in its own browser. One reads everything as a newcomer, one keeps changing its mind. When they see a bug, they have to quote what the page says, and code checks the quote." |
| 22–38 s | `proven` lines (sped up; the caption says so) | "Now code repeats the steps in a clean browser, twice. A reviewer that never saw the tester's reasoning gets the facts and says whether it is really a defect." |
| 38–50 s | The `disputed` line about the city filter | "This one is thrown out, and that is a mistake I can explain: the filter really is broken, but the tester filed it after switching back to All, so its steps no longer show it. It would rather lose a bug than claim one it can't show." |
| 50–62 s | The report: evidence, short steps, screenshot | "What is left has the steps that show it, cut from 29 to 3 for this one, and a picture." |
| 62–75 s | The exported test failing | "And a Playwright test that fails today and passes once it's fixed." |

To show the last step, copy a file from `qa-report/tests` into a project with `@playwright/test` while the shop is running (`npm run demo -- --shop`).
