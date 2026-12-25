# Evaluations

What was measured, how, and what it does not show. Every table can be rebuilt from a file in `bench/results`.

## Finding bugs

**Products.** Six invented single-page products, each with seven bugs that can be switched on one by one (`bench/bugs/apps.ts`): a ticket shop, a contact book, an invoicing tool, a clinic's booking page, a library and a timesheet. The first four existed when the results below were made; the last two were added for [the evidence test](#does-the-evidence-decide-it). The bugs are the kind a unit test misses: a fee labelled 5% and charged at 8%, "Remove" taking out the wrong row, "Cancel" saving anyway. The shop and the contact book were used while building. **The invoicing tool and the clinic were held out**: they were not used to improve anything, and the results below come from the code as it stood at commit `6899fb3`. Three earlier attempts at this benchmark were stopped within minutes, because a run on the shop had shown a fault. Those partial runs were deleted, and no change was made because of what they showed.

**Scoring without reading the report.** A judge model that decides whether a report "matches" a bug can be talked into it by good wording. So each report's steps and evidence are repeated on twins of the page:

| Where the evidence shows up | Score |
|---|---|
| On the clean page too | false |
| On the page with only bug X | it is bug X |
| Only with several bugs on at once | right, but credited to no single bug |
| Nowhere | a judge model decides, from the list of planted bugs |

The plain tester gives no evidence, so all its reports go to the judge. That makes the strict column the fairer one for comparing it with the others. How often the judge agrees with the pages is given below.

**Same conditions.** One model at low reasoning effort for testers, reviewer and judge. At most 45 steps for a tester.

### Results

Nemotron 3.5 Super (120B), 20 runs. On the pages with bugs, for each of the two held-out products: the old tester twice, the full one three times, and one team of three personas. On the bug-free pages: each tester once per product. Remarks of taste ("no search box") appear in a report but are not counted as bugs.

| reports shown | right | right, strict | bugs found | reports per bug-free page | input tokens |
|---|---|---|---|---|---|
| plain tester (before): every claim | 63% (5/8) | 63% (5/8) | 18% (5/28) | 0.00 | 47k |
| one tester: everything reported | 85% (17/20) | 75% (15/20) | 36% (15/42) | 0.50 | 214k |
| one tester: + happened again twice | 85% (17/20) | 75% (15/20) | 36% (15/42) | 0.50 | 214k |
| one tester: + reviewer agrees | 89% (16/18) | 78% (14/18) | 33% (14/42) | 0.00 | 214k |
| the same tester 3 times: proven | 89% (16/18) | 78% (14/18) | 57% (8/14) | 0.00 | 642k |
| three personas: everything reported | 95% (19/20) | 85% (17/20) | 64% (9/14) | - | 570k |
| three personas: + happened again twice | 100% (19/19) | 89% (17/19) | 64% (9/14) | - | 570k |
| three personas: + reviewer agrees | 100% (18/18) | 89% (16/18) | 57% (8/14) | - | 570k |

*Right* follows the rule above, which was set before the runs. *Right, strict* also needs the judge's agreement when the evidence takes several bugs at once, because such steps may simply not fit the clean page. *Bugs found* is out of 7 for each product and run, and *input tokens* is per product.

**What this supports**

- **Proven reports are right more often**: 34 of 36 by the rule and 30 of 36 on the strict reading, against 5 of 8 claims of the old tester. Eight claims are few, so take the size of the gap as rough.
- **Nothing was proven on the bug-free pages.** Two runs is little, but it is the test that matters most.
- **Asking for evidence did most of the work.** A tester that has to quote the page found nearly twice as many bugs per run (33% against 18%) and claimed fewer false ones. The replays and the review were built to do that filtering, and had little left to do.

**What it doesn't**

