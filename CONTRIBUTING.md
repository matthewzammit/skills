# Contributing

Thanks for helping. Reports from real runs are the most useful thing you can give, above all on **web apps**, where
these skills have had only one full run so far.

## Report a run

Open an issue with the "Report a run" template: what you built (mobile or web, framework, roughly how many screens),
which step went wrong or worked well, and what Claude did. Screenshots of the Figma result help. Remove anything
private first.

## Suggest a change

1. **Open an issue first** for a new skill or a big change, so we agree on it before you write it.
2. Fork the repo, make the change on a branch, and open a pull request against `main`.
3. Run the checks before you push:

   ```bash
   node --test skills/*/scripts/*.test.js
   node scripts/check-repo.js
   ```

   They run again on every pull request.

## How the skills are written

- **One folder per skill** in `skills/`: `SKILL.md` (what the agent follows) and `README.md` (what a person reads).
  The folder name and the `name` in `SKILL.md` match, lowercase with hyphens.
- **The name starts with the word people search for**: `retro-session`, not `session-retro`. Type the first
  word of the job ("retro", "figma", "weekly") and the skill shows up beside the others for it.
- **The last word says the job**: an **audit** checks against a standard and gives a ranked report, with fixing
  optional (`weekly-audit`, `dev-loop-audit`, `adversarial-audit`,
  `performance-cost-audit`); a **review** reads the code and lands the fixes
  as pull requests (`code-quality-review`); a **pass** goes over a product one section at a time (`qol-pass`); a
  **cleanup** finds what can go and removes only what you pick (`tests-cleanup`). Pick the word that fits a new skill,
  so the names keep meaning one thing each.
- **A skill ships complete**: its banner (`assets/<name>.svg` and `.png`, in the layout of the others), a pill on
  both top banners (`assets/banner-dark.svg`, `assets/banner-light.svg`, rendered to the next `-vN.png` name, since
  GitHub's image proxy keeps an old picture), a row and a section in the main README, and the plugin descriptions.
  `scripts/check-repo.js` fails a skill without them. Render a PNG by opening the SVG itself in headless Chrome
  (`--headless=new --force-device-scale-factor=2 --window-size=<w>,<h> --screenshot=<out> file://<svg>`), so the
  Inter import loads; `rsvg-convert`, or an SVG inside an `<img>`, falls back to a narrower local font.
- **SKILL.md is steps**, each ending with a "Done when" line the agent can check. Longer reference goes in
  `references/` and is linked from the step that needs it.
- **Learned the hard way?** Add it to `references/build-rules.md` as one short rule, with the mistake it prevents.
- **No project details**: no company names, file keys, ticket tools or fonts from your own project.
- **House style**: plain, short sentences; no em or en dashes; ASCII diagrams, not Mermaid.

By contributing, you agree your work is released under the [MIT license](LICENSE).
