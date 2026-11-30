"""Refresh the line counts in docs/code-structure.md's tables.

Rows look like ``| `path` | N | ... |`` (several paths and counts, comma-separated, also work). A path
is looked up from the section it is in: ``### `folder/` `` sections under web/src/folder/, the
python/ section under python/linkage_lab/, the cpp/ section under cpp/, and the Tests table
under web/src/, web/ or python/. Rows whose files cannot all be found are left as they are.

Run from the repository root: python3 tools/linecounts.py
"""
import re
from pathlib import Path

DOC = Path('docs/code-structure.md')


def bases(section: str | None) -> list[str]:
    if section == 'python':
        return ['python/linkage_lab/']
    if section == 'cpp':
        return ['cpp/']
    if section == 'tests':
        return ['web/src/', 'web/', 'python/', 'cpp/']
    if section:
        return [f'web/src/{section}/', 'web/src/']
    return []


def count(path: Path) -> int | None:
    return sum(1 for _ in path.open()) if path.is_file() else None


def main() -> None:
    out, section, changed = [], None, 0
    row = re.compile(r"\| ((?:`[^`]+`(?:, )?)+) \| ([\d,]+(?:, [\d,]+)*)( \([^)]*\))? \|(.*)$")
    for line in DOC.read_text().split('\n'):
        if m := re.match(r"### `([^`]+)/`", line):
            section = m.group(1)
        elif line.startswith('## python/'):
            section = 'python'
        elif line.startswith('## cpp/'):
            section = 'cpp'
        elif line.startswith('| Test | Lines'):
            section = 'tests'
        elif line.startswith('## ') and section != 'tests':
            section = None
        r = row.match(line)
        if r and section:
            paths = re.findall(r"`([^`]+)`", r.group(1))
            counts = []
            for p in paths:
                n = next((c for b in bases(section) if (c := count(Path(b + p))) is not None), None)
                if n is None:
                    break
                counts.append(f'{n:,}')
            if len(counts) == len(paths) == len(r.group(2).split(', ')):
                new = f"| {r.group(1)} | {', '.join(counts)}{r.group(3) or ''} |{r.group(4)}"
                changed += new != line
                line = new
        out.append(line)
    DOC.write_text('\n'.join(out))
    print(f'{changed} rows updated in {DOC}')


if __name__ == '__main__':
    main()
