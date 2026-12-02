"""Find client-specific words in code that a guest or a user can see (string literals, prompt templates), not in comments.

HAIP serves many workspaces; text written for one client (Ratha's caravans, Jade's villas) must come from that
workspace's own data (brand, business type, its templates), never from the code. Read-only; prints file:line hits.

    python scripts/tenant_neutrality_scan.py            # all hits
    python scripts/tenant_neutrality_scan.py --summary  # counts per file
"""
import ast
import re
import sys
from collections import Counter
from pathlib import Path

WORDS = re.compile(r"\b(rathaa?|jade|caravans?|namaskara|coorg|kabini|virajpet|jakkur|mysuru|tolls? and parking)\b", re.I)
ROOT = Path(__file__).resolve().parents[1] / "app"


def _docstring_nodes(tree) -> set[int]:
    ids = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and node.body:
            first = node.body[0]
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) and isinstance(first.value.value, str):
                ids.add(id(first.value))
    return ids


def scan_py(path: Path):
    try:
        tree = ast.parse(path.read_text(encoding="utf-8"))
    except SyntaxError:
        return
    docs = _docstring_nodes(tree)
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and id(node) not in docs:
            m = WORDS.search(node.value)
            if m:
                yield node.lineno, node.value.strip().replace("\n", " ")[:110]


def scan_text(path: Path):
    for i, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if WORDS.search(line) and not line.lstrip().startswith(("{#", "#")):
            yield i, line.strip()[:110]


def main():
    hits = []
    for path in sorted(ROOT.rglob("*")):
        if path.suffix == ".py":
            hits += [(path, ln, txt) for ln, txt in scan_py(path)]
        elif path.suffix in (".jinja", ".j2", ".txt", ".md"):
            hits += [(path, ln, txt) for ln, txt in scan_text(path)]
    if "--summary" in sys.argv:
        for f, n in Counter(str(p.relative_to(ROOT)) for p, _, _ in hits).most_common():
            print(f"{n:4} {f}")
    else:
        for p, ln, txt in hits:
            print(f"{p.relative_to(ROOT)}:{ln}: {txt}")
    print(f"\n{len(hits)} hits in {len({p for p, _, _ in hits})} files", file=sys.stderr)


if __name__ == "__main__":
    main()
