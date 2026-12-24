# Progress

What was planned, what is done, and what is next. Updated with each larger change.

| | Goal | State |
|---|---|---|
| P0 | Fix what was unsafe or wrong: approvals enforced in the tool, lost last characters, unstable replays, personal data in scripts | Done |
| P1 | Something anyone can run: root scripts, lint, types, tests, CI, a demo without a key | Done |
| P2 | Bugs that prove themselves: evidence, two repeats, blind review, shortening, exported tests | Done |
| P3 | Measure it: 28 planted bugs, twin scoring, held-out products, comparison with other tools | Done for one main model; see the limits in [EVALUATIONS](EVALUATIONS.md) |
| P4 | Personas side by side, compared with one tester given the same budget | See [EVALUATIONS](EVALUATIONS.md) |
| P5 | Documents: architecture, research, multi-agent guide, evaluation, demo | Done |

## Next, in this order

1. **An outside benchmark.** All products so far were written for this project. WebTestBench is the best fit.
2. **A different model as reviewer.** It shares the tester's blind spots today.
3. **Sign-in for the command line**, so a journey can start behind a login without spending steps on it.
4. **Evidence for what can only be seen**: overlaps, colours, cut-off text.
5. **Memory across runs**, limited to what has been proven before, so known bugs are recognised and fixed ones are re-checked first.

## Known debt

- `apps/daemon/src/direct.ts` speaks two model APIs in one file; the Responses part should be split out like the chat part was.
- `packages/browser-mcp/src/actions.ts` is long. It is well covered by the widget checks, which is why it was left alone.
- Prices per model are a table in the code and go stale; `INTENT_AGENT_PRICES` overrides it.
- Uploads from the dashboard are public addresses with random names.
- No license has been chosen, so nobody else may reuse the code yet.
