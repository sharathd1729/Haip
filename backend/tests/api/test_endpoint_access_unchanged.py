"""Phase 0b: endpoint guards moved from require_roles() to require_capability(). For every built-in role, the set of
endpoints it can reach with the DEFAULT capability matrix must be exactly what require_roles() allowed before.

tests/fixtures/endpoint_role_access.json is the snapshot taken from the route table before the move: "METHOD path" ->
built-in roles admitted by the route's role/capability guards. Regenerate only for a deliberate access change:
REGEN_ENDPOINT_ACCESS=1 pytest tests/api/test_endpoint_access_unchanged.py
"""
import json
import os
from pathlib import Path

from fastapi.routing import APIRoute

from app.main import app
from app.services.authz_service import _ROLES, default_allowed

SNAPSHOT = Path(__file__).resolve().parent.parent / "fixtures" / "endpoint_role_access.json"


def _guards(dependant):
    for dep in dependant.dependencies:
        call = dep.call
        qual = getattr(call, "__qualname__", "")
        if qual.startswith(("require_roles.", "require_capability.")):
            yield qual.split(".")[0], dict(zip(call.__code__.co_freevars, (c.cell_contents for c in call.__closure__)))
        yield from _guards(dep)


def _admits(kind: str, env: dict, role: str) -> bool:
    if kind == "require_roles":
        return role in {r.value if hasattr(r, "value") else r for r in env["roles"]}
    return any(default_allowed(role, k) for k in env["keys"])


def route_access() -> dict[str, list[str]]:
    """Built-in roles each guarded route admits (a route is guarded when it has a role or capability check)."""
    out: dict[str, list[str]] = {}
    for route in app.routes:
        if not isinstance(route, APIRoute):
            continue
        guards = list(_guards(route.dependant))
        if not guards:
            continue
        roles = sorted(r for r in _ROLES if all(_admits(k, env, r) for k, env in guards))
        for method in sorted(route.methods):
            out[f"{method} {route.path}"] = roles
    return dict(sorted(out.items()))


def test_builtin_roles_reach_the_same_endpoints():
    now = route_access()
    if os.environ.get("REGEN_ENDPOINT_ACCESS"):
        SNAPSHOT.write_text(json.dumps(now, indent=1) + "\n", encoding="utf-8")
    before = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    changed = {k: (v, now[k]) for k, v in before.items() if k in now and now[k] != v}
    assert not changed, f"built-in role access changed (before, after): {changed}"


def test_no_endpoint_checks_role_names():
    """A custom role never matches require_roles(); every endpoint guard is a capability so owner-made roles work."""
    left = sorted(r.path for r in app.routes
                  if isinstance(r, APIRoute) and any(kind == "require_roles" for kind, _ in _guards(r.dependant)))
    assert not left, f"endpoints still guarded by require_roles(): {left}"


# Access cleanup (migration 229): routes whose inline role-name check became a capability guard. Not in the snapshot
# (it only saw role/capability guards), so pinned here to the roles the old inline check admitted.
NEWLY_GUARDED = {
    "POST /api/v1/leads/{inquiry_id}/signals": ["manager", "owner", "reservations"],   # was _SIGNAL_ALLOWED_ROLES
    "POST /api/v1/workspace/modules/{module_code}/activate": ["owner"],                 # was role == owner
    "DELETE /api/v1/workspace/modules/{module_code}": ["owner"],
    "PUT /api/v1/workspace/flags/{flag_key}": ["owner"],
    "POST /api/v1/sample-data/seed": ["owner"],                                         # was owner / "admin"
    "POST /api/v1/sample-data/wipe": ["owner"],
}


def test_newly_guarded_routes_admit_the_same_built_in_roles():
    now = route_access()
    assert {k: now.get(k) for k in NEWLY_GUARDED} == NEWLY_GUARDED
