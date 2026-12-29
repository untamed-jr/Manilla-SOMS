# Handoff: where the work stands and how to continue

> **Manilla is being merged into RollCall (decided December 29, 2026). No new work happens in this project.**

## State at the merge into RollCall (December 29, 2026)

This section wins over anything older below.

- **Code:** `main` holds everything, including v0.5.0, merged and released on December 10, 2026 (pull request 27). No unfinished work or unmerged branch was found on GitHub. Start from `main`, not from the `v0.5.0` tag or download: the tag was made before the final fixes (among them the removal of the Show pictures button, showing the mailbox address only to Admins, and a slow vendor-name clean-up).
- **Checks:** `CI` and `CodeQL` passed on `main`. In the weekly `Mutation testing` run, the server part was cut off after 5 hours on all three runs since the release (December 14, 21 and 28), so it has no result; the shared and web parts passed.
- **Decisions since v0.5.0:** on December 23, 2026 the owner put the project on hold and dropped the January 1, 2027 go-live (other documents still show that date). On December 29, 2026 the owner decided to merge it into RollCall.
- **Real bills:** no record that any were entered. Nothing in this repository or the project history shows Manila installed on the office server, where the data would have been kept, and the install plan (Plan 7) was never written. The office server and the owner's own computers could not be checked.
- **Test mailbox:** no record that one was set up, so nothing has been tried on a real mailbox. The email features passed automatic tests with a stand-in mailbox and a test mail server. Whether the mail provider needs an app password is still unanswered.
- **Sample invoices and answer key:** no copies in this repository or in the project's files. The working copies of the 53 PDFs and the answer key were lost when an old machine was rebuilt in November 2026. Only the owner's own originals may remain; the key can be rebuilt from them.

Read this after `CLAUDE.md` and `AGENTS.md`. It is the single place to pick up the work in any coding tool (Claude Code, Codex, or another). It is kept current: whoever stops last updates the "Where things stand" section and commits it.

## Where Plan 4 stands (December 10, 2026)

**Plan 4 (the Inbox tray) is built, reviewed and released as `v0.5.0`, and merged into `main` on December 10, 2026 (pull request 27).** Tasks 1 to 8 are done, each reviewed (Opus for Tasks 1, 2, 4, 5; Sonnet for 3, 6, 7), and the final whole-branch Opus review approved it for merge. The owner's decisions are in the plan ("Owner's answers" and "Carry-overs from reviews"), including: photos placed inside an email stay fileable (only pictures under 50 KB with a Content-ID are hidden), an owed move is cancelled when everything filed from the email is in the Trash, "Done with this email" with nothing filed only records it, the Show pictures button was removed (remote pictures never load), and only Admins see the mailbox address.

**Not done, for whoever continues in RollCall:** the owner checklist `docs/checklists/plan-4-owner-checklist.md` against a real test mailbox (see "State at the merge into RollCall" above), and Plans 5 to 7, which are not written. Two timing flakes were seen on busy machines (`bundles/pdf.test.ts` around line 303, and intermittent `57P01` teardown messages in `real-postgres.ts`; ignore the second, re-run the first).

Known limits (also in the CHANGELOG): the open email has no "To" line; remote pictures never load; a person's own move or delete cancels an owed move before the mailbox is asked, so if that action fails the filed email stays where it is.

**Working rules, if a change here is ever asked for** (all in `CLAUDE.md` and `AGENTS.md`): subagent-driven development, models as the plan says; test first; one task per commit; run `pnpm format` before committing; push to a working branch (never to `main` directly); tell the owner in plain English which model runs.

## The owner, in short

The owner has basic AI knowledge and almost no coding knowledge. Report in plain English: what now works, what you checked, what you need from them. Never ask them to read code or run a terminal command without exact step-by-step instructions. Ask before any decision that changes what the product does. The owner wants to keep usage low: follow "Usage budget rules" in `docs/IMPLEMENTATION_PLAN.md`.

## Read order

