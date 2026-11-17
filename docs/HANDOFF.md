# Handoff: where the work stands and how to continue

Read this after `CLAUDE.md` and `AGENTS.md`. It is the single place to pick up the work in any coding tool (Claude Code, Codex, or another). It is kept current: whoever stops last updates the "Where things stand" section and commits it.

## The owner, in short

The owner has basic AI knowledge and almost no coding knowledge. Report in plain English: what now works, what you checked, what you need from them. Never ask them to read code or run a terminal command without exact step-by-step instructions. Ask before any decision that changes what the product does. The owner wants to keep usage low: follow "Usage budget rules" in `docs/IMPLEMENTATION_PLAN.md`.

## Read order

1. `CLAUDE.md` (standing rules, commands).
2. `docs/superpowers/specs/2026-10-06-manila-design.md` (what the product does; wins over everything, including its "Amendments" of October 8 and October 12, 2026).
3. `docs/IMPLEMENTATION_PLAN.md` (the seven plans, models and effort, usage budget rules, lighter review process, automatic checks).
4. The current plan: `docs/superpowers/plans/2026-10-12-plan-3-the-reader.md`. Work task by task, in order.
5. `ARCHITECTURE.md` (where code belongs).

## Where things stand (update this when you stop)

- **Repository:** `untamed-jr/manilla` on GitHub (the account was renamed from `DeFiAccountant21`; GitHub redirects the old name). `main` holds version 0.3.0-beta (Plans 1, 1b and 2, merged as pull request 2). Unmerged work is on the branch `claude/nice-hamilton-o4pbh7` (Plan 3, Tasks 1 to 4): a new session starts its own branch from that branch, not from `main`. The standing instruction from the owner: after every finished plan or milestone, open a pull request into `main` and merge it with a merge commit once CI is green, then tell the owner; after a merge, restart the working branch from `main`.
- **Plan 2 (phone layout and camera scan) is finished and merged.** The owner still has to try the phone checklist (`docs/checklists/plan-2-owner-checklist.md`; the real-iPhone items are steps 13 to 17). Open owner question (rare, not blocking): after Part 1 of a two-part scan saves, changing the label or pages is not guarded; default is to leave it. Plan 2 notes: migration 0008 only adds an empty `upload_key` column and index; the clock-change test pass was not run locally.
- **Moved (November 14, 2026):** the project is now continued from the company's own Claude account (Sherman Oaks Medical Supplies), not the owner's personal one. Nothing from the earlier personal-account sessions carries over except what is in this repository. The old private demo page and the old IT outline page were on the personal account; the IT outline now lives in `docs/it-deployment-outline.md`, and the demo is rebuilt and published again from the company account when the owner asks for it. Work was paused before the move: start only when the owner says so.
- **Plan 3 (the reader), `docs/superpowers/plans/2026-10-12-plan-3-the-reader.md`, 9 tasks, ends at `0.4.0-beta`.** Done and pushed: Task 1 (text with positions, in a guarded worker), 2 (picture reading with Tesseract), 3 (finding the details; on the owner's 56 real sample documents no value was wrong, and uncertain values such as a vendor shown only as a logo are left blank on purpose), 4 (the read request and per-vendor learning, commit `c50aa39`). Tasks 1 to 3 had their reviews and fixes.
- **Update, November 14 (company account):** Task 4 was reviewed (Opus, medium). Behaviour was right; three test gaps were closed (another organization never gets a learned address or hint; the audit entry holds only names of details; the reader service itself refuses a Viewer). Left open on purpose: the reading cache is keyed by organization and file, not by person (matches plan D7; ask the owner if per-person was intended), and a label like "Acct 12-345-678" is kept because only runs of 4 digits are refused. GitHub checks cannot start until the billing on `untamed-jr` is fixed, so CI is unconfirmed; the full server tests (932) pass locally. Task 5 (confirm screen) is done and reviewed (commits e0d1b30 and the fix after it); web tests 850 pass locally. Task 6 (invoice suggestions) is done and reviewed; note: when a single invoice equals the receipt amount but another choice also fits, nothing is suggested by amount (spec 5.4 says exactly one choice; plan D8 reads as preferring the single invoice, the spec wins), and a vendor with more than 30 open invoices or 6 credit memos gets no amount suggestion. Task 7's tool `pnpm read-check` is built, reviewed and tested (counts only, see README). The answer key and the 53 sample PDFs were lost when the old machine was rebuilt: the measurement waits until the owner re-uploads the samples (a helper rebuilds the key, about 5 minutes; keep everything outside the repository and delete it afterwards). Baseline from the old session's last run on 56 documents: type 56, total 56, number 54, date 55, PO 55 right, vendor 39 right and 17 blank (name only in a logo or payment note), nothing wrong anywhere; the split offer was right for all 53 files (3 hold two documents). Next: Task 8 (split a PDF; Opus, high; needs the owner's choice of how to run Opus), then Task 9 and the final review. The owner has said to carry on without CI until the billing is sorted; no merge into main until checks have run once. **Owner request, November 17 (decided, not built):** the DO NOT PAY hold on open bills, written as the spec's amendment of November 17, 2026. Build it as its own task after Plan 3 (server first: a hold stored with who asked, notes, who and when; refused when bundling or attaching; Clear hold with a settled-how note; audit entries; then the screen), with its own review because it guards what gets paid. Older note follows.
- **Next step when work resumes (older):** Task 4 has NOT been reviewed yet (its reviewer was stopped). CI was green on the branch's last commit apart from one timing check, fixed in the move commit; confirm CI is green before anything else. Start one Opus medium reviewer on commit `c50aa39` (focus: the read saves nothing and writes no audit entry; a Viewer is refused; every query filters by organization_id; hints are written in the document's own transaction; the cache is keyed by organization and user; migration 0009 is safe; also run on a real PostgreSQL 16). Fix its findings, then build Task 5 (the confirm screen), 6, 7 (the accuracy check; needs the owner's sample files again if the session's scratch folder is gone), 8 (split a PDF that holds more than one document), 9 (journeys, owner checklist, release 0.4.0-beta). Then the final whole-branch review, a green CI run, a pull request into `main`, and a merge.
- **`PROJECT_BULLETIN.yml`** feeds the owner's Project Bulletin dashboard. Keep its `status`, `current_focus`, `next_action` and `updated_at` current when work stops.
- **Real samples are not in the repository.** The owner's 53 sample PDFs (56 documents) and their answer key were used to design the reader and stayed outside the repository; the copies in the old session were deleted. Task 7 (the accuracy check) needs them again: ask the owner to upload the zip to that session (or to run `pnpm read-check` on their own computer once Task 7 is built). Never copy anything from them into the repository, tests, plans or reports; report only counts.
- **Plans 4 to 7** are not written yet (4 Inbox tray, 5 search/close year/archives/settings, 6 card wallet, 7 Windows install/backups/Tailscale). Plan 7 carries known items: the secure address (HTTPS) and Tailscale, the real client address behind a proxy, installing as an app on computers, Node.js 22.18 or later, a single server process, backups to a second drive and an encrypted copy to iDrive, one tested restore.
- **Automatic checks:** GitHub Actions `CI` runs types, all tests, the build, the browser journeys at computer and phone sizes, and the server tests on a real PostgreSQL 16 (`server-tests-postgres`). Read the result on the pushed commit instead of re-running everything locally. `Mutation testing` and `CodeQL` run weekly or on request once on `main`.
- **The demo:** a private page of invented data, built with `pnpm --filter @manila/web build:demo` (output `apps/web/dist-demo/index.html`). It must stay one self-contained file. To publish it as a page, strip the `<html>`, `<head>` and `<body>` wrapper tags from the built file (the page host adds its own), and replace any literal U+FFFD character with the escape `\uFFFD`. Demo sign-in: users `admin`, `filer`, `viewer`, password `demo-password` (demo only; never used anywhere real).
- **Release tag:** `v0.2.0-beta` exists only in the Claude environment, and `v0.3.0-beta` has not been created; tag pushes were blocked there. If you can push tags, tag the merge commit of each release (or create a release on the GitHub website).

## How to work (short form of the rules)

- Test first: write the failing test, watch it fail, write the code, watch it pass. One task per commit with a `feat:`, `fix:`, `test:`, `chore:` or `docs:` prefix. Do not claim something works without running the check.
- Commands: `pnpm typecheck`, `pnpm -r test`, `pnpm build`, `pnpm e2e` (see `CLAUDE.md`). Run the web tests also from a checkout path longer than usual if you touch build tests; a past test depended on the folder path.
- Risky work (originals and the file store, sign-in, money, bundles, audit, closed-year rules, hard algorithms) gets a careful review by a second session that did not write it; screen work gets a lighter review. Reviews read the diff and run targeted tests; CI runs the whole suite.
- Never put secrets in the repository. Nothing leaves the server: no invoice, receipt or card detail goes to an outside service, including AI services. Use plain letters, no accents, in invented sample names.
- Do not merge into `main` or push tags without CI being green, and tell the owner in plain English when you do.

## Starting in the company's Claude account

The first session in the company's Claude account (Claude Code on the web) starts on the repository `untamed-jr/manilla`. Its first message:

"Read AGENTS.md, CLAUDE.md and docs/HANDOFF.md. This project has moved to this account; nothing from earlier sessions is available except the repository. Start a working branch from `claude/nice-hamilton-o4pbh7` (it holds Plan 3, Tasks 1 to 4, not yet merged). Check that CI is green on it, then continue with the next step in docs/HANDOFF.md. Tell me which model and effort you are running on. Report in plain English."

## Continuing in Codex (or another tool) when Claude's usage runs out

1. Make sure the work is pushed: the latest state of the branch is on GitHub. Unpushed work in a cloud session can be lost.
2. In the other tool, open the repository on the branch `claude/nice-hamilton-o4pbh7` (or `main` if everything has been merged).
3. First message to the tool: "Read AGENTS.md, CLAUDE.md and docs/HANDOFF.md, then continue with the next task in the current plan. Report in plain English."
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
