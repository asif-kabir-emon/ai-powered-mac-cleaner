# Contributing

1. Run `npm install`, then `npm run demo` to try changes on a pretend home folder.
2. Run `npm test` before sending a pull request. Tests must use temporary folders, never real files.

## Rules that must stay true

- Nothing moves without a confirmation that lists every item. Nothing is permanently deleted.
- The helper decides what may be moved (`src/policy.js`, `src/assess.js`). If something cannot be checked, it stays.
- AI can explain and make a label more careful. It can never unlock, select or move anything.
- AI gets only locations, sizes and dates, after the user agrees. Never file contents.
- No new dependencies without a good reason.

## Adding a cleaning rule

Rules are in `src/rules.js`. Say in plain words what the item is and what changes if it goes. Use `safe` only for things that are recreated automatically. Please add a test for anything that could match the wrong files.

**Before you paste output in an issue:** scan results contain names of your apps and files. Remove what you do not want to share.
