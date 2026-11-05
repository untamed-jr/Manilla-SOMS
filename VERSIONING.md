# Versions and releases

This project follows the owner's versioning rules, copied in full at the end of this file. AIs working here: read them before choosing a version number, writing CHANGELOG.md, or creating a Git tag or GitHub Release.

## Where this project stands

- Current version: **v0.3.0**
- Public launch version: **v1.0**
- Next feature or phase: **v0.4.0** · Next patch: **v0.3.1**

Versions 0.1.0 to 0.3.0 were first written 0.y.z-beta. On 2026-11-05 the owner switched Manila to the standard style: the numbers stay the same, the -beta ending is dropped, and the app still shows versions before 1.0 as "Beta".

## Version history

| Version | Date | Title | Commit |
|---|---|---|---|
| v0.3.0 | 2026-10-11 | Plan 2: phone layout, iPhone app and scanner | `7176419` |
| v0.2.0 | 2026-10-10 | Plan 1b: the owner's changes | `861086a` |
| v0.1.0 | 2026-10-07 | Plan 1: the core cabinet | `1f1e446` |


### How tags and GitHub Releases get made

GitHub creates them automatically (`.github/workflows/versions.yml`): whenever this file changes on the main branch, every version in the table that has no Git tag or GitHub Release yet gets one, on the commit shown, with its notes from the changelog. Versions below 1.0 are marked as prereleases. Existing tags and releases are never moved or edited.

To release a version: add its changelog section and a new row at the top of this table in the same commit. Leave the Commit cell empty (``) to use that commit, or put the short commit id of the release.

## The rules

VERSION CONTROL AND RELEASE HISTORY — REQUIRED

Use the project owner’s versioning convention below for the whole website, app, or program. Apply it consistently to the codebase, project documentation, changelog, Git tags, and GitHub Releases. Do not silently replace it with a different versioning scheme.

1. What each number means

Use a vX.Y version when there is no patch number, and vX.Y.Z when a patch number is needed. Keep the leading “v” in Git tags and release titles.

- X — major redesign: a new major generation, major redesign, or fundamental product change. A major version resets the lower numbers; for example, v3.0 begins a new major generation after v2.x.
- Y — feature or phase: a new feature, substantial addition, or approved development phase within the same major generation. Examples: v2.1, v2.2.
- Z — patch: a minor fix within the same feature version, such as a bug fix, spelling correction, small layout adjustment, or similarly limited change. Add this third number only when a patch is actually being released; for example, v2.1.1.

Do not add a trailing .0 when there is no patch. Use v2.0, v2.1, and v2.2, not v2.0.0, v2.1.0, or v2.2.0. If a package manager requires a different machine-readable format, explain the constraint and keep the owner-facing GitHub version format unchanged where the platform allows it.

2. Beta and public-launch sequence

Before public launch, keep the major number at 0 and use beta versions:

- Start at v0.1.0.
- Advance the second number for each new approved phase or substantial beta milestone: v0.2.0, v0.3.0, and so on.
- Advance the third number for fixes within the current beta phase: v0.1.1, v0.1.2, and so on.
- Keep the beta major number at 0 until the approved public launch.

Use the project’s explicitly agreed public-launch version. For Dolce Catering V2, the public launch version is v2.0. The next feature release would be v2.1; a patch to that release would be v2.1.1; the next feature release would be v2.2. For another project, inspect its existing history and use the launch major agreed by that project’s owner. If it is not documented, ask before assigning it.

3. Git history and changelog

- Inspect the repository’s existing version tags, GitHub Releases, and CHANGELOG.md before choosing the next version. Continue the existing history; never reset, rewrite, or renumber published history.
- Commit every meaningful, approved change with a clear message. Push it through the project’s authorized branch and review workflow. Do not force-push or move an existing release tag.
- Maintain a root CHANGELOG.md with an Unreleased section for work not yet released and a dated section for each released version. Describe only changes that actually landed.
- When a version changes, update the project’s current-version reference in the appropriate documentation and any in-product version display the owner has approved. Keep one reliable source of truth; do not leave stale hard-coded version labels.
- Use commits to preserve detailed change history. Create a version and release when a coherent phase, feature set, or patch set is ready; do not create a new version for every commit.

4. GitHub Release for every version

Whenever a version is released, create a corresponding GitHub Release from the exact commit/tag that contains that version. The GitHub Releases area is the visible version history and must show clear, human-readable entries, such as:

- v0.1.0 Beta — Phase 1 Foundation
- v2.0 — Public Launch
- v2.1 — [Feature Name]
- v2.1.1 — [Fix Summary]

Each release entry must include:

1. The exact version and a short, descriptive title.
2. A concise summary of what changed.
3. Separate Added, Changed, and Fixed notes where applicable.
4. The commit/tag the release points to.
5. Verification performed and its actual result; never claim checks passed if they were not run.
6. Known limitations or follow-up items that materially affect users.

Mark beta releases as prereleases when GitHub provides that option. Keep the “Latest” marker on the current stable release, and do not label an unreleased or beta build as the latest stable public version.

5. Release checks and reporting

Before publishing a release:

- Confirm the version matches the approved phase, feature, or patch.
- Confirm the changelog and project version references match the tag.
- Run the checks required by the repository and report their real results.
- Confirm the release points to the intended merged commit.
- Ensure release notes contain no credentials, secrets, private customer information, or unapproved business data.

After release, report the version, release title, GitHub Release link, tag/commit, summary of changes, checks performed, and any known limitations. Explain the update in beginner-friendly language when reporting to the owner.

Follow the project’s existing approval rules for merges, public releases, deployments, and spending. If an action is not authorized or the next version is ambiguous, prepare the concrete release notes and ask before publishing. Never invent a release, tag, test result, or change.
