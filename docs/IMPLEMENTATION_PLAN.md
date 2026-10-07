# Implementation Plan

The build is seven plans. Each ends with software that works on its own and a short owner checklist. Detailed task-by-task plans are in `docs/superpowers/plans/`; later plans are written one at a time, each in a fresh session, after the one before it is done.

## The seven plans

| Plan | Covers (spec sections) | Spec build step | Status |
|---|---|---|---|
| 1. Core cabinet | 3, 4.1 to 4.4, 4.6, 5 (except reading), 9, 12 | 1, 2, 3 | Written, 16 tasks |
| 2. Phone layout and camera scan | 5.1 sources, 10 phones | 4 | To write after Plan 1 |
| 3. Reader | 7, 5.4 suggestions by amount and number | 5 | To write |
| 4. Inbox tray | 6 | 6 | To write |
| 5. Search, Close the year, archives, settings | 4.4 close, 4.5, 8 | 7 | To write |
| 6. Card wallet (Sherman Oaks only) | 6a | none (own module) | To write |
| 7. Windows Server install, backups, Tailscale | 10 | 8 | To write |

Plans 2 to 7 are written with Opus at high effort. Execution is subagent-driven (see `AGENTS.md`); models are in `docs/HANDOFF.md`.

## Schedule

From spec section 13.

| When | What |
|---|---|
| By mid-October | Spec approved, documents written, GitHub repo set up, clickable mockup shown to the accountant |
| Mid-October to mid-November | Plans 1 and 2 |
| Mid-November to early December | Plans 3 to 5 |
| December | Plan 7, trial on real 2026 invoices, fixes, training |
| January 1, 2027 | Version 1.0.0 live |

Plan 6 (card wallet) is built where it fits, after Plan 5 or in parallel, and must be ready for go-live.

If time runs short, the first thing reduced is automatic reading of scanned or unusual invoices, which would fall back to typing.

## Versions

Plan 1 ends at `0.1.0-beta`. Each later plan adds a minor beta release, with a plain-English `CHANGELOG.md` entry and a git tag. Go-live is `1.0.0`.

## What is needed from the owner

From spec section 15.

| When | What |
|---|---|
| Now | Sample invoices and receipts from several vendors, including a rehab invoice and a $0 invoice (needed for Plan 3) |
| Early November | Windows Server version and access; a test mailbox at Rackspace (Plan 4) |
| December | The accounting@ mailbox login; a backup drive; about an hour a week of the accountant's time (Plan 7 and the trial) |

Also worth one question to Capital One: whether they restrict storing virtual card numbers and security codes outside their portal (Plan 6).

## Go-live steps (January 1, 2027)

Test data is cleared, the 2027 drawer is created, and every 2026 invoice still unpaid is entered into Open Bills. One full restore from backup has been tested beforehand.

## Open decision

The product name. "Manila" is a working name; the name is one setting and does not block the build.
