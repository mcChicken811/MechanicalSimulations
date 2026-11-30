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
| A public function, class or type | Its `/** … */` doc comment (the API reference is generated from them). |

Before committing, check that every page the change touches says what the code now does. A page that is out of date is a bug.

## 2. How to write the documentation

- **Explicit:** name the module, function, file, command or setting. Write "`SimulationSession.rebuild` keeps the state", not "the state is kept".
- **Precise:** give numbers with their units and limits (50 ms, 1–1000 Hz, 5 s). Say what happens at the edges and on failure.
- **Concise:** one idea per sentence and no padding. A table or a list beats a paragraph; a link beats repeating another page.
- **Diagrams first:** for how parts fit together, a block diagram (Mermaid `flowchart`, or `sequenceDiagram` for an exchange over time) with a few sentences of high-level explanation, before the detail. Each arrow says what passes along it.
- **Current, not historical:** a guide or reference describes the code as it is now. Its history belongs in the journal.
