# CRAP exceptions

The project keeps every function at a CRAP score of 10 or less ([code-style.md](code-style.md) rule 2; how it is measured in [introduction.md](introduction.md#test-coverage-and-crap-scores)). This page lists the functions allowed above it, and why: each one is a place where splitting the function alone would hide a problem in the structure around it, so it waits for a larger change, analysed here with the object-oriented principles it touches.

*None yet: the app's functions are being brought under the limit (29 November 2026).*
