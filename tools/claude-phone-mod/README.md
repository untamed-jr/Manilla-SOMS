# Manila phone pane (a Claude mod)

Type `/phone` in Claude Code. A pane opens with the Manila demo in a phone-sized screen, signed in as `filer`. The buttons (Open Bills, Add document, Scan with camera, Use a sample page) step through it; Start over begins again.

- It takes a screenshot with `scripts/phone-shot.mjs` (the demo must be built: `pnpm --filter @manila/web build:demo`), so it shows a picture after each press, not a live window. It needs the Claude app, not the terminal.
- It uses Chromium with an iPhone 14 screen, not Safari. For Safari's engine on your own computer use `pnpm phone`.
- To use it outside this session, copy this folder into `~/.claude/dev-mods/<anything>/manila-phone/` or run Claude Code with `--plugin-dir tools/claude-phone-mod` from the project folder.