- **Two "proven" reports don't prove what they say.** Both describe a real planted bug, a due date 60 days away and a delete button that removes the wrong line. But the text they quote ("Net 30 days", "Delete line 1") is on a correct page too, so their exported tests would keep failing after a fix. The reviewer was asked whether it is a bug, not whether the quote shows it. This has since been fixed, see [the evidence test](#does-the-evidence-decide-it). The table above is from before the fix.
- **The reviewer has not earned its place.** It threw out three reports of real bugs, and on a bug-free page one wish that should not have been filed as checkable. [The later run](#the-whole-pipeline-on-the-library-and-the-timesheet) says the same.
- **Personas did not beat repetition.** Three personas and the same tester three times both found 8 of 14 bugs, for 570k and 642k tokens. The personas' proven reports were all right and the repeated tester's 16 of 18, but one team per product can't show that this is more than luck.
- **Proven is not diagnosed.** One proven report says the clinic rejects plus signs in email addresses. The page does show the wrong message, but the cause is an empty phone number.
- **It costs more**: between four and five times the old tester's input tokens for one tester, about twelve times for a team.
- **Shortening does little here**: 15.6 steps become 13.0 on average. Most of these bugs need much of the journey, and it stops after 16 tries.

Read by hand, all 36 proven reports point at a planted bug.

**Three of the 20 runs were cut short.** A run may last 25 minutes, and time spent waiting for a busy provider counted towards that. It hit two of the single tester's runs and one persona, all on the invoicing tool, so they may have found less than they could have. It was noticed only later, and the benchmarks no longer have that limit.

**In fairness to the old tester:** one of its runs described a real bug in prose instead of the JSON it was asked for, and scored nothing. Another blamed the email field for the missing phone number and was scored as wrong, while the same mistake by a persona was credited, because its evidence led to the right bug. On a bug-free page it made one false claim that isn't counted, because it called it a matter of taste.

**The judge** agreed with the pages on 17 of the 23 reports the pages can decide, which is why the pages come first.

### Does the evidence decide it?

Now a second question follows the review: would a page without the bug still show this evidence? If so, the quote is replaced by one that would be gone, or the report is called *weak* and gets no exported test.

To measure only that step, every planted bug is reported twice by a script (`bench/bugs/quotes.ts`): once with evidence that shows the bug, and once with a line that the buggy page **and** its clean twin both show. The first should stay proven. The second should be given a quote that tells the two pages apart, or be called weak. The clean page decides whether a new quote does, not the model.

| | good evidence kept | useless evidence caught | of those, given a better quote |
|---|---|---|---|
| **Library and timesheet, never used while building**, main model | 14 of 14 | 14 of 14 | 7 |
| The same, small model (30B) | 12 of 14 | 13 of 14 | 4 |

All 14 useless quotes happened again twice in a clean browser, so without this step each would have counted as proven as soon as the reviewer agreed that the bug is one.

- **What was tuned, and on what.** The first version was tried on the four older products and got 48 of 52 finished cases right. Its misses led to three rules in code: a quote that is part of the corrected text stays, so does the name of a button the tester pressed, and a click that does nothing needs no quote. The version measured above was committed before the first run on the two new products.
- **One interrupted run.** A first run on the new products was stopped after 11 cases, because abandoned requests were blocking the queue to the provider. It had 10 right; in the eleventh the provider never answered. It is kept in `quotes-held-out-interrupted.json`, and the run above started again from zero.
- **These quotes are made by a rule**, and are often plainer than the ones a tester gets wrong. The next section shows the whole pipeline.

### The whole pipeline on the library and the timesheet

The same setup as the first table, with the evidence check in it: one tester, two runs on each page with bugs and two on each bug-free page.

| reports shown | right | bugs found | reports per bug-free page |
|---|---|---|---|
| everything reported | 8 of 8 | 25% (7/28) | 0.00 |
| + happened again twice | 8 of 8 | 25% (7/28) | 0.00 |
| + reviewer agrees | 7 of 7 | 21% (6/28) | 0.00 |
| + evidence decides it (proven) | 3 of 3 | 11% (3/28) | 0.00 |

- **Every proven report is right, but the evidence check was far too strict.** Four of seven real bugs were called weak. Only one of the four quotes really was useless.
- **Two of them were a mistake in my own rule.** Both reports say that "Cancel hold" does nothing, and quote the button's name. The rule was that a button's name proves nothing. Now, when the button was the last thing clicked and the page didn't change, code uses that as the evidence.
- **One was an unfinished answer.** The model used up its allowance thinking, twice. The second try now gets three times the room.
- **After these two fixes, the same eight reports were proven again: seven of eight came out as proven**, each with evidence that is gone on the bug-free page. The eighth is the useless quote. That shows the mistakes are fixed. It is not a new result: these products are no longer unseen, and no other tester runs were made. `bench/bugs/reprove.ts`, `reproved-held-out-2.json`.
- **The reviewer contradicts itself.** It refused "a long note is cut off" the first time and accepted the same report the second time. On the four products kept out of development it has thrown out four real bugs and stopped one wish.
- **Runs that don't count.** Two rounds were not usable, and both are kept. In the first, a tester "proved" a bug on the bug-free library: a book billed as ten days late before it was due. It was right. The page had fixed dates in it, and nobody had planted that. The dates now count from the current day (`bugs-held-out-2-stopped.json`). In the second, four of the eight runs were ended by the 25-minute clock while they waited for the provider. Those four were done again, whatever they had found (`bugs-held-out-2-cut.json`; the table with them in it had 5 of 5 proven reports right and 18% found).

**With the small model** (Nemotron 3 Nano Omni, 30B) an earlier version found no planted bug at all in its first runs. Testing needs a stronger model than filling in forms does.


## Somebody else's benchmark: WebTestBench

[WebTestBench](https://arxiv.org/abs/2603.25226) holds 100 web apps written by AI, each with a checklist that people went through and marked. A tester gets the app and finds out what is broken. `bench/webtestbench/run.ts` runs it with this project's tester and with the benchmark's own approach, a tester with Playwright MCP and the benchmark's prompt.

**The sample was fixed before the first run:** the first app of each of the seven categories, leaving out app 1, which the adapter was built with. Both testers get the same checklist, written once by the model, the same model and at most 60 steps. The score comes from the benchmark's own program, unchanged.

**Main model** (Nemotron 3.5 Super, 120B), first sample, 7 apps, one run each:

| | precision | recall | F1 | input tokens per app |
|---|---|---|---|---|
| This project, everything it reports | 44% | 12% | 18% | 495k |
| This project, proven reports only | 0% | 0% | 0% | 495k |
| Playwright MCP with the benchmark's prompt | 47% | 32% | 33% | 1,303k |
| *Marking every item as broken, without looking* | 23% | 38% | 27% | 0 |

- **This project lost.** Counted over all seven apps, it found 5 of the 22 broken items that could be scored, with 10 wrong reports. Playwright MCP found 14 of 22, with 31 wrong ones. Both are right about as often when they report something. This project used well under half the tokens.
- **Nothing was proven, and the cause was in the tool, not in the apps.** On the first four apps, 10 of 16 reports failed because their steps could not be replayed: buttons without a name, and links in a page header that the recorder had forgotten. Most of the others were thrown out because "the page never states" a rule. The tester had that rule on its checklist, and the reviewer was never shown the checklist.
- **All three are fixed since**, each with a test. The table is from before those fixes and stays as it is.
- Four of this project's seven runs and six of the other's used up all 60 steps, so more steps might change both.
- An earlier attempt with this model was thrown away, because a 25-minute clock had ended runs that were waiting for the provider.

**Main model, second sample**, the next app of every category, with those fixes, 7 apps, one run each:

| | precision | recall | F1 | input tokens per app |
|---|---|---|---|---|
| This project, everything it reports | 45% | 21% | 28% | 446k |
| This project, proven reports only | 7% | 3% | 4% | 446k |
| Playwright MCP with the benchmark's prompt | 35% | 31% | 32% | 1,840k |
| *Marking every item as broken, without looking* | 37% | 56% | 44% | 0 |

- **It still finds less.** Over all seven apps it found 8 of the 35 broken items that could be scored, with 10 wrong reports. Playwright MCP found 15 of 35, with 29 wrong ones. This project was right more often and used a quarter of the tokens. Neither beat the last row on F1.
- **Proven has to mean right, and here it did not.** Four reports were proven: one right, two wrong, one with nothing in the people's list to compare it with.
  - One said a list "omits partial overlap status". No meeting in that app overlapped partly, so there was nothing to show. This was the reviewer's mistake.
  - One said a product shows five ratings instead of exactly three. The owner had asked for ratings "for example design, performance, value"; the checklist, which the model wrote, had made "exactly" of it. The proof was true to the checklist, and the checklist was wrong.
- **Most finds never got as far as a proof.** 23 of 35 entries came without evidence. The tester wrote down what failed and only filed it at the end, when the page was gone or the steps had run out. Three more could not be repeated because the tester had made up a password to register, and the recorder doesn't write passwords down.
- **These are changed since, and no sample has been run with the changes:** the tester is told to file while it still has ten steps, and is asked once about bugs it only lists; passwords made up while testing are kept in memory until the proof is done; and the reviewer asks whether a missing warning had any reason to be there (`bench/missing-check.ts`). Whether that helps on new apps is open.
- **The reviewer's new instructions were checked on known cases, which is not the same as unseen ones.** On eight made-up products, asked three times each, it accepted 2 of 12 reports of things that were not really missing, both about one ambiguous invoice list, and all 12 real omissions. One of the products is the example in the instructions. Without the rule it accepted 2 of 3, in a run that was cut short. The first wording of the rule had made it refuse a real bug in the demo 4 times out of 4, so it was narrowed. The four real bugs in the demo are now accepted 16 times out of 16, and the one unfounded report 0 times out of 12. Proving the 8 saved reports from the held-out products again gave the same 7 of 8 as before (`bench/results/reproved-held-out-2-again.json`).
- The first start of this sample produced nothing: six apps had not been downloaded and one checklist came back empty. The runs also reached the two-hour limit of the machine they ran on. Finished apps were kept, unfinished ones were started again from the beginning.

**Small model** (Nemotron 3 Nano Omni, 30B), first sample, one run each:

| | precision | recall | F1 | input tokens per app |
|---|---|---|---|---|
| This project, everything it reports | 0% | 0% | 0% | 511k |
| Playwright MCP with the benchmark's prompt | 32% | 40% | 35% | 1,021k |
| *Marking every item as broken, without looking* | 29% | 45% | 34% | 0 |

- **This project's tester is useless with a model this small.** It reported one broken item on seven apps, a missing registration page, and the people's list has no item for that, so it doesn't count either way. It has to see a fault, quote it and file it, and the small model rarely gets that far.
- **The other result is no better than not looking.** It marked 115 of 134 items as broken. In this benchmark an item that isn't ticked counts as broken, so an unfinished checklist scores. That is why the last row is there.

**Read with care:** fourteen apps of 100 and one run each. The published scores come from other models and from the testers' own checklists, so they can't be set beside these. The same model wrote the checklists and matched them to the people's lists. About half of the people's items were matched, and only those count. Pictures from unsplash.com were blocked here, for both testers.

## Compared with other browser tools

`bench/compare` gives five tools the same 14 everyday tasks (book the right flight, remove the right user, order two things to one address), with the same model, effort and step limit, on a local practice site. The site's server records what really happened, and code scores that. The five "added later" tasks were written after the work on speed was finished.

Every tool talks to the model through one meter that counts calls and tokens and paces requests. Waiting for the provider is not counted as the tool's time. Playwright MCP and Chrome DevTools MCP are tool sets rather than agents, so they run in this project's own loop with a neutral prompt.

### Main model

Nemotron 3.5 Super (120B), low effort, one round of 14 tasks. "Before" is this project before the rebuild. Only task runs that every tool finished are counted, so that all five are judged on the same ones. 75 runs were usable; 7 more were left out because the provider dropped a request.

| Tasks used while building (8 runs each) | done right | median time | model calls | input tokens | output tokens |
|---|---|---|---|---|---|
| **This project** | 8 of 8 | 15 s | 3 | 10.1k | 844 |
| This project, before | 6 of 8 | 20 s | 6 | 22.5k | 1,084 |
| Playwright MCP | 8 of 8 | 38 s | 12 | 115.7k | 1,605 |
| Chrome DevTools MCP | 7 of 8 | 39 s | 8.5 | 115.5k | 848 |
| browser-use | 8 of 8 | 26 s | 7 | 39.9k | 1,361 |

| Tasks added later (4 runs each) | done right | median time | model calls | input tokens | output tokens |
|---|---|---|---|---|---|
| **This project** | 4 of 4 | 8 s | 2.5 | 8.2k | 521 |
| This project, before | 4 of 4 | 20 s | 5 | 14.7k | 1,012 |
| Playwright MCP | 3 of 4 | 31 s | 12 | 91.1k | 1,412 |
| Chrome DevTools MCP | 4 of 4 | 15 s | 6.5 | 86.3k | 718 |
| browser-use | 4 of 4 | 12 s | 4.5 | 16.1k | 710 |

**What this supports:** with this model, about half the input tokens of the old version and roughly a tenth of Playwright MCP's, at no loss of correctness that this many runs could show.

**What it doesn't:** that this project is more reliable. Twelve runs a tool is too few to tell 12 of 12 from 11 of 12.

**One failure of ours is outside the tables.** On "compare plans" it pressed "Start trial" on two plans. The task isn't counted because browser-use's run of it was lost. The cause was in the tool: element numbers restarted on every page, so `[2]` was "Start trial" on both plan pages. Numbers are now never reused within a session. That fix came after this round, so the tables above describe the version before it.

**Checked again after the later changes** (sign-in, evidence check, the split of the engine and the browser actions into modules): 14 of 14, one run each, median 3 model calls and 10.4k input tokens. Four of the 14 had to be started twice, because the provider had answered none or one of their requests within ten minutes; no run that got its answers failed. The provider was so busy that day that the times say nothing, and no other tool was run. Files: `everyday-after-first.json` and `everyday-after.json`.

### Small model

Nemotron 3 Nano Omni (30B), low effort, two rounds of the same 14 tasks, after the element-number fix. 140 runs, none left out.

| Tasks used while building (18 runs each) | done right | median time | model calls | input tokens | output tokens |
|---|---|---|---|---|---|
| **This project** | 13 of 18 | 29 s | 4 | 16.8k | 2,091 |
| This project, before | 2 of 18 | 63 s | 5 | 14.7k | 4,385 |
| Playwright MCP | 14 of 18 | 82 s | 15 | 113.4k | 4,932 |
| Chrome DevTools MCP | 8 of 18 | 106 s | 20 | 293.4k | 7,317 |
| browser-use | 1 of 18 | 72 s | 25 | 169.7k | 3,695 |

| Tasks added later (10 runs each) | done right | median time | model calls | input tokens | output tokens |
|---|---|---|---|---|---|
| **This project** | 8 of 10 | 31 s | 3 | 10.0k | 1,784 |
| This project, before | 8 of 10 | 30 s | 5 | 14.2k | 2,072 |
| Playwright MCP | 8 of 10 | 48 s | 8.5 | 63.5k | 3,155 |
| Chrome DevTools MCP | 5 of 10 | 59 s | 6.5 | 84.4k | 3,743 |
| browser-use | 5 of 10 | 60 s | 25 | 133.6k | 3,019 |

**This project and Playwright MCP are equally reliable here**: 21 and 22 of 28. The difference is cost: about a seventh of the input tokens, and between a third and two thirds of the time.

**Our seven failures.** Five were wrong choices by the model: starting a trial of the wrong plan before the right one (twice), saving or removing the wrong row and then the right one (twice), and a wrong basket. In the other two the model sent an empty reply halfway and our loop took that for "finished". It now asks once more; that fix came after these runs and has not been measured.

**browser-use suffers most from the small model.** It has the model write short Python programs against its own helpers, and this model kept calling helpers that don't exist. With the main model it did all 12.

### Speed of the tools alone

`bench/speed.ts` takes the model out. The same 15 practice pages, four times each, one tool after another on the same machine and Chromium. Every step ends with the page as a model would get it.

| Median | This project | Playwright MCP | Chrome DevTools MCP |
|---|---|---|---|
| Open a page and read it | 854 ms | **50 ms** | 134 ms |
| Read it again | 8 ms | 6 ms | 6 ms |
| Type into a field and read the page | 238 ms | **37 ms** | 250 ms |
| Size of the page view | **620 characters** | 2,635 | 2,138 |
| Size of all 15 views | **17k characters** | 63k | 50k |

- **This project is the slowest at opening a page, on purpose.** It waits until the page has been quiet for 400 ms, then another 400 ms in case a login page redirects late. On these small local pages that is all waste. Whether less would do on slow real sites has not been measured, so it stays.
- **Whole tasks are still faster** (the tables above), because a model step takes seconds. A smaller page and fewer steps save more than the waiting costs.
- **Proving a bug again** takes 1.8 s at the median and 4.8 s at most, for a clean browser and 5 steps on average (14 of the 42 planted bugs). No model is involved. Opening the page is almost half of the median.

The practice pages are small and local. These numbers say how much each tool adds, not how fast a real site is. File: `speed.json`.

## Checks without a model

These run in CI in about two minutes, in a real headless Chrome (`npm run test:browser`).

| Check | What it shows | Result |
|---|---|---|
| Planted bugs (6 products) | Each of the 42 bugs shows with its switch on, and not on the clean page | 42 of 42 |
| Exported tests | Each bug's exported Playwright test fails on the buggy page and passes on the clean one | 42 of 42 |
| Controls | 29 kinds of widget: portaled dropdowns, iframes, shadow DOM, date pickers, masks | 29 of 29 |
| Reading | Small pages that each hide one thing a person would see at a glance | 20 of 21; closed shadow roots are not readable |
| Record and replay | Record, replay, repair, approval and safety on a job application | pass |
| Behind a login | Signed in once by hand, every clean browser starts signed in; testers can't sign out; a session that ended is noticed | pass |
| Dashboard | On one machine without accounts: login, private files, one task to one of four workers, everything kept after a restart | pass |

**One hour without a break.** `bench/soak.ts` repeats the proof of every planted bug, on its buggy page and on the clean one, 84 cases in turn with two at a time. In 60 minutes that was 2,199 proofs with no wrong answer. Chrome stayed at about 1.3 GB with 3 tabs open, the browser tools went from 228 MB after five minutes to 240 MB, and no process was left over. One machine, one hour, no model: it says that the browser part doesn't leak, not that a provider stays up.

## What none of this shows

- **How it does on the other 86 apps of WebTestBench.** Open. It takes a day or more at this provider's limits.
- **How it does on a real product, over time.** Open. That takes a team that uses it on its own product, not another benchmark.
- **How it compares with commercial AI testers.** Out of scope. They need paid accounts, change without notice, and publish no results that could be repeated.
- **Whether a different reviewer helps.** Open. Tester, reviewer and judge are the same model here, so they share blind spots. A smaller model from the same maker is not the answer: it got the evidence question wrong more often.
- **Anything about other providers.** Open, needs a second paid key. All new live runs used two open models from one provider, at low reasoning effort.
- **Small differences.** With this many runs, a gap of one or two results is noise.

## Earlier measurements

Measured in September and October 2026 with OpenAI models, on earlier versions of the code, and not repeated since. They explain why some things are the way they are. They come from the scripts in `bench/`, through the daemon's own code path, on local practice sites unless a site is named.

### Model and tool comparison (job application)

`bench/run.ts` runs one realistic application journey: cookie dialog, Apply opens a new tab, guest sign-in, then a 3-step form with a custom combobox, hidden file input, styled checkboxes and validation, then submit. It scores the 18 fields the fixture server actually received.

| Config | Result | Time | Tool calls | Cost |
| --- | --- | --- | --- | --- |
| **intent-browser + gpt-6-luna (low), direct engine** | **18/18, submitted (6 of 6 runs)** | **20–26s** | 7 | **$0.001** |
| intent-browser + gpt-6-luna (low), through OpenCode | 18/18, submitted | 42–75s | 9–15 | $0.002–0.004 |
| intent-browser + gpt-6-luna (none / medium), through OpenCode | 18/18, submitted | 58–63s | 9–11 | $0.002–0.003 |
| intent-browser + gpt-5.4-mini | 18/18, submitted | 88s | 17 | $0.030 |
| intent-browser + gpt-4o-mini | not submitted | 276s (hit the step cap) | 59 | $0.078 |
| intent-browser + gpt-4.1-mini / gpt-5-mini / gpt-5.4-nano | not submitted | 57–83s | 11–15 | $0.008–0.016 |
| chrome-devtools-mcp + gpt-4o-mini (previous tool) | not submitted | 92s | 14 | $0.013 |

`gpt-6-luna` is the default: it is the only model that finished every run, and it is also among the cheapest. Reasoning effort made no measurable difference. The rows other than the first were measured through OpenCode, before the direct engine existed.

### Speed work (complex task)

`bench/zoo-agent.ts` gives the agent one natural-language task covering about 20 awkward widgets on one page: portaled dropdowns, a calendar, iframes, a hover menu, an infinite list, slow content and more. It is scored on 25 checks, including two actions it must *not* take.

| Change | Time | Tool calls | Cost |
| --- | --- | --- | --- |
| Starting point | 215–344s | 28–45 | $0.011–0.020 |
| React-Select value shown in the state; `click_text` scrolls lazy lists; "trust the state" prompt | 111–122s | 13–16 | $0.005 |
| Label-targeted actions (reveal and fill in one call); calendar driven by `fill`; `click_text` matches `aria-label` | 68–91s | 6–9 | $0.003 |
| Direct engine (the daemon runs the model loop itself, no OpenCode) | **28–41s** | **3–6** | **$0.001–0.002** |

All of these runs scored 25/25. What the traces showed:

- **Model steps dominate.** Each model step takes about 3–5s, while browser work for the whole task is under 25s. The changes above cut the steps, mostly by removing retries caused by the tool under-reporting what had worked.
- **Covered Chrome windows stall every action.** When another app covers Chrome, Chrome stops rendering the page (`visibilityState: hidden`, no `requestAnimationFrame`). Puppeteer's `click()` waits on an IntersectionObserver, so every click hung until the 60s CDP timeout. intent-browser now enables focus emulation on every tab it works in, and Chrome is launched with the anti-throttling flags.
- **Extensions cost about 1.5s per navigation.** With a copied everyday profile (about 30 extensions), the median navigation took 1,602ms, against 87–145ms without extensions. The launcher now uses `--disable-extensions`; logins still work because they live in cookies.
- **Waiting for "network idle" was waiting on analytics.** Settling now only counts document, XHR/fetch, script and stylesheet requests, and ignores anything open longer than 1.5s.

### Engines

For OpenAI models the daemon runs the model loop itself (`apps/daemon/src/direct.ts`) against the Responses API and calls intent-browser over MCP. Other providers, and follow-ups to sessions that started in OpenCode, still go through OpenCode. On the same complex task and model:

| | Direct engine | Through OpenCode |
| --- | --- | --- |
| Time | 28–41s | 86–105s |
| Output tokens | about 1,000 | about 3,300 |
| Cost | $0.001–0.002 | $0.003–0.004 |
| Steps on the dashboard | Each one as it happens | After the run finishes |
| Tool start-up | Once, about 3s, kept alive between tasks | Per server start |

Two things only showed up once the loop was ours. The model has no clock, so the engine tells it today's date (without it, "the 15th of next month" was booked in July during October). And after a long batch the model sometimes reported items done that had failed, so a failed or skipped action is now announced on the first line of the result, and the prompt requires a final check of every requested item.

State diffs after each action were built and measured, then left off by default (`INTENT_BROWSER_DIFF=1` enables them). They saved no time, because cached input is nearly free, and cost accuracy: 4 of 6 runs were perfect with diffs against 6 of 6 without, because the full state is what the model checks its work against.

### Parallel workers

`INTENT_AGENT_CONCURRENCY=N` runs N tasks at once, each in its own tab of the same Chrome with its own tool process. `bench/parallel.ts` runs N copies of the complex task together:

| Workers | Wall clock | Task time | Throughput | All 25 checks passed |
| --- | --- | --- | --- | --- |
| 1 | 28–41s | 28–41s | 1× | 4 of 4 runs |
| 3 | 56s | 133s | 2.4× | 3 of 3 tasks |
| 5 | 59s | 225s | 3.8× | 5 of 5 tasks |

Getting background tabs to behave like the selected one took three fixes, each found with the deterministic zoo test run concurrently:

- **Focus emulation per frame.** A cross-origin iframe has its own renderer process and session, which the page's focus emulation doesn't reach.
- **Clicks sent to the frame's own session.** Chrome routes a page-level click into a cross-origin frame by hit-testing the displayed surface, which a background tab doesn't have. The click was reported done and never arrived.
- **Screenshots through CDP.** Puppeteer's `page.screenshot()` activates the tab first, so workers kept stealing the foreground from each other.

Limits: workers share one Chrome profile, so they share logins and cookies. Several tasks against the same site from one account can trip rate limits or bot detection. Tasks on the OpenCode engine still run one at a time. Background tabs run slower than the selected tab: a 25-action batch took 12s in the selected tab and 20–29s in the others, and starting Chrome with the anti-throttling flags did not measurably change that. Parallel runs were verified on one long-running Chrome; on a freshly started second Chrome, a few runs lost an input (an Enter key press, an iframe field) for reasons not yet traced, so concurrency stays opt-in.

### Real sites

- LeetCode Two Sum: the agent opened the problem, switched the Monaco editor to Python3, wrote a solution and submitted it. It was accepted (65/65 test cases) in 78s for $0.0025.
