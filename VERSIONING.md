# Versions and releases

This project follows the owner's versioning rules, copied in full at the end of this file. AIs working here: read them before choosing a version number, writing CHANGELOG.md, or creating a Git tag or GitHub Release.

## Where this project stands

- Current version: **v0.5.0**
- Public launch version: **v1.0**
- **Owner's exception for Manila (decided 2026-12-07):** while Manila is being built and only the owner is testing it, releases keep the 0.x numbering, one per plan (v0.4.0 is Plan 3, v0.5.0 is Plan 4, and so on). The numbered betas start as soon as building is complete and Manila goes to employees to test: the first is **v1.0-beta.1**, then v1.0-beta.2 and so on, one roadmap milestone each, then v1.0-rc.1 and the launch v1.0. A fix to a beta already in use is v1.0-beta.N.1. The general rules below apply from the first numbered beta.
- Versions released before the first beta used the old 0.x numbering. They stay exactly as they are: released versions are never renumbered.

Versions 0.1.0 to 0.3.0 were first written 0.y.z-beta; on 2026-11-05 the -beta ending was dropped and the numbers kept. On 2026-11-07 the owner moved every project to numbered betas; on 2026-12-07 the owner decided that Manila keeps 0.x numbering until building is complete (see the exception above). The app's version label (displayVersion) shows 0.x versions as "Beta 0.4.0" and already reads the numbered betas (1.0.0-beta.1 shows as "1.0 Beta 1"), so nothing needs changing at the switch.

## Version history

| Version | Date | Title | Commit |
|---|---|---|---|
| v0.5.0 | 2026-12-10 | Plan 4: the Inbox tray | `` |
| v0.4.1 | 2026-12-08 | Plan 3 addition: the DO NOT PAY hold on open bills | `` |
| v0.4.0 | 2026-12-07 | Plan 3: the reader and the confirm screen | `` |
| v0.3.0 | 2026-10-11 | Plan 2: phone layout, iPhone app and scanner | `7176419` |
| v0.2.0 | 2026-10-10 | Plan 1b: the owner's changes | `861086a` |
| v0.1.0 | 2026-10-07 | Plan 1: the core cabinet | `1f1e446` |


### How tags and GitHub Releases get made

GitHub creates them automatically (`.github/workflows/versions.yml`): whenever this file changes on the main branch, every version in the table that has no Git tag or GitHub Release yet gets one, on the commit shown, with its notes from the changelog. Betas, release candidates and old 0.x versions are marked as pre-releases and never "Latest". Existing tags and releases are never moved or edited.

To release a version: add its changelog section and a new row at the top of this table in the same commit. Leave the Commit cell empty (``) to use that commit, or put the short commit id of the release. Write the version in the short form (v1.0-beta.1, not v1.0.0-beta.1) and only the milestone name in the Title cell (Foundation).

## The rules

VERSION NUMBERS AND RELEASES (my standard for every project)

1. Format: vX.Y, or vX.Y.Z only when a patch exists. Always keep the leading "v". Never add a trailing .0 (v2.1, not v2.1.0).
   - X = major generation or redesign (resets the lower numbers).
   - Y = a new feature or phase within that generation.
   - Z = a small fix within that feature release (v2.1.1).

2. Before public launch, every release is a numbered beta of the launch version:
   v<L>-beta.1, v<L>-beta.2, … then one release candidate v<L>-rc.1 (fixes only), then the launch v<L>.
   <L> is the agreed launch version (for example 1.0 for a brand-new product, 2.0 for a rebuild of an existing one). If it isn't written down, ask me.
   - Each beta is one milestone from a fixed, numbered roadmap with a plain exit test a person can check. Adding a beta needs my written yes, so betas can't drag on forever.
   - A fix to a beta already in use is v<L>-beta.N.1, .2, …
   - If the launch check fails, the next is v<L>-rc.2. Otherwise rc.1 becomes v<L>.
   - Where a tool needs three numbers (package.json), use <L>.0-beta.N there; the tag and title keep the short form.

3. After launch: v<L+0.1> for the next feature release, a patch like v2.1.1, and so on. A new major generation starts at v<X+1>.0.

4. Every version gets a Git tag, a GitHub Release (betas and RCs marked as pre-release, never "Latest") and a dated CHANGELOG.md section. Keep an "Unreleased" section for work in progress.

5. Never renumber, move or rewrite a released version, tag or release. Keep one source of truth for the current version, and don't leave old version labels lying around.

Release titles: "v2.0-beta.1 — Foundation", "v2.0-rc.1 — Release candidate", "v2.0 — Public launch".
