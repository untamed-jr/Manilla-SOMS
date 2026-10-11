# Handoff: where the work stands and how to continue

Read this after `CLAUDE.md` and `AGENTS.md`. It is the single place to pick up the work in any coding tool (Claude Code, Codex, or another). It is kept current: whoever stops last updates the "Where things stand" section and commits it.

## The owner, in short

The owner has basic AI knowledge and almost no coding knowledge. Report in plain English: what now works, what you checked, what you need from them. Never ask them to read code or run a terminal command without exact step-by-step instructions. Ask before any decision that changes what the product does. The owner wants to keep usage low: follow "Usage budget rules" in `docs/IMPLEMENTATION_PLAN.md`.

## Read order

1. `CLAUDE.md` (standing rules, commands).
2. `docs/superpowers/specs/2026-10-06-manila-design.md` (what the product does; wins over everything, including its "Amendments, October 8, 2026").
3. `docs/IMPLEMENTATION_PLAN.md` (the seven plans, models and effort, usage budget rules, lighter review process, automatic checks).
4. The current plan: `docs/superpowers/plans/2026-10-10-plan-2-phone-and-camera.md`. Work task by task, in order.
5. `ARCHITECTURE.md` (where code belongs).

## Where things stand (update this when you stop)

- **Repository:** `DeFiAccountant21/manilla` on GitHub. `main` holds version 0.2.0-beta (Plan 1 and Plan 1b); this branch is at 0.3.0-beta (Plan 2). Work continues on the branch `claude/nice-hamilton-o4pbh7`. The standing instruction from the owner: after every finished plan or milestone, open a pull request into `main` and merge it with a merge commit once CI is green, then tell the owner; after a merge, restart the branch from `main`.
- **Plan 2 (phone layout and camera scan), 11 tasks, ends at 0.3.0-beta (all 11 done):**
  - Done and pushed: Tasks 1 (scans and safe retries on the server, with the PDF guard), 2 (phone frame), 3 (dialogs and keyboards), 4 (lists on a phone), 5 (iPhone app look), 6 (scan building blocks), 7 (page finder), 8 (straighten and trim), both reviewed and approved.
  - Done: 9 (scan pages inside Add document; reviewed, approved), 10 (a scan demo without a camera), 11 (phone journeys in `e2e/phone-scan.spec.ts`, the owner checklist `docs/checklists/plan-2-owner-checklist.md`, CHANGELOG, README and design documents, version `0.3.0-beta`). Open question for the owner (rare, not blocking, also in the checklist): after Part 1 of a two-part scan saves, changing the label or pages is not guarded (Part 2 would get a different label, or Part 1 would save twice). Next: the final whole-branch review of Plan 2 (Opus, high), then the merge into `main` through a pull request once CI is green, then tag `v0.3.0-beta` (not yet created; tags are pushed only by someone who can).
- **Plans 3 to 7** are not written yet (3 reader, 4 Inbox tray, 5 search/close year/archives/settings, 6 card wallet, 7 Windows install/backups/Tailscale). Plan 7 carries known items: the secure address (HTTPS) and Tailscale, the real client address behind a proxy, installing as an app on computers, Node.js 22.18 or later, a single server process, backups to a second drive and an encrypted copy to iDrive, one tested restore.
- **Plan 2 notes:** migration 0008 only adds an empty upload_key column and a partial unique index, so it applies safely to a database that already holds Plan 1b data. The clock-change test pass was not run locally for Plan 2; run it in the first session with spare usage.
- **Automatic checks:** GitHub Actions `CI` runs types, all tests, the build, the browser journeys at computer and phone sizes, and the server tests on a real PostgreSQL 16 (`server-tests-postgres`). Read the result on the pushed commit instead of re-running everything locally. `Mutation testing` and `CodeQL` run weekly or on request once on `main`.
- **The demo:** a private page of invented data, built with `pnpm --filter @manila/web build:demo` (output `apps/web/dist-demo/index.html`). It must stay one self-contained file.
- **Release tag:** `v0.2.0-beta` exists only in the Claude environment; tag pushes were blocked there. If you can push tags, push it.

## How to work (short form of the rules)

- Test first: write the failing test, watch it fail, write the code, watch it pass. One task per commit with a `feat:`, `fix:`, `test:`, `chore:` or `docs:` prefix. Do not claim something works without running the check.
- Commands: `pnpm typecheck`, `pnpm -r test`, `pnpm build`, `pnpm e2e` (see `CLAUDE.md`). Run the web tests also from a checkout path longer than usual if you touch build tests; a past test depended on the folder path.
- Risky work (originals and the file store, sign-in, money, bundles, audit, closed-year rules, hard algorithms) gets a careful review by a second session that did not write it; screen work gets a lighter review. Reviews read the diff and run targeted tests; CI runs the whole suite.
- Never put secrets in the repository. Nothing leaves the server: no invoice, receipt or card detail goes to an outside service, including AI services. Use plain letters, no accents, in invented sample names.
- Do not merge into `main` or push tags without CI being green, and tell the owner in plain English when you do.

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