1. `CLAUDE.md` (standing rules, commands).
2. `docs/superpowers/specs/2026-10-06-manila-design.md` (what the product does; wins over everything, including its "Amendments" of October 8 and October 12, 2026).
3. `docs/IMPLEMENTATION_PLAN.md` (the seven plans, models and effort, usage budget rules, lighter review process, automatic checks).
4. The last plan built: `docs/superpowers/plans/2026-12-08-plan-4-inbox-tray.md` (finished and merged as v0.5.0). There is no current plan.
5. `ARCHITECTURE.md` (where code belongs).

## Where things stand (update this when you stop)

- **Repository:** `untamed-jr/Manilla-SOMS` on GitHub (public since December 2026; renamed from `manilla`, and before that from `DeFiAccountant21`; GitHub redirects the old names). `main` holds everything through v0.5.0 (Plans 1, 1b, 2, 3, the DO NOT PAY hold and 4) and is protected: it changes only through a pull request with both checks green (`Types, tests, build, browser journeys` and `Server tests on PostgreSQL 16`). The standing instruction from the owner: after every finished plan, open a pull request into `main` and merge it with a merge commit once the checks are green, then tell the owner.
- **Plan 2 (phone layout and camera scan) is finished and merged.** The owner still has to try the phone checklist (`docs/checklists/plan-2-owner-checklist.md`; the real-iPhone items are steps 13 to 17). Open owner question (rare, not blocking): after Part 1 of a two-part scan saves, changing the label or pages is not guarded; default is to leave it. Plan 2 notes: migration 0008 only adds an empty `upload_key` column and index; the clock-change test pass was not run locally.
- **Moved (November 14, 2026):** the project is now continued from the company's own Claude account (Example Medical Supplies), not the owner's personal one. Nothing from the earlier personal-account sessions carries over except what is in this repository. The old private demo page and the old IT outline page were on the personal account; the IT outline now lives in `docs/it-deployment-outline.md`, and the demo is rebuilt and published again from the company account when the owner asks for it.
- **Plan 3 (the reader), `docs/superpowers/plans/2026-10-12-plan-3-the-reader.md`, 9 tasks, ends at `v0.4.0`: Manila keeps 0.x numbering, one per plan, while it is being built and only the owner tests it (owner's decision, December 7, 2026, recorded in `VERSIONING.md`); the numbered betas (`v1.0-beta.1` …) start when building is complete and employees begin testing.** All 9 tasks are done and merged as v0.4.0 (December 7, 2026). Task 1 (text with positions, in a guarded worker), 2 (picture reading with Tesseract), 3 (finding the details; on the owner's 56 real sample documents no value was wrong, and uncertain values such as a vendor shown only as a logo are left blank on purpose), 4 (the read request and per-vendor learning, commit `c50aa39`). Tasks 1 to 3 had their reviews and fixes.
- **Update, November 14 (company account):** Task 4 was reviewed (Opus, medium). Behaviour was right; three test gaps were closed (another organization never gets a learned address or hint; the audit entry holds only names of details; the reader service itself refuses a Viewer). Left open on purpose: the reading cache is keyed by organization and file, not by person (matches plan D7; ask the owner if per-person was intended), and a label like "Acct 12-345-678" is kept because only runs of 4 digits are refused. Task 5 (confirm screen) is done and reviewed (commits e0d1b30 and the fix after it); web tests 850 pass locally. Task 6 (invoice suggestions) is done and reviewed; note: when a single invoice equals the receipt amount but another choice also fits, nothing is suggested by amount (spec 5.4 says exactly one choice; plan D8 reads as preferring the single invoice, the spec wins), and a vendor with more than 30 open invoices or 6 credit memos gets no amount suggestion. Task 7's tool `pnpm read-check` is built, reviewed and tested (counts only, see README). The answer key and the 53 sample PDFs were lost when the old machine was rebuilt: the measurement waits until the owner re-uploads the samples (a helper rebuilds the key, about 5 minutes; keep everything outside the repository and delete it afterwards). Baseline from the old session's last run on 56 documents: type 56, total 56, number 54, date 55, PO 55 right, vendor 39 right and 17 blank (name only in a logo or payment note), nothing wrong anywhere; the split offer was right for all 53 files (3 hold two documents). Task 8 (split a PDF) is done and reviewed. **The repository is public** (the owner wants it in a portfolio). Secrets audit of December 1, 2026: no secrets or keys were found in the files or in any commit; the real mailbox addresses, real vendor names, the test photo's location and the company, mail host, backup service and card issuer names were then replaced with invented or generic ones (December 1, 2026); the repository history still holds the old versions, and the card wallet code (Plan 6) must never be pushed to a public repository. The owner decided on December 1, 2026 to keep the history and make the repository public. GitHub checks work again (the billing is sorted). Real runs of `pnpm read-check` now need `--org "<company name>"`. **Owner request, November 17 (built December 8, 2026 as v0.4.1: server reviewed by Opus, owner decided a hold survives the Trash and File directly asks how it was settled; screens done, phone checks pass):** the DO NOT PAY hold on open bills, written as the spec's amendment of November 17, 2026.
- **Task 9 is built and reviewed (December 7, 2026):** the six reader journeys (`e2e/reader.spec.ts`, `e2e/phone-reader.spec.ts`; the full `pnpm e2e` run passed 79 of 79 on the helper's machine), the demo's stand-in reader, the owner checklist `docs/checklists/plan-3-owner-checklist.md`, the changelog and the release as `v0.4.0`. The final review, the pull request and the merge are done. Version rule for this project (owner, December 7, 2026): 0.x releases while building, numbered betas when employees start testing.
- **Plan 4 (the Inbox tray) is built, released as v0.5.0 and merged into `main` (December 10, 2026); written December 8, 2026:** `docs/superpowers/plans/2026-12-08-plan-4-inbox-tray.md`, 8 tasks, ends at `v0.5.0`. It is built and tested with a stand-in mailbox (and a real test mail server in CI), so no real mailbox is needed until the owner checklist. Its "Questions for the owner" listed 12 points, which the owner answered (see "Owner's answers" in the plan): how Manila signs in to the mailbox (password or app password), where the mailbox password is kept, emails with several attachments, a receipt email whose attach is cancelled, what Delete does, whether opening marks an email read, whether labels show in the portal, plain-text display, when the rehab forward is offered, what to cut first if time runs short, the Inbox settings panel before Plan 5, and how forwards look. No record that these were provided; a real mailbox test needs them: a test mailbox at the mail provider and its connection details (entered into the server's settings by whoever runs the server, never pasted in chat), a RECEIVED folder in it, and the real rehab forwarding address (typed in Inbox settings).
- **Real samples are not in the repository.** The owner's 53 sample PDFs (56 documents) and their answer key were used to design the reader and stayed outside the repository; those working copies are gone. Another accuracy check needs the owner's original PDFs and a rebuilt answer key (`pnpm read-check`, which can run on the owner's own computer). Never copy anything from them into the repository, tests, plans or reports; report only counts.
- **Plans 5 to 7** are not written yet (5 search/close year/archives/settings, 6 card wallet, 7 Windows install/backups/Tailscale). Plan 7 carries known items: the secure address (HTTPS) and Tailscale, the real client address behind a proxy, installing as an app on computers, Node.js 22.18 or later, a single server process, backups to a second drive and an encrypted copy to the off-site backup service, one tested restore.
- **Automatic checks:** GitHub Actions `CI` runs types, all tests, the build, the browser journeys at computer and phone sizes, and the server tests on a real PostgreSQL 16 (`server-tests-postgres`). Read the result on the pushed commit instead of re-running everything locally. `Mutation testing` and `CodeQL` run weekly or on request once on `main`.
- **The demo:** a private page of invented data, built with `pnpm --filter @manila/web build:demo` (output `apps/web/dist-demo/index.html`). It must stay one self-contained file. To publish it as a page, strip the `<html>`, `<head>` and `<body>` wrapper tags from the built file (the page host adds its own), and replace any literal U+FFFD character with the escape `\uFFFD`. Demo sign-in: users `admin`, `filer`, `viewer`; the demo-only password is in the demo's code.
- **Release tags:** `v0.1.0` to `v0.5.0` are all on GitHub with their Releases. `v0.5.0` was tagged before the last fixes; use `main`.

## How to work (short form of the rules)

- Test first: write the failing test, watch it fail, write the code, watch it pass. One task per commit with a `feat:`, `fix:`, `test:`, `chore:` or `docs:` prefix. Do not claim something works without running the check.
- Commands: `pnpm typecheck`, `pnpm -r test`, `pnpm build`, `pnpm e2e` (see `CLAUDE.md`). Run the web tests also from a checkout path longer than usual if you touch build tests; a past test depended on the folder path.
- Risky work (originals and the file store, sign-in, money, bundles, audit, closed-year rules, hard algorithms) gets a careful review by a second session that did not write it; screen work gets a lighter review. Reviews read the diff and run targeted tests; CI runs the whole suite.
- Never put secrets in the repository. Nothing leaves the server: no invoice, receipt or card detail goes to an outside service, including AI services. Use plain letters, no accents, in invented sample names.
- Do not merge into `main` or push tags without CI being green, and tell the owner in plain English when you do.

## Starting in the company's Claude account

The first session in the company's Claude account (Claude Code on the web) started on the repository `untamed-jr/manilla`. Its first message was (history only, do not reuse; that work is finished and merged):

"Read AGENTS.md, CLAUDE.md and docs/HANDOFF.md. This project has moved to this account; nothing from earlier sessions is available except the repository. Start a working branch from `claude/nice-hamilton-o4pbh7` (it holds Plan 3, Tasks 1 to 4, not yet merged). Check that CI is green on it, then continue with the next step in docs/HANDOFF.md. Tell me which model and effort you are running on. Report in plain English."

## Continuing in Codex (or another tool) when Claude's usage runs out

1. Make sure the work is pushed: the latest state of the branch is on GitHub. Unpushed work in a cloud session can be lost.
2. In the other tool, open the repository on `main` (everything has been merged).
3. First message to the tool: "Read AGENTS.md, CLAUDE.md and docs/HANDOFF.md, then do only what the owner asks (no new work happens in this project). Report in plain English."
4. When you stop, update "Where things stand" above, commit and push, so the next session (in either tool) can continue.

The tools do not share conversation memory. Everything they need is in these files and in the plan; if something important is only in your head, write it into the plan's carry-overs or this file.

## Limit handoff procedure (either direction: Claude Code to Codex, or Codex to Claude Code)

No tool can see the owner's account usage meter. A tool finds out in one of two ways: a request fails with a usage-limit message (it usually names the time the limit resets), or the owner says they are near the limit ("handoff"). The moment either happens, do this, in this order, and do not start new work:

1. **Stop starting new helpers or tasks.** Let anything finished report; do not wait for anything that is stuck.
2. **Save unfinished work safely.** Do not leave it only in the working folder. From the repository folder: add the unfinished files (never temporary folders such as `.stryker-tmp*` or `node_modules`), commit them as `wip: <task name>, not finished: <what remains>`, and push that commit to the branch `wip/handoff` (`git push origin HEAD:wip/handoff --force-with-lease`). Finished, checked work is committed on the normal branch and pushed as usual.
3. **Update "Where things stand" above** with the exact next step, commit it on the normal branch and push it.
4. **Tell the owner in plain English**, in a short message: (a) which limit was hit and when it resets, if known; (b) that everything is saved on GitHub; (c) the exact text to paste into the other tool (below); (d) what they will see when they come back.

**Text to paste into the other tool:** "Read AGENTS.md, CLAUDE.md and docs/HANDOFF.md. If the branch `wip/handoff` exists on GitHub, fetch it and finish that unfinished work first (merge it into the working branch, then delete `wip/handoff`). Then continue with the next task in the current plan. Report in plain English."

**The tool that picks up** does step 1 of that text, finishes and commits the unfinished task properly (test first still applies: do not trust unfinished code), pushes, and deletes the `wip/handoff` branch (`git push origin --delete wip/handoff`).

**Going back** (Codex to Claude Code) is the same procedure, and the pasted text is the same. Claude Code also reads `CLAUDE.md` by itself.

**Claude Code specifically:** when any helper returns a usage-limit error, the coordinator immediately tells the owner the reset time and offers this handoff, saves the helper's unfinished files as in step 2, and resumes the same helper after the reset if the owner prefers to wait.
