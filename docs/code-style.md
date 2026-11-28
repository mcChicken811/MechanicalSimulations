# Code style

The style rules for this codebase, collected as they are set. Each rule has the date it was added; new rules go at the end. Follow them in all new and changed code.

## 1. Comments: concise but precise

*Added 28 November 2026.*

- **Concise:** say it in as few words as it takes. One line is usually enough.
- **Precise:** state exactly what the reader can't see from the code: units, ranges, sign conventions, why a value was chosen, what an edge case does.
- **No redundant comments:** don't comment what the code already says plainly, such as restating a name, narrating a step, or repeating the type.

```ts
// Avoid: says what the code already says
// set the stiffness to 2000
const k = 2000;

// Avoid: long, and vague where it matters
// This is the stiffness value that we use for the contact, which needs to be
// fairly high so that things don't sink into the ground too much.
const k = 2000;

// Prefer: short, with the facts the code can't show
const k = 2000; // N/m: resting parts sink about 0.25 mm at 1 kg
```
