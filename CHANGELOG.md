# Changelog

## Unreleased

### Added
- `npm run qa -- <url> "<journey>"`: personas test a product side by side, each bug is repeated twice in a fresh browser, reviewed, shortened and exported as a Playwright test. HTML and JSON report; exit code 1 when a bug is proven.
- QA tasks from the dashboard prove their bugs the same way, in your own Chrome, and show the verdict and the test.
- `npm run demo`: the whole product on a local shop, with recorded model replies and no key.
- `bench/bugs`: four invented products with 28 switchable bugs, two of them held out, scored by repeating each report on the clean page and on one page per bug.
- `bench/compare`: the same tasks, model and limits for this tool, its previous version, Playwright MCP, Chrome DevTools MCP and browser-use.
- OpenAI-compatible providers (`nvidia/...`, `custom/...`) in the daemon's own model loop.
- Root scripts, linting, type checks for every package, and a CI workflow.

### Changed
- The first page is read before the first model call, and older page views are dropped from the conversation.
- Header menus with up to eight entries are listed instead of hidden.
- Numbers sent as text by smaller models are accepted.
- With "Ask before the final submit", the browser tool itself refuses final buttons and browser dialogs until you approve.
- `scripts/start-debug-chrome.ps1` uses `INTENT_AGENT_CHROME_PROFILE`, else `%LOCALAPPDATA%\intent-agent\chrome-debug-profile`. If your profile copy is somewhere else, set that variable.
- `bench/run.ts` reads the expected name, email, phone and profile from `BENCH_*` variables.

### Fixed
- The last character typed into a field could be lost on pages that filter keys.
- Recorded steps no longer depend on numbers in a row that change between runs.
- The dashboard could print a run's JSON twice.

- Two runs on one machine no longer share a folder and a port, which mixed up their bug reports.
- Element numbers are never reused within a session. A number read on one page can't press something on the next.
- An empty reply from a model no longer ends a task as if it were done.
- Different bugs with similar titles are no longer merged in the report.

### Removed
- Page dumps and screenshots left over from debugging, and three one-off probe scripts. They remain in the Git history.
