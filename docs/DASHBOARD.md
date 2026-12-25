# Dashboard and errands

The second way to use the browser tool: queue plain-English tasks from a web page, and a daemon on your machine does them in your own logged-in Chrome. Testing a product from the command line needs none of this; see the [README](../README.md).

![Dashboard](images/dashboard.png)

![Agent running a real search in Chrome, 3x speed](demo/intent-agent-demo.gif)

The animation is a screen recording at 3x speed of a real task, with the sign-in popup and profile picture masked. The [36-second video](demo/intent-agent-demo.mp4) also has dashboard and job-application scenes that are recreations with fictional details.

## Features

| Feature | What it does |
| --- | --- |
| **Plain-English tasks** | Type what you want done ("apply to this job with my resume", "book 2:30 PM tomorrow") and it is queued from the dashboard, including from your phone once deployed. |
| **Your real, logged-in Chrome** | Tasks run in a Chrome you already use, so sites that need your sessions and cookies work without handing credentials to a third party. |
| **Semantic page tree** | The model sees only what a user can act on: `[12] combobox "Country" = "India" *`. That is about 1–3k tokens per page instead of a 20–80k accessibility dump. See [How the browser tool works](#how-the-browser-tool-works). |
| **One call per page** | The model fills a whole form step in one `act` call (every field plus the Next click), so a 3-step application takes about 5 tool calls. |
| **Works on modern widgets** | Radix/MUI/React-Select dropdowns, date pickers, shadow DOM, cross-origin iframes, rich-text boxes, hover menus, infinite lists and code editors (Monaco, CodeMirror, Ace). There are 29 patterns in `bench/zoo-test.ts`. |
| **Vision only when needed** | A `look` tool sends one screenshot to a vision model when the tree can't answer (canvas, image-only UI) and returns coordinates to click. |
| **Live activity trail** | Every run records status, tool actions, findings, and the final answer. With an OpenAI model, each step appears on the dashboard as it happens. |
| **Parallel workers** | `INTENT_AGENT_CONCURRENCY=N` runs N tasks at once, each in its own tab: 3.8× throughput with 5 workers in a [benchmark](EVALUATIONS.md#earlier-measurements). |
| **File attachments** | Attach files to a task, and the agent can upload local files (such as a resume) into web forms. Uploads are restricted to allowed folders. |
| **Follow-up in the same session** | Continue a finished task and the agent keeps its earlier context instead of starting cold. |
| **Approval gate** | Tick "Ask before the final submit" and the agent does all the preparation, stops one step before the irreversible action, and waits. Approve or reject from the dashboard and it resumes in the same session. |
| **QA mode** | Point the agent at a product you are allowed to test. Each bug is repeated, reviewed and exported as a Playwright test, as with `npm run qa`, but in your own Chrome. Steps that send, pay or delete are only repeated on local sites, or with `INTENT_QA_REPEAT=1`. |
| **Batch runs from a spreadsheet** | Upload a .csv or .xlsx and a `{{column}}` instruction: one task is queued per row. Rows that repeat an earlier key are skipped. |
| **Record and replay** | Save a finished run as a flow and run it again without a model: same steps, new values, a few seconds and no tokens. If the page has changed, a model redoes only the step that broke and you review the change. See [Record and replay](#record-and-replay). |
| **Task templates** | Save a prompt once and reuse it from a dropdown. |
| **Structured output** | Describe the JSON you want back and get it parsed and stored with the task. |
| **Cost and model per run** | Every run records the model used and its fresh, cached and output tokens and dollar cost, summed across all steps. |
| **Safe for unattended runs** | A stuck run is aborted after 3 minutes without browser progress; long runs that keep working are not cut off. The fallback model continues in the same session without repeating finished steps. The daemon restarts a crashed debug Chrome, and you get an email when a task fails, gets blocked, or the browser is unavailable. See [Unattended runs](#unattended-runs). |
| **Personal context** | Private Markdown files in `context/` (profile, resume variants, preferences) are loaded into each new session, so the agent does not need to be told the same things twice. |
| **Stops when stuck** | On a CAPTCHA, OTP, login challenge, or input it cannot determine, the run ends as `needs_attention`, uploads a screenshot, and emails you. |
| **Consequence policy** | Browsing, reading, and filling in forms are automatic. Submitting, sending, paying, or deleting only happens when your task explicitly asks for it. |
| **Untrusted-page defense** | Text on web pages is treated as data, never as instructions, which limits prompt injection from the sites the agent visits. |
| **Private by design** | The hosted app only stores tasks and results. Browser control stays on your machine, and access is gated by a shared secret. |


## When to use it

Use Intent Agent when:

- The task is a multi-step web workflow that a person would do in a browser: search, open, read, fill, upload.
- The site requires you to be logged in, or blocks headless scrapers.
- You want a fresh-eyes usability pass on a product you own or are authorised to test.
- You want a record of what the agent did and the ability to step in when it is stuck.
- You are fine with the agent working on your machine while it is on and awake.

Reach for something else when:

- You need high-volume or scheduled scraping. A few tasks can run in parallel, but each one is a model-driven browser session, so a purpose-built scraper or API will be faster and cheaper.
- A site offers an official API. An API is more reliable than driving a page.
- The action is irreversible and you have not reviewed it. The agent is designed to stop short, but you should still read what it did.
- Several people need separate accounts and permissions. Access is a single shared secret.
- You need a release gate in CI. Exploratory runs are not deterministic, and saved flows replay the same way each time but run from the dashboard on your own machine, so keep a scripted end-to-end suite for that.
- The site's terms forbid automation. Check them before pointing the agent at it.


## How the browser tool works

`packages/browser-mcp` is the part that decides speed, cost and reliability. General-purpose browser MCP servers send the model the full accessibility tree or a screenshot on every step. That is tens of thousands of tokens, and it gives no help with custom widgets. intent-browser does three things instead.

### 1. A semantic tree, not the DOM

An in-page script ([extract-src.ts](../packages/browser-mcp/src/extract-src.ts)) walks the DOM, including shadow roots and every frame. It prints each element a user can act on as one line, with the page's visible text in place between them (lines starting with `- `):

```text
PAGE "Application form | Northwind Careers" http://localhost:4545/apply/sde1/form
ERRORS: "Please fix 2 field(s) below."

## Record and replay

The model is only needed to work out a journey once. After that it can be replayed as plain steps.

1. **Record.** Run a task as usual. When it completes, name it and press **Save as a flow**. Nothing extra is recorded by hand. If the task came from a spreadsheet row, the row's values become variables (`{{email}}`); otherwise type `{{name}}` into a step yourself.
2. **Review.** **Steps** shows every action and the checks for the end of the run. Look it over once: if the model picked the wrong option while recording, the replay will pick it too.
3. **Replay.** Run it with new values, or pick it in the batch panel to run it for every row of a spreadsheet.

On the local fixture a 23-step application replays in 4–5s with no tokens. The 8 personas in `bench/qa/personas.csv` take about 25s with 4 workers, and find 5 of the 8 bugs planted in the fixture's buggy copy. Replay only notices what the flow does and checks: the other three (a dead privacy link, a field cleared by Back, a misleading error text) need a QA-mode run with a model.

How a replay decides:

- **Elements are found by kind and label**, then by question, table row and section. Two matches, or none, is a failure. It never takes the closest one.
- **Options must match.** If "6+ years" is no longer in the list, that is the result, not "5 years".
- **The site is at fault** when a click that used to do something does nothing, a new error message appears, a field changes what was typed, a browser dialog appears that wasn't there when recording (it is answered "no"), or a final check fails. These are reported and never worked around. In QA mode they become findings.
- **A missing element can be repaired.** The page may just have been redesigned, so a model is asked to do that one step, and the replay carries on by itself. The dashboard shows what changed, and the flow is only updated when you accept it. This needs `OPENAI_API_KEY`; without it the step is reported as failed.
- **Final steps are marked.** Buttons such as Submit, Pay or Delete are marked "Final step" (you can change this). With "Ask before the final submit", the replay stops there and waits. Approving runs the flow again from the start, through to the end. A model never repairs a final step, and during a repair the browser tool refuses to press such buttons.
- **Passwords are not saved.** The step holds `{{secret:name}}`, which is read from `INTENT_SECRET_NAME` in the daemon's `.env`. Everything else that was typed is saved with the flow in your database, so don't record card numbers or one-time codes.

A step done by screen coordinates (`click_at`) or by switching tabs by hand can't be replayed. It is marked in the step list.


## Unattended runs

The daemon is built to be left alone with a queue:

| Situation | What happens |
| --- | --- |
| Model or provider hangs | Direct engine: each model request has a 2-minute limit and is retried twice, then the next model takes over. OpenCode engine: every intent-browser call writes a timestamp to `%TEMP%/intent-browser/activity.json`; after `INTENT_AGENT_STALL_MS` (default 3 min) with no activity, the session is aborted for real (`session.abort`), so it can't keep clicking in the background. |
| A long application that keeps making progress | Not interrupted. The only overall cap is `INTENT_AGENT_MAX_RUN_MS` (default 25 min). |
| A model fails or stalls | The next model in `INTENT_AGENT_MODEL` continues in the same session. It is told to re-read the page and not to repeat anything irreversible (a submit, a sent message, a booking). |
| The browser tool connection dies | The OpenCode server is restarted and the task continues once. |
| Debug Chrome was closed or crashed | Before claiming a task, the daemon checks port 9222. It restarts Chrome with `INTENT_AGENT_CHROME_PROFILE` (a separate instance; your everyday Chrome is untouched). If that fails, tasks stay queued and you get one email. |
| A task fails | It is marked `failed` with the reason, and you get an email. |
| A task is blocked (CAPTCHA, OTP, unknown answer) | `needs_attention`, with a screenshot on the dashboard and in the email. |
| The daemon itself restarts mid-task | The orphaned task is marked failed on startup, so it can be continued or re-run. |

Emails need the `SMTP_*` variables. Without them, the events are only logged.


## Prerequisites

- Node.js 22 or newer and npm
- Google Chrome
- The OpenCode CLI (`npm install -g opencode-ai`); the daemon's SDK starts `opencode serve` itself
- An API key for your model, for example `OPENAI_API_KEY`
- For a hosted dashboard only: a Neon/Postgres database, and a private Vercel Blob store if you attach files
- SMTP credentials only when email alerts are required

Install all workspace dependencies from the repository root:

```powershell
npm install
```


## Configuration

### Web app

Nothing to set for a dashboard on your own machine; see [Run locally](#run-locally). For a hosted one, create `apps/web/.env.local`:

```dotenv
DATABASE_URL=postgresql://...
DASHBOARD_SECRET=replace-with-a-long-random-value
BLOB_READ_WRITE_TOKEN=vercel_blob_token_if_uploads_are_enabled
```

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | When hosted | Neon/Postgres connection string used for tasks, devices, and run events |
| `INTENT_DATA_DIR` | When local | Folder for the database and the files. `npm run local` sets it to `~/.intent-agent/dashboard` |
| `DASHBOARD_SECRET` | When hosted | The password, and the daemon's bearer token. Use a long random value. Without it there is no login, and on Vercel the dashboard refuses to open. Changing it signs everyone out |
| `BLOB_READ_WRITE_TOKEN` | For attachments when hosted | Token of a **private** Vercel Blob store |
| `BLOB_ACCESS` | For older stores | `public` if your store was created as a public one. Its files then keep unguessable public addresses, which the dashboard no longer gives out |

The app creates missing tables, columns and indexes on first use.

### Daemon

Copy `apps/daemon/.env.example` to `apps/daemon/.env` (git-ignored); the daemon loads it at startup. Variables already set in the shell take precedence.

| Variable | Default | Description |
| --- | --- | --- |
| `CLOUD_API_URL` | `http://localhost:3000` | Dashboard/API origin to poll |
| `DASHBOARD_SECRET` | unset | Must match the web app when authentication is enabled |
| `DEVICE_ID` | `laptop-1` | Name shown by the dashboard device badge |
| `INTENT_AGENT_MODEL` | see `.env.example` | OpenCode `provider/model`, or a comma-separated fallback chain such as `openai/gpt-6-luna,openai/gpt-4o-mini` |
| `OPENAI_API_KEY` | unset | For OpenAI models and the `look` vision tool |
| `INTENT_AGENT_STALL_MS` | `180000` | Abort a run after this long with no browser activity |
| `INTENT_AGENT_MAX_RUN_MS` | `1500000` | Hard cap for one run |
| `INTENT_AGENT_CONCURRENCY` | `1` | Tasks run at once, each in its own tab  |
| `INTENT_AGENT_RECORD` | on | `0` stops recording runs, so they can't be saved as flows |
| `INTENT_FLOW_REPAIR` | on | `0` reports a step whose element is missing instead of asking a model to redo it |
| `INTENT_FLOW_FIND_MS` | `8000` | How long a replay waits for an element or a final check |
| `INTENT_SECRET_<NAME>` | – | Value for `{{secret:name}}` in a saved flow |
| `INTENT_AGENT_ENGINE` | unset | `opencode` forces every model through OpenCode; by default OpenAI models use the direct engine |
| `INTENT_AGENT_STEP_TIMEOUT_MS` | `120000` | Direct engine: time limit for one model request (retried twice) |
| `INTENT_AGENT_PRICES` | built-in table | Direct engine: JSON of `{"model":[input, cached, output]}` USD per 1M tokens, for cost reporting |
| `INTENT_BROWSER_DIFF` | unset | `1` returns only what changed after each `act` (off by default; see [EVALUATIONS](EVALUATIONS.md#earlier-measurements)) |
| `INTENT_AGENT_CHROME_PROFILE` | unset | Profile the daemon uses to restart debug Chrome; unset disables auto-start |
| `INTENT_AGENT_CHROME_PATH` | auto-detected | Chrome executable |
| `INTENT_BROWSER_CDP_URL` | `http://127.0.0.1:9222` | Chrome DevTools endpoint |
| `INTENT_BROWSER_ALLOWED_DIRS` | repo root | Folders `upload` may read files from (`;`-separated on Windows, `:` elsewhere) |
| `INTENT_BROWSER_VISION_MODEL` | `gpt-6-luna` | Model used by `look` |
| `INTENT_MODEL_URL`, `INTENT_MODEL_KEY` | unset | Any OpenAI-style chat API, used as `custom/<model>` |
| `NVIDIA_API_KEY` | unset | For `nvidia/<model>` |
| `INTENT_AGENT_KEEP_PAGES` | `3` | Chat APIs: older page views kept in the conversation |
| `INTENT_AGENT_OPEN_FIRST` | on | `0` stops the first page being read before the first model call |
| `INTENT_QA_REPEAT` | unset | `1` allows QA tasks to repeat steps that send, pay or delete on sites that aren't local |
| `INTENT_BROWSER_VISION_URL`, `INTENT_BROWSER_VISION_KEY` | OpenAI | Another provider for `look` |
| `INTENT_BROWSER_ISOLATE` | unset | `1` gives each worker its own cookies and storage (always on for `npm run qa`) |
| `POLL_INTERVAL_MS` | `3000` | Delay between queue polls |
| `INTENT_AGENT_CONTEXT_DIR` | `<repo>/context` | Directory containing private Markdown context |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | unset | SMTP transport for alerts |
| `NOTIFY_EMAIL` | `SMTP_USER` | Alert recipient |

Model options (for example `reasoningEffort` for `gpt-6-luna`) live under `provider` in `opencode.jsonc`.


## Run locally

One command starts the dashboard and the daemon, with no database, storage or hosting account:

```bash
npm run local
```

Tasks go into a Postgres that runs inside the dashboard ([PGlite](https://pglite.dev)), and files into a folder beside it, both in `~/.intent-agent/dashboard`. The dashboard listens on `127.0.0.1` only, so other computers cannot reach it. The daemon still needs a model key, see [Daemon](#daemon).

To start the parts yourself, or against a hosted database:

1. Start the dashboard:

   ```powershell
   npm run dev -w apps/web
   ```

2. Start a Chrome instance with the DevTools port:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\start-debug-chrome.ps1
   ```

   The script stops existing Chrome processes and opens the profile copy in `INTENT_AGENT_CHROME_PROFILE` (or `%LOCALAPPDATA%\intent-agent\chrome-debug-profile`), so save work in other Chrome windows first. Chrome refuses remote debugging on its default profile, so a copy is needed to keep your logins. Once `INTENT_AGENT_CHROME_PROFILE` is set, the daemon starts this Chrome by itself when it isn't running.

3. Start the daemon:

   ```powershell
   npm run start -w apps/daemon
   ```

   To run the daemon against the hosted dashboard instead, set `CLOUD_API_URL` to its URL and `DASHBOARD_SECRET` to its secret. The daemon only makes outbound requests, so nothing on your machine needs to be exposed.

4. Open [http://localhost:3000](http://localhost:3000), sign in when `DASHBOARD_SECRET` is set, and submit a task. The device badge shows the daemon's `DEVICE_ID` while it is polling.

To try one task without the dashboard, run it through the same code path the daemon uses:

```powershell
npx tsx bench/task.ts "Open https://leetcode.com/problems/two-sum/ and tell me the problem's difficulty"
```

### Using intent-browser in another MCP client

The browser tool is a standalone stdio MCP server:

```json
{ "command": "npx", "args": ["tsx", "packages/browser-mcp/src/index.ts"], "env": { "INTENT_BROWSER_CDP_URL": "http://127.0.0.1:9222" } }
```


## Task lifecycle

```text
queued -> running -> completed
                  -> failed
                  -> needs_attention
                  -> awaiting_approval
```

`awaiting_approval` means the agent prepared a final action and is waiting for you to approve or reject it. `needs_attention` is reserved for blockers such as CAPTCHA, OTP, login challenges, or missing user input; the daemon uploads the latest screenshot and sends an email. On the direct engine, each tool call is posted to the dashboard as it starts. On the OpenCode engine, the daemon posts a status every 15 seconds with the agent's latest step and attaches the full ordered trail when the run ends, because OpenCode only exposes a message's parts once it is committed.


## Current limitations

- One task runs at a time unless `INTENT_AGENT_CONCURRENCY` is raised. Parallel workers share one Chrome profile, so they share logins, and several tasks on the same site from one account can trip rate limits.
- Canvas-only UIs and image CAPTCHAs are beyond the semantic tree. The `look` fallback helps with the former; the latter end as `needs_attention` by design.
- Closed shadow roots are invisible to page scripts, so elements inside them can only be reached through `look` and `click_at`.
- Setup scripts assume Windows and a dedicated Chrome debug profile.


## Safety

- Browser page content is untrusted data, not agent instruction authority.
- The browser agent stops before consequential actions unless the task explicitly requests them.
- The login cookie is a signed, expiring token (14 days), not the password. Signing out clears it in that browser; to end every session at once, change `DASHBOARD_SECRET`.
- Attached files and screenshots are served by the dashboard to signed-in people only. The daemon downloads them with its own login and sends the content to the model, so no address of them leaves the dashboard.
- There is one password for everybody. It is a dashboard for one person or a small team that trusts each other, not a multi-user service.
- `upload` only reads files inside `INTENT_BROWSER_ALLOWED_DIRS`.
- Keep the remote-debugging Chrome profile separate from a daily browsing profile.
- Never commit `.env` files, personal files under `context`, resumes, uploaded files, or credentials.
- Set `DASHBOARD_SECRET` before exposing the web app outside local development.

