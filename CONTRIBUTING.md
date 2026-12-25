# Contributing

You need Node.js 22 and Chrome. No model key, database or account is needed for any check below.

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run test:browser   # about two minutes, in a real headless Chrome
npm run demo           # the whole product, with recorded model replies
```

If Chrome isn't in its usual place, set `CHROME=/path/to/chrome`.

## Where things go

| You are changing | Look at | Prove it with |
|---|---|---|
| What the model sees of a page | `packages/browser-mcp/src/extract-src.ts`, `format.ts` | a page in `bench/read-test.ts` |
| How something is clicked or filled | `packages/browser-mcp/src/click.ts`, `fields.ts`, `page-actions.ts`; batches in `actions.ts` | a widget in `bench/fixture`, checked by `bench/zoo-test.ts` |
| Recording and replaying | `packages/browser-mcp/src/replay.ts` | `bench/replay-test.ts` |
| What counts as proven | `apps/daemon/src/prove.ts`, `packages/protocol/src/finding.ts` | the unit test beside it, then `bench/bugs/exports.ts` |
| Talking to a model provider | `apps/daemon/src/model-api.ts`, `chat-api.ts` | `chat-api.test.ts` |
| The dashboard | `apps/web` | `bench/dashboard-test.ts` |
| A prompt | `apps/daemon/src/markers.ts`, `opencode.jsonc` | a live benchmark run, before and after |

## House rules

- **A prompt change is a code change.** Say which benchmark you ran, how many times, and what it did before.
- **Tune on `tickets`, `contacts`, `invoices` and `clinic` only.** `library` and `hours` are held out. If you look at one of them to fix something, it stops being held out, so say so and add a new product.
- **No numbers without the file behind them.** Save the raw run in `bench/results`.
- **If code can decide it, don't ask a model.**
- Never commit `.env`, anything in `context/` or a real person's details. Fixtures use invented people.
