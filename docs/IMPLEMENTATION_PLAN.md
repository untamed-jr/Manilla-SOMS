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

Plans 2 to 7 are written with Opus at high effort. Execution is subagent-driven (see `AGENTS.md`); models are in the "Models and effort" section below.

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

## Models and effort

The owner wants to avoid spending usage where it is not needed. The plan already carries the design decisions, so most of the work does not need the top model.

| Work | Model | Effort |
|---|---|---|
| Coordinating the plan (the main session) | Sonnet | Medium |
| Implementer subagents, Tasks 1 to 9 and 11 to 16 | Sonnet | Medium |
| Implementer subagent, Task 10 (bundles) | Opus | High |
| Reviewer subagents, Tasks 4 (sign-in), 6 (file store), 8 (documents), 10 (bundles), 12 (Trash) | Opus | High |
| Reviewer subagents, all other tasks | Sonnet | Medium |
| Final whole-branch review at the end of the plan | Opus | High |
| Writing Plans 2 to 7 | Opus | High |

Pass the model when spawning each subagent rather than changing the session's model. If a Sonnet implementer fails the same task twice, retry it once on Opus instead of looping. Do not use the highest effort setting or the Mythos-tier models; nothing in this project needs them. Start a fresh session for each plan so the context stays small.

## Decisions that are easy to get wrong

- Version 1.0.0 has the Simple view only. A 3D view was explored and deferred until after 1.0.0.
- Records older than seven years are **archived, never shredded**.
- The top search matches invoice number, PO number and dollar amount only, not vendor names.
- The card wallet is for Sherman Oaks Medical Supplies only and stays out of any published build.
- 2026 and earlier records stay on paper. Only 2026 invoices still unpaid at go-live are entered, into Open Bills.
- The accountant will learn one finished workflow. Everything in the spec's 1.0.0 scope must be live on January 1, 2027, except the QuickBooks link.

## Still open

- **The product name.** "Manila" is a working name. The owner has rejected Manila, TabFile, FileDrawer, FolderClerk, Paid & Filed, eVendorFile, eBillFolder, eManilaFolder, Filed Away, Kraftfile and TopTab, and likes an "e-" prefix in principle. Names containing "cabinet" with an e- prefix are too close to the existing company eFileCabinet. Do not spend more time on this unless the owner raises it; the name is one setting.
- **Needed from the owner:** sample invoices and receipts from several vendors, including a rehab invoice and a $0 invoice (needed for Plan 3); the Windows Server version and access, and a test mailbox at Rackspace (early November); the accounting@ mailbox login and a backup drive (December).
- **Worth one question to Capital One:** whether they restrict storing virtual card numbers and security codes outside their portal.
