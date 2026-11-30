# CRAP exceptions

The project keeps every function at a CRAP score of 10 or less ([code-style.md](code-style.md) rule 2; how it is measured in [introduction.md](introduction.md#test-coverage-and-crap-scores)). This page lists the functions allowed above it, and why: each one is a place where splitting the function alone would hide a problem in the structure around it, so it waits for a larger change, analysed here with the object-oriented principles it touches.

*None.* Since 29 November 2026 every function in the app (5,243, with the unit tests and 102 browser tests measured together) and in `linkage_lab` scores 10 or less; none needed an exception. Where a function was too complex, splitting it along its own steps (a class with one job, a table of handlers, an ordered list of what applies) was enough without changing the structure around it.
