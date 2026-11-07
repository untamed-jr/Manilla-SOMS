#!/usr/bin/env python3
"""Create the Git tags and GitHub Releases that VERSIONING.md lists but GitHub doesn't have yet.
Run by .github/workflows/versions.yml. Never moves, edits or deletes an existing tag or release.
Table rows look like: | v2.0-beta.1 | 2026-11-05 | Title | `1480fd1` |  (an empty commit = the commit that added the row)."""
import os, re, subprocess, sys, tempfile

def run(*a, check=True):
    r = subprocess.run(a, capture_output=True, text=True)
    if check and r.returncode:
        sys.exit(f"failed: {' '.join(a)}\n{r.stdout}{r.stderr}")
    return r

ROW = re.compile(r"^\|\s*([vVpPwW]\d+(?:\.\d+)+(?:-(?:beta|rc)\.\d+(?:\.\d+)?)?)(?![\w.-])[^|]*\|\s*([^|]*)\|\s*([^|]*)\|\s*`?([0-9a-fA-F]{7,40})?`?\s*\|")
rows = [m for m in (ROW.match(l) for l in open("VERSIONING.md", encoding="utf-8")) if m]
if not rows:
    print("No versions listed in VERSIONING.md."); sys.exit(0)

def changelog_notes(version):
    core = re.sub(r"^[vVpPwW]", "", version)
    pat = re.compile(r"(?<![\w.])[vVpPwW]?" + re.escape(core) + r"(?![\w.-])")
    for fn in ("GAME_CHANGELOG.md", "CHANGELOG.md", "docs/project-changelog.md", "docs/site-changelog.md"):
        if not os.path.exists(fn):
            continue
        lines = open(fn, encoding="utf-8").read().split("\n")
        for i, line in enumerate(lines):
            h = re.match(r"^(#{2,4})\s", line)
            if h and pat.search(line):
                out = []
                for nxt in lines[i + 1:]:
                    h2 = re.match(r"^(#{1,6})\s", nxt)
                    if h2 and len(h2[1]) <= len(h[1]):
                        break
                    out.append(nxt)
                return "\n".join(out).strip()
        for line in lines:  # changelogs kept as a table: use the matching row
            if line.startswith("|") and pat.search(line):
                cells = [c.strip() for c in line.strip().strip("|").split("|") if c.strip()]
                return "\n".join(f"- {c}" for c in cells)
    return ""

created, newest_stable = [], None
for m in reversed(rows):  # the table is newest first; create oldest first
    version, title, commit = m[1], m[3].strip(), m[4]
    tag = version if version[0] in "vV" else version.lower()
    core = re.sub(r"^[vVpPwW]", "", version)
    beta = core.startswith("0.") or "-" in core  # old v0.x versions, betas (-beta.N) and release candidates (-rc.N)
    if not commit:
        added = run("git", "log", "--format=%H", "--reverse", "-S", f"| {version} ", "--", "VERSIONING.md").stdout.split()
        commit = added[0] if added else ""
    sha = run("git", "rev-parse", "--verify", "-q", f"{commit}^{{commit}}", check=False).stdout.strip() if commit else ""
    if run("git", "rev-parse", "-q", "--verify", f"refs/tags/{tag}", check=False).returncode:
        if not sha:
            print(f"skip {version}: commit '{commit}' not found"); continue
        run("git", "-c", "user.name=github-actions", "-c", "user.email=github-actions@users.noreply.github.com",
            "tag", "-a", tag, sha, "-m", f"{version} — {title}")
        run("git", "push", "origin", f"refs/tags/{tag}")
        print(f"tagged {tag} at {sha[:7]}")
    if not beta:
        newest_stable = tag
    if run("gh", "release", "view", tag, check=False).returncode == 0:
        continue
    notes = changelog_notes(version) or "See CHANGELOG.md."
    pointed = sha or run("git", "rev-list", "-n1", tag).stdout.strip()
    with tempfile.NamedTemporaryFile("w", delete=False, suffix=".md", encoding="utf-8") as f:
        f.write(f"{notes}\n\nCommit: {pointed}\n")
    shown = f"{version} Beta — {title}" if beta and "-" not in version and version[0] in "vV" else f"{version} — {title}"
    args = ["gh", "release", "create", tag, "--verify-tag", "--title", shown, "--notes-file", f.name, "--latest=false"]
    if beta:
        args.append("--prerelease")
    run(*args)
    created.append(tag)
    print(f"released {shown}")

if created and newest_stable:
    run("gh", "release", "edit", newest_stable, "--latest", check=False)
print(f"done: {len(created)} release(s) created")
