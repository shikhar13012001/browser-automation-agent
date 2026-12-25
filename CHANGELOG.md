# Changelog

## Unreleased

### Added
- `npm run local`: dashboard, daemon and database on one machine, with no accounts.
- `npm run qa -- --sign-in`: sign in once by hand, and every clean browser starts signed in. `--session` takes a Playwright `storageState` file.
- A verdict `weak` for bugs whose evidence a correct page would show too. The evidence is replaced by a better quote where there is one.
- `bench/webtestbench`: runs the public WebTestBench benchmark. `bench/soak.ts`: hours of proofs, watching for leaks. `bench/speed.ts`: the browser tools timed without a model.
- MIT license.
- `npm run qa -- <url> "<journey>"`: personas test a product side by side, each bug is repeated twice in a fresh browser, reviewed, shortened and exported as a Playwright test. HTML and JSON report; exit code 1 when a bug is proven.
- QA tasks from the dashboard prove their bugs the same way, in your own Chrome, and show the verdict and the test.
- `npm run demo`: the whole product on a local shop, with recorded model replies and no key.
- `bench/bugs`: six invented products with 42 switchable bugs, two of them held out, scored by repeating each report on the clean page and on one page per bug.
- `bench/compare`: the same tasks, model and limits for this tool, its previous version, Playwright MCP, Chrome DevTools MCP and browser-use.
- OpenAI-compatible providers (`nvidia/...`, `custom/...`) in the daemon's own model loop.
- Root scripts, linting, type checks for every package, and a CI workflow.

### Changed
- **The dashboard's login cookie is a signed token instead of the password itself.** Everyone has to sign in once more.
- **Attached files are private.** New uploads need a private Vercel Blob store. With an older public store, set `BLOB_ACCESS=public`. Files uploaded before keep their old addresses.
- **On Vercel, a dashboard without `DASHBOARD_SECRET` no longer opens.** Before, it was open to anyone who had the address.
- The first page is read before the first model call, and older page views are dropped from the conversation.
- Header menus with up to eight entries are listed instead of hidden.
- Numbers sent as text by smaller models are accepted.
- With "Ask before the final submit", the browser tool itself refuses final buttons and browser dialogs until you approve.
- `scripts/start-debug-chrome.ps1` uses `INTENT_AGENT_CHROME_PROFILE`, else `%LOCALAPPDATA%\intent-agent\chrome-debug-profile`. If your profile copy is somewhere else, set that variable.
- `bench/run.ts` reads the expected name, email, phone and profile from `BENCH_*` variables.

### Fixed
- Bugs behind a made-up password can be proven: what a tester types into a password field is kept in memory until the proof is done, and still written nowhere.
- Testers no longer save their reports for the end, when nothing can be checked any more: ten steps before the limit they are told to file, and once more about bugs they only list.
- A tester's note after a quoted value ("... (the email entered)") is dropped. With it the text was missing from a correct page too.
- The reviewer judges the fault that is reported, not another one it notices on the same page.
- The reviewer no longer accepts "the warning is missing" when nothing on the page called for the warning. `bench/missing-check.ts` asks it about eight made-up products.
- **A tester could sign everyone out.** After a failed click the tool forgot the names of links in the page header, so "Sign out" was no longer recognised. For the same reason such clicks could not be replayed, and the bugs found after them were not proven.
- Buttons and fields without a name are replayed by icon and place ("2 of 3"), and only while there are as many as before. The model now sees the icon's name.
- The reviewer now gets what the tester was asked to check. Before, it rejected reports because "the page never states" a rule that the user had written down.
- A dropdown is no longer named after the choice in the dropdown beside it.
- The last character typed into a field could be lost on pages that filter keys.
- Recorded steps no longer depend on numbers in a row that change between runs.
- The dashboard could print a run's JSON twice.

- Two runs on one machine no longer share a folder and a port, which mixed up their bug reports.
- Element numbers are never reused within a session. A number read on one page can't press something on the next.
- An empty reply from a model no longer ends a task as if it were done.
- Different bugs with similar titles are no longer merged in the report.

### Removed
- Page dumps and screenshots left over from debugging, and three one-off probe scripts. They remain in the Git history.
