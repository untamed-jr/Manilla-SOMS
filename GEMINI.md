<!-- project-desk:status -->
## Project Desk status

This repo's `PROJECT_BULLETIN.yml` feeds the owner's Project Desk dashboard, which reads it every few hours. Keep it current:

- At the start of a work session, read it to see where the project stands. Then set `status: working`, commit and push that one-line change right away, so the desk shows an AI is on it.
- Whenever the situation changes, and before your last commit of a session, update these fields and commit the file together with your work:
  - `status`, one of:
    - `needs-you`: you can't go further until the owner answers, decides, approves or sends something
    - `waiting`: blocked on someone else (a client, a teammate, a supplier, a review)
    - `active`: work is moving and nobody is blocked
    - `live`: shipped and running, still getting improvements
    - `working`: only while you are working right now; change it to one of the above when you finish
  - `waiting_on`: for `needs-you`, exactly what the owner must do (one short sentence); for `waiting`, who and what. Leave it empty otherwise.
  - `next_action`: the single next thing to do, in one plain sentence
  - `summary`: one or two plain sentences on what this is and where it stands
  - `updated_at`: today's date (YYYY-MM-DD)
- Never set `status` to `idea`, `paused`, `done` or `dropped` yourself; only the owner decides those. If the file says one of them and you are doing real work on the project, set it to `working` (then `active` or another status when you finish).
- Write in plain language. The owner reads this on a phone.

<!-- owner:versioning -->
## Versions and releases

Follow the owner's versioning rules in `VERSIONING.md` for every version number, CHANGELOG.md entry, Git tag and
GitHub Release. That file also shows this project's version history and which tags and releases still need to be
created. When you release a version, add it to the history table there in the same commit; GitHub then creates its tag and Release.
If older notes in this repo describe a different numbering style, these rules win for new versions; never renumber
a version that was already released.
