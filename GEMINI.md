<!-- project-desk:status -->
## Project Desk status

This repo's `PROJECT_BULLETIN.yml` feeds the owner's Project Desk dashboard, which reads it several times a day. Keep it current:

- At the start of a work session, read it to see where the project stands.
- Whenever the situation changes, and before your last commit of a session, update these fields and commit the file together with your work:
  - `status`: `active` (being worked on), `waiting` (blocked on a person or thing), or `live` (shipped and running, only small fixes left)
  - `waiting_on`: who or what the project is blocked on. Fill it only when `status` is `waiting`; otherwise leave it empty.
  - `next_action`: the single next thing to do, in one plain sentence
  - `summary`: one or two plain sentences on what this is and where it stands
  - `updated_at`: today's date (YYYY-MM-DD)
- Never set `status` to `paused`, `done`, `dropped` or `idea` yourself; only the owner decides those. If the file says one of them and you are doing real work on the project, set it to `active`.
- Write in plain language. The owner reads this on a phone.

<!-- owner:versioning -->
## Versions and releases

Follow the owner's versioning rules in `VERSIONING.md` for every version number, CHANGELOG.md entry, Git tag and
GitHub Release. That file also shows this project's version history and which tags and releases still need to be
created. When you release a version, add it to the history table there in the same commit.
If older notes in this repo describe a different numbering style, these rules win for new versions; never renumber
a version that was already released.
