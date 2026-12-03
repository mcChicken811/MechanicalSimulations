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
const k = 2000; // N/m: resting parts sink about 5 mm at 1 kg
```

## 2. Every function scores 10 or less on CRAP

*Added 29 November 2026.*

A function's CRAP score, c² · (1 − cov)³ + c, weighs its cyclomatic complexity c against the fraction cov of its statements the tests run (see [introduction.md](introduction.md#test-coverage-and-crap-scores)). Keep every function at 10 or less, in the app and in the Python: `npm run crap:changed` checks the changed files before each commit, and `npm run crap` and `python/tools/crap.py` the whole code base (when to run which: [project-rule.md](project-rule.md) section 2).

- **Split before you test:** a function of complexity above 10 cannot pass however well tested. Give each step, case or part its own function or method, or turn a long `if`/`switch` over kinds into a table or into methods of the kinds' own classes.
- **Then test what is left:** complexity 5 needs 42 % of its statements run, 8 needs 69 %, 10 all of them. A browser test counts as much as a unit test.
- **Exceptions** are listed, with the reason, in [crap-exceptions.md](crap-exceptions.md): only where splitting the function alone would hide a problem in the structure around it.

## 3. Plain loops in hot paths

*Added 3 December 2026.*

In code that runs every frame or every simulation step (the simulator, the joint forces, drawing, the frame loop), write sums and searches as plain `for` loops over typed arrays: no `reduce`, `map` or `forEach` with a closure, no array destructuring in inner loops, no new arrays per iteration. V8 ran the joint forces' `reduce` version 3 to 6.5 times slower (see the journal's *Key findings*, 3 Dec). Elsewhere, write whatever reads best.
