# Project rules

Rules for everyone changing this project, people and agents alike. Read this page, [code-style.md](code-style.md) and the part of [code-structure.md](code-structure.md) you are changing before you start.

## 1. Every code change comes with a journal entry and documentation, in the same commit

A commit that changes code (`web/`, `python/`, `cpp/`, tests, build, tools) also contains:

| What changed | Update |
|---|---|
| Anything | A new entry in [project-journal.md](project-journal.md), *Change log*, under today's date, newest first: the time (the commit's), what was asked, what changed and why, and the test counts if they changed. |
| A bug fixed | Also an entry under *Bugs resolved*: symptom, cause, fix. |
| Something learned about the physics, the platform or a tool | Also an entry under *Key findings*. |
| What a user can see or do | [project-description.md](project-description.md), and [training-guide.md](training-guide.md) or [chip-programs-guide.md](chip-programs-guide.md) when training or chips' programs change. |
| A module added, removed, moved or split; who imports whom; a data flow | [code-structure.md](code-structure.md): its diagrams, its module tables and their line counts (`python3 tools/linecounts.py` refreshes the counts). |
| A command, folder or requirement | [introduction.md](introduction.md) and the [README](../README.md). |
| A style rule | [code-style.md](code-style.md), as a new numbered rule. |
| A full CRAP run (section 2) | `web/tools/crap-full-run.json`, as `npm run crap` wrote it. |
| A public function, class or type | Its `/** … */` doc comment (the API reference is generated from them). |

Before committing, check that every page the change touches says what the code now does. A page that is out of date is a bug.

## 2. CRAP: the changed code before every commit; the whole code base every 2000 lines

Every function scores 10 or less ([code-style.md](code-style.md) rule 2). Check it this way:

```mermaid
flowchart LR
  change["a code change"] --> changed["npm run crap:changed<br/>(about 40 s for one file)"]
  changed -- "under 2000 lines since<br/>the last full run" --> report["the changed files' functions,<br/>from the tests that reach them"]
  changed -- "2000 lines or more<br/>(exit 3)" --> full["npm run crap<br/>(about 5 min)"]
  full -- "notes its commit in<br/>web/tools/crap-full-run.json" --> changed
```

- **Before every commit that changes code:** `npm run crap:changed` (from `web/`). It reports the functions of the files changed since the last full run, from the unit tests that import them and the browser tests whose coverage in the last full run called them; it exits with 1 if one scores above 10.
- **A full run (`npm run crap`) only:**
  - when 2000 or more lines of code have changed since the last full run: added plus removed, in `web/src`, `web/e2e`, `web/tools`, `python` and `cpp`, uncommitted changes and new files included. `crap:changed` counts them and stops with exit 3, saying so;
  - or when asked for.
- **After a full run,** commit `web/tools/crap-full-run.json` (the run's commit, which the 2000 lines count from) with the change.
- **Not caught between full runs:** a function reached only by a browser test that did not call that file in the last full run, and a change to the examples or other data a test reads. The next full run catches them.

## 3. How to write the documentation

- **Explicit:** name the module, function, file, command or setting. Write "`SimulationSession.rebuild` keeps the state", not "the state is kept".
- **Precise:** give numbers with their units and limits (50 ms, 1–1000 Hz, 5 s). Say what happens at the edges and on failure.
- **Concise:** one idea per sentence and no padding. A table or a list beats a paragraph; a link beats repeating another page.
- **Diagrams first:** for how parts fit together, a block diagram (Mermaid `flowchart`, or `sequenceDiagram` for an exchange over time) with a few sentences of high-level explanation, before the detail. Each arrow says what passes along it.
- **Current, not historical:** a guide or reference describes the code as it is now. Its history belongs in the journal.
