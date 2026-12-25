# Progress

What was planned, what is done, and what is next. Updated with each larger change.

| | Goal | State |
|---|---|---|
| P0 | Fix what was unsafe or wrong: approvals enforced in the tool, lost last characters, unstable replays, personal data in scripts | Done |
| P1 | Something anyone can run: root scripts, lint, types, tests, CI, a demo without a key | Done |
| P2 | Bugs that prove themselves: evidence, two repeats, blind review, shortening, exported tests | Done |
| P3 | Measure it: 42 planted bugs, twin scoring, held-out products, comparison with other tools | Done for one main model; see the limits in [EVALUATIONS](EVALUATIONS.md) |
| P4 | Personas side by side, compared with one tester given the same budget | Done: a draw. Both found 8 of 14 bugs |
| P5 | Documents: architecture, research, multi-agent guide, evaluation, demo | Done |

## Next, in this order

1. **A real product, for a month.** One team, their real app, and a count of which proven reports they fixed. Nothing here can replace that.
2. **The reviewer.** On four unseen products it threw out four real bugs and stopped one wish, and it refused a report it accepted the next time. Either a different model does better, or the evidence check takes over its job.
3. **Memory across runs**, limited to what has been proven before, so known bugs are recognised and fixed ones are re-checked first.

4. **Bugs filed too late.** A tester sometimes files a bug after it has moved on, and then the recorded steps end on a page that no longer shows it. The reviewer rightly refuses those, so a real bug is lost: in the demo, the city filter. Checking the evidence after each earlier step would find the moment it was true.

## Not planned

- **Bugs that can only be seen**: overlaps, colours, cut-off text. The testers read the page as text, so they would not notice them, and "looks wrong" is not something code can repeat and check. Screenshot comparison tools do this well.
- **Comparing with commercial AI testers.** They need paid accounts, change without notice and publish nothing that can be repeated.

## Known debt

- Icon buttons without any name can't be told apart in a replay when a page has several of them, so a real bug can end up as "not repeated". Apps written by AI have many. Found while running WebTestBench, and left alone until that is finished.
- There are two model loops: the daemon's own (`direct.ts`) and OpenCode for providers it doesn't know. Dropping OpenCode would lose those providers.
- Prices per model are a table in the code and go stale; `INTENT_AGENT_PRICES` overrides it.
- The dashboard has one password, not accounts.
