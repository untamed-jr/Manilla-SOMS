# Handoff: start here

Written October 6, 2026, at the end of the design conversation. A new Claude Code session should read this first, then follow it. Delete this file once Plan 1 is under way and `README.md` reflects the real state.

## Where things stand

- The design is finished and approved by the owner: `docs/superpowers/specs/2026-10-06-manila-design.md`.
- Plan 1 (core cabinet, 16 tasks) is written: `docs/superpowers/plans/2026-10-06-plan-1-core-cabinet.md`. The owner has seen a plain-English summary of it.
- The owner chose **subagent-driven** execution: a fresh worker builds each task and a fresh reviewer checks it before the next begins.
- No code exists yet.
- `README.md` and `CLAUDE.md` are written. `README.md` lists several documents that do not exist yet; writing them is the first job below.

## About the owner

Basic AI knowledge, almost no coding knowledge. Report in plain English, ask before anything that changes what the product does, and never leave them with a terminal or git problem to solve alone. See `CLAUDE.md`.

## What to do, in order

1. **Write the remaining documents**, each derived from the spec and kept short enough that it will not drift from it:
   - `AGENTS.md`: the implementer, spec reviewer and code-quality reviewer roles for subagent-driven work, and what each hands to the next. `CLAUDE.md` already imports it.
   - `ARCHITECTURE.md`: the parts in spec section 11.1, the monorepo layout from Plan 1's File Structure, how a request flows, and where each later plan's code will live.
   - `docs/PRD.md`: purpose, users and roles, requirements grouped by feature, success criteria, out of scope.
   - `docs/TRD.md`: stack, global constraints from Plan 1, security, backups, performance expectations, testing approach.
   - `docs/APP_FLOW.md`: every screen and the paths between them, for each role.
   - `docs/DESIGN_BRIEF.md`: the Simple view. Colors, fonts and layout are fixed in Plan 1, Task 13 and spec section 4.6.
   - `docs/BACKEND_SCHEMA.md`: the tables in Plan 1, Task 2, the server-enforced rules in spec section 11.4, and the tables later plans will add (mail items, sender and vendor reading hints, archives, wallet cards).
   - `docs/IMPLEMENTATION_PLAN.md`: the seven plans, the schedule in spec section 13, and what is needed from the owner (spec section 15).
   - `CHANGELOG.md`: a heading and an "Unreleased" section.
   - The Windows Server setup guide and the backup guide are written with Plan 7, not now.
2. **Show the owner the list of documents** with one line on each, and get a yes before building.
3. **Execute Plan 1** with the `superpowers:subagent-driven-development` skill, task by task. After each task, tell the owner in a sentence or two what now works.
4. When Plan 1 is done, walk the owner through `docs/checklists/plan-1-owner-checklist.md`, then write Plan 2.

## Models and effort

The owner wants to avoid spending usage where it is not needed. The plan already carries the design decisions, so most of the work does not need the top model.

| Work | Model | Effort |
|---|---|---|
| Writing the remaining documents (step 1) | Sonnet | Medium |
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

## Design mockups

The Simple view was prototyped on a private design canvas titled "Cabinet layout options" in the owner's Claude artifacts, as design D. Its colors and behaviour are written into Plan 1, Task 13 to Task 15, so the canvas is a reference only.
