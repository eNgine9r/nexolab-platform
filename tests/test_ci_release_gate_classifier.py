"""#2359 ADR 0014: release-gate categories, classified from the changed paths."""
from __future__ import annotations

import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("classify_release_gate", ROOT / "scripts" / "classify-release-gate.py")
crg = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
sys.modules[SPEC.name] = crg
SPEC.loader.exec_module(crg)

REVISION = "services/telemetry-service/migrations/versions/20990101_0099_example.py"
REVERSIBLE = '''
def upgrade() -> None:
    op.add_column("t", sa.Column("c", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("t", "c")
'''


def revision(upgrade: str, downgrade: str | None, prelude: str = "") -> str:
    text = prelude + f"\n\ndef upgrade() -> None:\n{upgrade}\n"
    if downgrade is not None:
        text += f"\n\ndef downgrade() -> None:\n{downgrade}\n"
    return text


def gates(report: dict) -> list[str]:
    return [gate["gate"] for gate in report["gates"]]


class PathCategoryTests(unittest.TestCase):
    def test_each_area_has_its_category(self) -> None:
        cases = {
            "docs/adr/0014-backup-lite-and-release-gate-categories.md": "no-runtime",
            "docs/operations/backup-lite.md": "no-runtime",
            "docs/operations/ai-runtime/nexolab-ai-runtime.py": "critical-infra",
            ".project/CURRENT_STATE.md": "no-runtime",
            "tests/test_ci_release_gate_classifier.py": "no-runtime",
            "services/telemetry-service/tests/test_api.py": "no-runtime",
            ".github/workflows/telemetry-service.yml": "no-runtime",
            "security/vulnerability-exceptions.json": "no-runtime",
            "src/app/(dashboard)/page.tsx": "frontend",
            "package-lock.json": "frontend",
            "services/telemetry-service/app/main.py": "backend-compatible",
            "services/device-agent/dual_bus_main.py": "backend-compatible",
            "contracts/telemetry-event.v1.schema.json": "backend-compatible",
            "security/container-images.json": "backend-compatible",
            REVISION: "postgres-migration",
            "services/telemetry-service/migrations/env.py": "postgres-migration",
            "infrastructure/systemd/nexolab-dr-backup.service": "critical-infra",
            "scripts/nexolab-dr-scheduled-backup.py": "critical-infra",
            "security/disaster-recovery-assets.json": "critical-infra",
            # #2361 review: a service's host deployment files are infrastructure
            "services/nexolab-mcp/deploy/nexolab-mcp.service": "critical-infra",
            "services/nexolab-mcp/deploy/compose.mcp.yaml": "critical-infra",
            "services/telemetry-service/Dockerfile": "backend-compatible",
            # #2361 review: development validators are named one by one; recovery validators stay critical
            "scripts/validate-project-state.py": "no-runtime",
            "scripts/classify-release-gate.py": "no-runtime",
            "scripts/validate-site-dr-inventory-v2.py": "critical-infra",
            "scripts/validate-disaster-recovery-assets.py": "critical-infra",
            "scripts/validate-new-recovery-contract.py": "critical-infra",
        }
        for path, expected in cases.items():
            with self.subTest(path=path):
                self.assertEqual(crg.path_category(path), expected)

    def test_unknown_paths_are_unknown(self) -> None:
        for path in ("middleware.ts", "lib/new-runtime.ts", "Makefile"):
            with self.subTest(path=path):
                self.assertIsNone(crg.path_category(path))


class RevisionTests(unittest.TestCase):
    def test_a_revision_with_a_working_downgrade_is_reversible(self) -> None:
        self.assertEqual(crg.revision_findings(REVERSIBLE), [])

    def test_a_missing_empty_or_raising_downgrade_is_irreversible(self) -> None:
        add = '    op.add_column("t", sa.Column("c", sa.Text()))'
        self.assertIn("no downgrade()", crg.revision_findings(revision(add, None)))
        self.assertIn("downgrade() does nothing", crg.revision_findings(revision(add, "    pass")))
        self.assertIn("downgrade() does nothing", crg.revision_findings(revision(add, '    """Nothing."""')))
        self.assertIn("downgrade() raises",
                      crg.revision_findings(revision(add, '    raise NotImplementedError("one way")')))

    def test_a_downgrade_delegating_to_a_failing_or_empty_helper_is_irreversible(self) -> None:
        """#2361 review: downgrade() -> _unsupported() that always raises, or a helper that does nothing."""
        add = '    op.add_column("t", sa.Column("c", sa.Text()))'
        raising = 'def _unsupported() -> None:\n    raise NotImplementedError("one way")\n'
        self.assertIn("downgrade() raises", crg.revision_findings(revision(add, "    _unsupported()", raising)))
        nested = raising + '\n\ndef _reverse() -> None:\n    _unsupported()\n'
        self.assertIn("downgrade() raises", crg.revision_findings(revision(add, "    _reverse()", nested)))
        empty = 'def _nothing() -> None:\n    """Kept for history."""\n'
        self.assertIn("downgrade() does nothing", crg.revision_findings(revision(add, "    _nothing()", empty)))
        working = 'def _drop() -> None:\n    op.drop_column("t", "c")\n'
        self.assertEqual(crg.revision_findings(revision(add, "    _drop()", working)), [])
        conditional = 'def _maybe() -> None:\n    if False:\n        raise RuntimeError()\n    op.drop_column("t", "c")\n'
        self.assertEqual(crg.revision_findings(revision(add, "    _maybe()", conditional)), [])

    def test_a_diagnostic_only_downgrade_does_nothing(self) -> None:
        """#2361 review: printing or logging a message reverses nothing."""
        rename = '    op.rename_table("readings", "readings_v2")'
        for body in ('    print("Downgrade unsupported; restore the backup")',
                     '    logger.warning("restore the backup")\n    note = "manual"',
                     '    if True:\n        warnings.warn("restore the backup")'):
            with self.subTest(body=body):
                self.assertIn("downgrade() does nothing", crg.revision_findings(revision(rename, body)))
        working = crg.revision_findings(revision(rename, '    op.rename_table("readings_v2", "readings")'))
        self.assertEqual(working, [])
        empty_batch = crg.revision_findings(revision(rename, '    with op.batch_alter_table("readings_v2") as batch:\n        pass'))
        self.assertIn("downgrade() does nothing", empty_batch)
        batch = crg.revision_findings(revision('    op.add_column("t", c)',
                                               '    with op.batch_alter_table("t") as b:\n        b.drop_column("c")'))
        self.assertEqual(batch, [])

    def test_mutated_sql_objects_lose_trust(self) -> None:
        """#2361 review: `SQL.text = "DROP" + …` changes a trusted sa.text() object."""
        prelude = 'SQL = sa.text("SELECT 1")\n'
        for statement in ('SQL.text = "DROP" + " TABLE old_data"\n', 'setattr(SQL, "text", build())\n',
                          'SQLS = ("SELECT 1",)\nSQLS[0].x = build()\n'):
            with self.subTest(statement=statement):
                name = "SQLS[0]" if "SQLS" in statement else "SQL"
                found = crg.revision_findings(revision(f"    op.execute({name})", '    op.create_table("old_data")',
                                                       prelude + statement))
                self.assertIn("upgrade() executes an expression that cannot be inspected", found)
        in_function = crg.revision_findings(revision(
            '    SQL.text = "DROP" + " TABLE old_data"\n    op.execute(SQL)', '    op.create_table("old_data")', prelude))
        self.assertIn("upgrade() executes an expression that cannot be inspected", in_function)
        local = crg.revision_findings(revision(
            '    SQL = sa.text("SELECT 1")\n    SQL.text = "DROP" + " TABLE old_data"\n    op.execute(SQL)',
            '    op.create_table("old_data")'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", local)
        # a name holding a text() object is never trusted (mutable, also through aliases); a string constant is
        by_name = crg.revision_findings(revision("    op.execute(SQL)", '    op.execute("SELECT 2")', prelude))
        self.assertIn("upgrade() executes an expression that cannot be inspected", by_name)
        string = crg.revision_findings(revision("    op.execute(SQL)", '    op.execute("SELECT 2")', 'SQL = "SELECT 1"\n'))
        self.assertEqual(string, [])
        inline = crg.revision_findings(revision('    op.execute(sa.text("SELECT 1"))', '    op.execute("SELECT 2")'))
        self.assertEqual(inline, [])

    def test_module_aliases_and_hidden_generators(self) -> None:
        """#2361 review: `worker = legacy` then worker.backfill(); `return op.x()` followed by an unreachable yield."""
        aliased = crg.revision_findings(revision("    worker.backfill(op.get_bind())", '    op.execute("SELECT 1")',
                                                 "import legacy_migrations\nworker = legacy_migrations\n"))
        self.assertTrue(any(f.startswith("upgrade() calls an imported helper") for f in aliased), aliased)
        local = crg.revision_findings(revision("    w = legacy_migrations\n    w2 = w\n    w2.backfill()",
                                               '    op.execute("SELECT 1")', "import legacy_migrations\n"))
        self.assertTrue(any(f.startswith("upgrade() calls an imported helper") for f in local), local)
        hidden = crg.revision_findings(revision('    op.rename_table("readings", "readings_v2")',
                                                '    return op.rename_table("readings_v2", "readings")\n    yield'))
        self.assertIn("downgrade() does nothing", hidden)

    def test_nested_loops_and_scoped_imports(self) -> None:
        """#2361 review: an inner loop over an outer loop variable; a local `import json as helper` elsewhere."""
        nested = crg.revision_findings(revision(
            '    for SQL in ("DROP",):\n        for statement in (SQL,):\n            op.execute(f"{statement} TABLE old_data")',
            '    op.create_table("old_data")', 'SQL = "SELECT"\n'))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", nested)
        scoped = crg.revision_findings(revision("    helper.backfill(op.get_bind())",
                                                '    import json as helper\n    op.execute("SELECT 1")',
                                                "import legacy_migrations as helper\n"))
        self.assertTrue(any(f.startswith("upgrade() calls an imported helper") for f in scoped), scoped)
        for prelude in ("from legacy_migrations import backfill as text\n", "from legacy import run as Column\n",
                        "import legacy\ntext = legacy.backfill\n"):
            with self.subTest(prelude=prelude):
                name = "Column" if "Column" in prelude else "text"
                found = crg.revision_findings(revision(f"    {name}(op.get_bind())", '    op.execute("SELECT 1")', prelude))
                self.assertIn(f"upgrade() calls an uninspected helper: {name}", found)
        safe_text = crg.revision_findings(revision('    op.execute(text("SELECT 1"))', '    op.execute("SELECT 2")',
                                                   "from sqlalchemy import text\n"))
        self.assertEqual(safe_text, [])
        for prelude, call, finding in (
                ("from alembic.op import drop_table\n", 'drop_table("old_data")', "upgrade() calls drop_table"),
                ("from alembic.op import execute\n", 'execute("DROP" + " TABLE x")',
                 "upgrade() executes an expression that cannot be inspected"),
                ("from alembic.op import execute\n", 'execute("DELETE FROM t")', "destructive SQL outside downgrade(): DELETE FROM"),
                ("from alembic.op import alter_column\n", 'alter_column("t", "c", type_=sa.Integer())',
                 "upgrade() changes a column type (values may be rewritten)")):
            with self.subTest(call=call):
                found = crg.revision_findings(revision(f"    {call}", '    op.create_table("old_data")', prelude))
                self.assertIn(finding, found)
        for prelude, body, finding in (
                ("from alembic.op import drop_table as discard\n", '    discard("readings")', "upgrade() calls drop_table"),
                ("", '    discard = op.drop_table\n    discard("readings")', "upgrade() calls drop_table"),
                ("from alembic.op import execute as run\n", '    run("DROP" + " TABLE x")',
                 "upgrade() executes an expression that cannot be inspected"),
                ("from alembic import op\nd1 = op.drop_table\nd2 = d1\n", '    d2("readings")', "upgrade() calls drop_table")):
            with self.subTest(body=body):
                found = crg.revision_findings(revision(body, '    op.create_table("readings")', prelude))
                self.assertIn(finding, found)
        for name in ("alter_column", "bulk_insert", "execute"):
            with self.subTest(name=name):
                named = crg.revision_findings(revision(f"    legacy_migrations.{name}(op.get_bind())",
                                                       '    op.execute("SELECT 1")', "import legacy_migrations\n"))
                self.assertTrue(any(f.startswith("upgrade() calls an imported helper") for f in named), named)
        cyclic = crg.revision_findings(revision("    for x in (x,):\n        op.execute(x)", "    pass"))
        self.assertIn("upgrade() executes an expression that cannot be inspected", cyclic)

    def test_alias_tracking_ends_and_generator_expressions_are_deferred(self) -> None:
        """#2361 review: reassigned aliases must not loop forever; an unconsumed genexp runs nothing."""
        import signal
        def timeout(*_):
            raise TimeoutError("alias propagation did not converge")
        previous = signal.signal(signal.SIGALRM, timeout)
        signal.alarm(10)
        try:
            for prelude in ("import legacy, other\nworker = legacy\nworker = other\n",
                            "import legacy\nworker = legacy\nworker = legacy.worker\n"):
                with self.subTest(prelude=prelude):
                    found = crg.revision_findings(revision("    worker.run()", '    op.execute("SELECT 1")', prelude))
                    self.assertTrue(any(f.startswith("upgrade() calls an imported helper") for f in found), found)
        finally:
            signal.alarm(0)
            signal.signal(signal.SIGALRM, previous)
        rename = '    op.rename_table("readings", "readings_v2")'
        deferred = crg.revision_findings(revision(
            rename, '    reversals = (op.rename_table("readings_v2", "readings") for _ in (1,))'))
        self.assertIn("downgrade() does nothing", deferred)
        # only straight-line operations count as rollback work, so a comprehension does not, even a consumed one
        consumed = crg.revision_findings(revision(
            rename, '    [op.rename_table("readings_v2", "readings") for _ in (1,)]'))
        self.assertIn("downgrade() does nothing", consumed)

    def test_a_migration_needs_a_reviewer_confirmation(self) -> None:
        report = crg.classify([("A", REVISION)], lambda _p: REVERSIBLE)
        self.assertTrue(any(g.startswith("a reviewer reads every revision") for g in gates(report)))

    def test_imported_module_helpers_are_opaque(self) -> None:
        """#2361 review: `legacy_migrations.backfill(op.get_bind())` runs code the scan cannot read."""
        for prelude, call in (("import legacy_migrations\n", "legacy_migrations.backfill(op.get_bind())"),
                              ("from app import maintenance as m\n", "m.reset(op.get_bind())"),
                              ("import app.data.cleanup\n", "app.data.cleanup.run()")):
            with self.subTest(call=call):
                found = crg.revision_findings(revision(f"    {call}", '    op.execute("SELECT 1")', prelude))
                self.assertTrue(any(f.startswith("upgrade() calls an imported helper") for f in found), found)
        safe = crg.revision_findings(revision(
            '    op.add_column("t", sa.Column("c", sa.DateTime(), server_default=sa.text("now()")))\n'
            '    stamp = datetime.datetime.now()\n    payload = json.dumps({"a": 1})',
            '    op.drop_column("t", "c")',
            "import datetime\nimport json\nimport sqlalchemy as sa\nfrom alembic import op\n"))
        self.assertEqual(safe, [])

    def test_anonymous_blocks_are_opaque(self) -> None:
        """#2361 review: DO $$ BEGIN CALL purge_readings(); END $$ runs code that cannot be read."""
        for statement in ("DO $$ BEGIN CALL purge_readings(); END $$;", "DO $$ BEGIN PERFORM purge(); END $$",
                          "do language plpgsql $body$ begin perform purge(); end $body$"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
                self.assertTrue(any("anonymous DO block" in f or "CALL of a stored procedure" in f for f in found), found)

    def test_aliases_indirect_calls_and_operation_objects(self) -> None:
        """#2361 review: mutation through an alias; getattr(op, "execute")(…); op.invoke(DropTableOp(…))."""
        aliased = crg.revision_findings(revision(
            '    alias = SQL\n    alias.text = "DROP" + " TABLE old_data"\n    op.execute(SQL)',
            '    op.create_table("old_data")', 'SQL = sa.text("SELECT 1")\n'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", aliased)
        for call in ('getattr(op, "execute")("DROP" + " TABLE old_data")', 'OPS["execute"]("x")',
                     '(lambda: op.drop_table("t"))()'):
            with self.subTest(call=call):
                found = crg.revision_findings(revision(f"    {call}", '    op.create_table("old_data")'))
                self.assertIn("upgrade() makes an indirect call that cannot be inspected", found)
        operation = crg.revision_findings(revision('    op.invoke(ops.DropTableOp("old_data"))', '    op.create_table("old_data")'))
        self.assertIn("upgrade() calls DropTableOp", operation)
        schema_only = crg.revision_findings(revision('    op.invoke(ops.DropIndexOp("ix"))', '    op.create_index("ix", "t", ["c"])'))
        self.assertEqual(schema_only, [])

    def test_match_captures_and_star_imports_rebind_names(self) -> None:
        """#2361 review: `case SQL:` rebinds SQL; `from x import *` can rebind anything."""
        prelude = 'SQL = "SELECT 1"\n'
        for statement in ('match ("DROP" + " TABLE old_data"):\n    case SQL:\n        pass\n',
                          'match build():\n    case [*SQL]:\n        pass\n',
                          'match build():\n    case {**SQL}:\n        pass\n',
                          'match build():\n    case str() as SQL:\n        pass\n',
                          "from legacy_sql import *\n",
                          "if True:\n    from legacy_sql import *\n",
                          "try:\n    from legacy_sql import *\nexcept ImportError:\n    pass\n"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision("    op.execute(SQL)", '    op.create_table("old_data")',
                                                       prelude + statement))
                self.assertIn("upgrade() executes an expression that cannot be inspected", found)
        local = crg.revision_findings(revision(
            '    match build():\n        case SQL:\n            op.execute(SQL)', "    pass", prelude))
        self.assertIn("upgrade() executes an expression that cannot be inspected", local)

    def test_operations_after_a_return_are_unreachable(self) -> None:
        """#2361 review: `return` before op.rename_table() means the rollback never runs."""
        rename = '    op.rename_table("readings", "readings_v2")'
        for body in ('    return\n    op.rename_table("readings_v2", "readings")',
                     '    if True:\n        return\n        op.rename_table("readings_v2", "readings")',
                     '    if True:\n        return\n    op.rename_table("readings_v2", "readings")',
                     '    if flag:\n        return\n    else:\n        raise RuntimeError()\n    op.rename_table("readings_v2", "readings")',
                     '    while True:\n        pass\n    op.rename_table("readings_v2", "readings")',
                     '    try:\n        return\n    finally:\n        pass\n    op.rename_table("readings_v2", "readings")',
                     '    if False:\n        op.rename_table("readings_v2", "readings")',
                     '    for table in ():\n        op.rename_table("readings_v2", "readings")',
                     '    for table in range(0):\n        op.rename_table("readings_v2", "readings")',
                     '    return False and op.rename_table("readings_v2", "readings")',
                     '    return True or op.rename_table("readings_v2", "readings")',
                     '    return op.rename_table("readings_v2", "readings") if False else None',
                     '    return [op.rename_table("readings_v2", "readings") for _ in ()]',
                     '    return [op.rename_table("readings_v2", "readings") for _ in "ab" if False]',
                     '    for _ in (1,):\n        break\n    else:\n        op.rename_table("readings_v2", "readings")',
                     '    for table in TABLES:\n        op.rename_table("readings_v2", "readings")',
                     '    while True:\n        op.rename_table("readings_v2", "readings")\n        break',
                     '    if flag:\n        op.rename_table("readings_v2", "readings")',
                     '    for _ in (1,):\n        return\n    op.rename_table("readings_v2", "readings")',
                     '    match 1:\n        case 1:\n            return\n    op.rename_table("readings_v2", "readings")',
                     '    match 1:\n        case 1.0:\n            return\n    op.rename_table("readings_v2", "readings")',
                     '    for name in ():\n        pass\n    else:\n        return\n    op.rename_table("readings_v2", "readings")',
                     '    while flag:\n        pass\n    else:\n        return\n    op.rename_table("readings_v2", "readings")',
                     '    match flag:\n        case 2:\n            return\n        case _:\n            return\n'
                     '    op.rename_table("readings_v2", "readings")',
                     '    assert False, "rollback is unsupported"\n    op.rename_table("readings_v2", "readings")',
                     '    assert not True\n    op.rename_table("readings_v2", "readings")',
                     '    sys.exit(1)\n    op.rename_table("readings_v2", "readings")',
                     '    os._exit(1)\n    op.rename_table("readings_v2", "readings")',
                     '    try:\n        x = 1\n    except Exception:\n        return\n    else:\n        return\n'
                     '    op.rename_table("readings_v2", "readings")',
                     '    for _ in (1,):\n        if flag:\n            return\n        else:\n            raise RuntimeError()\n'
                     '    op.rename_table("readings_v2", "readings")',
                     '    if op.get_bind().dialect.name == "postgresql":\n        return\n    op.rename_table("readings_v2", "readings")',
                     '    dialect = op.get_bind().dialect.name\n    if dialect != "sqlite":\n        return\n    op.rename_table("readings_v2", "readings")',
                     # positive evidence only: short-circuits and conditional expressions never count
                     '    return flag and op.rename_table("readings_v2", "readings")',
                     '    return True and op.rename_table("readings_v2", "readings")',
                     '    return op.rename_table("readings_v2", "readings") if True else None'):
            with self.subTest(body=body):
                found = crg.revision_findings(revision(rename, body))
                # a downgrade that fails on every path is reported as raising, one that skips its work as doing nothing
                self.assertTrue({"downgrade() does nothing", "downgrade() raises"} & set(found), found)
        returned = crg.revision_findings(revision(rename, '    return op.rename_table("readings_v2", "readings")'))
        self.assertEqual(returned, [])
        # a possible return before the rollback is a completion without rollback work (#2361 review: `if skip:
        # return` in a helper called with skip=True)
        conditional = crg.revision_findings(revision(
            rename, '    if flag:\n        return\n    op.rename_table("readings_v2", "readings")'))
        self.assertIn("downgrade() does nothing", conditional)
        for body in ('    while flag:\n        return\n    op.rename_table("readings_v2", "readings")',
                     '    for name in names:\n        if name:\n            break\n    else:\n        return\n'
                     '    op.rename_table("readings_v2", "readings")',
                     '    match flag:\n        case 1:\n            return\n    op.rename_table("readings_v2", "readings")',
                     '    match 1:\n        case 1 if flag:\n            return\n    op.rename_table("readings_v2", "readings")',
                     '    match flag:\n        case 1:\n            pass\n        case _:\n            return\n'
                     '    op.rename_table("readings_v2", "readings")',
                     '    try:\n        x = 1\n    except Exception:\n        pass\n    else:\n        return\n'
                     '    op.rename_table("readings_v2", "readings")',
                     '    for _ in TABLES:\n        return\n    op.rename_table("readings_v2", "readings")'):
            with self.subTest(body=body):
                self.assertIn("downgrade() does nothing", crg.revision_findings(revision(rename, body)))
        for body in ('    for skip in (True,):\n        if skip:\n            break\n'
                     '        op.rename_table("readings_v2", "readings")',
                     '    for skip in (True,):\n        if skip:\n            continue\n'
                     '        op.rename_table("readings_v2", "readings")',
                     '    for skip in (True,):\n        if True:\n            if skip:\n                break\n'
                     '            op.rename_table("readings_v2", "readings")',
                     '    for skip in (True,):\n        with ctx():\n            if skip:\n                continue\n'
                     '            op.rename_table("readings_v2", "readings")'):
            with self.subTest(body=body):
                self.assertIn("downgrade() does nothing", crg.revision_findings(revision(rename, body)))
        inner_loop = crg.revision_findings(revision(rename, '    for table in ("readings_v2",):\n'
                                                            '        for _ in (1,):\n            break\n'
                                                            '        op.rename_table(table, "readings")'))
        self.assertEqual(inner_loop, [])
        raising_skip = crg.revision_findings(revision(
            rename, '    _undo(True)', 'def _undo(skip):\n    if skip:\n        raise RuntimeError("unsupported")\n'
            '    op.rename_table("readings_v2", "readings")\n'))
        self.assertTrue({"downgrade() raises", "downgrade() does nothing"} & set(raising_skip), raising_skip)
        for call, signature in (("_undo()", "skip=True"), ("_undo()", "*, skip=True"), ("_undo(1)", "a, skip=True")):
            with self.subTest(call=call, signature=signature):
                found = crg.revision_findings(revision(
                    rename, f"    {call}", f"def _undo({signature}):\n    if skip:\n        raise RuntimeError('x')\n"
                    '    op.rename_table("readings_v2", "readings")\n'))
                self.assertTrue({"downgrade() raises", "downgrade() does nothing"} & set(found), found)
        overridden = crg.revision_findings(revision(
            rename, '    _undo(skip=False)', "def _undo(skip=True):\n    if skip:\n        raise RuntimeError('x')\n"
            '    op.rename_table("readings_v2", "readings")\n'))
        self.assertEqual(overridden, [])
        working = crg.revision_findings(revision(
            rename, '    _undo(False)', 'def _undo(skip):\n    if skip:\n        raise RuntimeError("unsupported")\n'
            '    op.rename_table("readings_v2", "readings")\n'))
        self.assertEqual(working, [])
        caught = crg.revision_findings(revision(
            rename, '    _undo(True)', 'def _undo(skip):\n    try:\n        if skip:\n            raise RuntimeError("skip")\n'
            '        op.rename_table("readings_v2", "readings")\n    except RuntimeError:\n        pass\n'))
        self.assertIn("downgrade() does nothing", caught)
        reraised = crg.revision_findings(revision(
            rename, '    try:\n        op.rename_table("readings_v2", "readings")\n    except Exception:\n        raise'))
        self.assertEqual(reraised, [])
        helper_skip = crg.revision_findings(revision(
            rename, '    _undo(True)', 'def _undo(skip):\n    if skip:\n        return\n'
                                      '    op.rename_table("readings_v2", "readings")\n'))
        self.assertIn("downgrade() does nothing", helper_skip)
        for body in ('    with suppress(Exception):\n        raise RuntimeError()\n    op.rename_table("readings_v2", "readings")',
                     '    try:\n        raise RuntimeError()\n    except RuntimeError:\n        pass\n    op.rename_table("readings_v2", "readings")'):
            with self.subTest(body=body):
                self.assertEqual(crg.revision_findings(revision(rename, body)), [])
        index_sql = crg.revision_findings(revision(
            '    op.execute("CREATE INDEX ix_readings ON readings (reset_readings(value))")', '    op.drop_index("ix_readings")'))
        self.assertTrue(any("cannot be inspected: reset_readings" in f for f in index_sql), index_sql)
        clean_sql = crg.revision_findings(revision(
            '    op.execute("CREATE UNIQUE INDEX ix ON readings (lower(name), id) INCLUDE (value)")',
            '    op.drop_index("ix")'))
        self.assertEqual(clean_sql, [])
        for body in ('    if flag:\n        op.rename_table("readings_v2", "readings")\n    else:\n        op.execute("SELECT 1")',
                     '    if op.get_bind().dialect.name == "postgresql":\n        op.rename_table("readings_v2", "readings")',
                     '    dialect = op.get_bind().dialect.name\n    if dialect != "postgresql":\n        pass\n'
                     '    else:\n        op.rename_table("readings_v2", "readings")',
                     '    for table in reversed(("readings_v2",)):\n        op.rename_table(table, "readings")',
                     '    with op.batch_alter_table("readings_v2") as batch:\n        batch.drop_column("c")',
                     '    try:\n        op.rename_table("readings_v2", "readings")\n    except Exception:\n        raise'):
            with self.subTest(body=body):
                self.assertEqual(crg.revision_findings(revision(rename, body)), [])
        for body in ('    for _ in (1,):\n        break\n    op.rename_table("readings_v2", "readings")',
                     '    assert flag\n    op.rename_table("readings_v2", "readings")',
                     '    for _ in (1,):\n        continue\n    op.rename_table("readings_v2", "readings")'):
            with self.subTest(body=body):
                self.assertEqual(crg.revision_findings(revision(rename, body)), [])
        scalar = crg.revision_findings(revision('    op.get_bind().scalar(sa.select(sa.func.reset_readings()))',
                                                '    op.execute("UPDATE readings SET value = NULL")'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", scalar)
        cleared = crg.revision_findings(revision(rename, '    for table in TABLES:\n        op.rename_table(table, "readings")',
                                                 'TABLES = ["readings_v2"]\nTABLES.clear()\n'))
        self.assertIn("downgrade() does nothing", cleared)
        shadowed = crg.revision_findings(revision(
            rename, '    _undo(())', 'tables = ("readings_v2",)\n\n\ndef _undo(tables):\n'
                                    '    for table in tables:\n        op.rename_table(table, "readings")\n'))
        self.assertIn("downgrade() does nothing", shadowed)
        for body, prelude in (('    _undo = lambda: None\n    _undo()', ''),
                              ('    _undo()', '_undo = print\n'),
                              ('    _undo()', 'from os import getcwd as _undo\n')):
            with self.subTest(body=body, prelude=prelude):
                found = crg.revision_findings(revision(
                    rename, body, 'def _undo():\n    op.rename_table("readings_v2", "readings")\n\n\n' + prelude))
                self.assertIn("downgrade() does nothing", found)
        helper = crg.revision_findings(revision(
            rename, '    _undo()', 'def _undo():\n    op.rename_table("readings_v2", "readings")\n'))
        self.assertEqual(helper, [])
        rollback_class = ('class Rollback:\n    @staticmethod\n    def unsupported():\n        if True:\n'
                          '            raise RuntimeError("unsupported")\n')
        for body, extra in (('    Rollback.unsupported()\n    op.rename_table("readings_v2", "readings")', ''),
                            ('    Rollback()\n    op.rename_table("readings_v2", "readings")', ''),
                            ('    rollback.unsupported()\n    op.rename_table("readings_v2", "readings")',
                             'rollback = Rollback\n'),
                            ('    hooks.run()\n    op.rename_table("readings_v2", "readings")', 'hooks = Rollback()\n')):
            with self.subTest(body=body):
                self.assertIn("downgrade() does nothing",
                              crg.revision_findings(revision(rename, body, rollback_class + extra)))
        after = crg.revision_findings(revision(
            rename, '    op.rename_table("readings_v2", "readings")\n    Rollback.unsupported()', rollback_class))
        self.assertIn("downgrade() calls code that cannot be inspected: Rollback", after)
        callback = crg.revision_findings(revision(
            rename, '    _undo(Rollback.unsupported)', rollback_class + '\n\ndef _undo(finish):\n'
            '    op.rename_table("readings_v2", "readings")\n    finish()\n'))
        self.assertIn("downgrade() calls code that cannot be inspected: finish", callback)
        external = crg.revision_findings(revision(
            rename, '    op.rename_table("readings_v2", "readings")\n    legacy.finish()', "import legacy\n"))
        self.assertIn("downgrade() calls code that cannot be inspected: legacy", external)
        rebound_alias = crg.revision_findings(revision(
            rename, '    undo("readings_v2", "readings")', 'undo = op.rename_table\nundo = print\n'))
        self.assertIn("downgrade() does nothing", rebound_alias)
        single_alias = crg.revision_findings(revision(
            rename, '    undo("readings_v2", "readings")', 'undo = op.rename_table\n'))
        self.assertEqual(single_alias, [])
        failing = 'def _fail():\n    if True:\n        raise NotImplementedError("one way")\n\n\n'
        for body in ('    _fail()\n    op.rename_table("readings_v2", "readings")',
                     '    if _fail():\n        pass\n    op.rename_table("readings_v2", "readings")',
                     '    match 1:\n        case _ if _fail():\n            pass\n    op.rename_table("readings_v2", "readings")',
                     '    def helper(value=_fail()):\n        pass\n    op.rename_table("readings_v2", "readings")',
                     '    @_fail\n    def inner():\n        pass\n    op.rename_table("readings_v2", "readings")',
                     '    _fail().value = 1\n    op.rename_table("readings_v2", "readings")',
                     '    data = {}\n    data[_fail()] = 1\n    op.rename_table("readings_v2", "readings")',
                     '    class Hooks(_fail()):\n        pass\n    op.rename_table("readings_v2", "readings")',
                     '    class Hooks:\n        _fail()\n    op.rename_table("readings_v2", "readings")',
                     '    fail = _fail\n    fail()\n    op.rename_table("readings_v2", "readings")',
                     '    fail = _fail\n    again = fail\n    again()\n    op.rename_table("readings_v2", "readings")',
                     '    fail = getattr(sys, "exit")\n    fail()\n    op.rename_table("readings_v2", "readings")',
                     '    for _ in _fail():\n        pass\n    op.rename_table("readings_v2", "readings")',
                     '    op.execute(_fail())',
                     '    op.execute(sys.exit(1))',
                     '    _check()\n    op.rename_table("readings_v2", "readings")'):
            with self.subTest(body=body):
                found = crg.revision_findings(revision(
                    rename, body, failing + 'def _check():\n    _fail()\n    return 1\n'))
                self.assertTrue({"downgrade() does nothing", "downgrade() raises"} & set(found), found)
        for body in ('    op.rename_table("readings_v2", "readings")\n    if True:\n        raise NotImplementedError("x")',
                     '    op.rename_table("readings_v2", "readings")\n    _fail()',
                     '    op.rename_table("readings_v2", "readings")\n    try:\n        raise RuntimeError()\n'
                     '    except RuntimeError:\n        raise',
                     '    op.rename_table("readings_v2", "readings")\n    try:\n        return\n'
                     '    finally:\n        raise RuntimeError("x")',
                     '    op.rename_table("readings_v2", "readings")\n'
                     '    if op.get_bind().dialect.name == "postgresql":\n        raise RuntimeError("x")\n    return',
                     '    op.rename_table("readings_v2", "readings")\n    return _fail()',
                     '    op.rename_table("readings_v2", "readings")\n    result = 1 + _fail()',
                     '    op.rename_table("readings_v2", "readings")\n    return True and _fail()',
                     '    op.rename_table("readings_v2", "readings")\n    return False or _fail()',
                     '    op.rename_table("readings_v2", "readings")\n    return _fail() if True else None',
                     '    op.rename_table("readings_v2", "readings")\n    return sys.exit("unsupported")',
                     '    op.rename_table("readings_v2", "readings")\n    stop = sys.exit\n    stop("unsupported")',
                     '    with op.batch_alter_table("readings_v2"):\n        raise RuntimeError("unsupported")\n'
                     '    op.rename_table("readings_v2", "readings")',
                     '    op.rename_table("readings_v2", "readings")\n    try:\n        raise RuntimeError("unsupported")\n'
                     '    except ValueError:\n        return',
                     '    op.rename_table("readings_v2", "readings")\n    result = os._exit(1)',
                     '    op.rename_table("readings_v2", "readings")\n    match 1:\n        case 0:\n            return\n'
                     '        case _:\n            raise RuntimeError("unsupported")',
                     '    op.rename_table("readings_v2", "readings")\n    match -1:\n        case -1:\n'
                     '            raise RuntimeError("unsupported")\n        case _:\n            return',
                     '    op.rename_table("readings_v2", "readings")\n    match 1:\n        case _ if False:\n            return\n'
                     '        case _:\n            raise RuntimeError("unsupported")'):
            with self.subTest(body=body):
                self.assertIn("downgrade() raises", crg.revision_findings(revision(rename, body, failing)))
        for body in ('    op.rename_table("readings_v2", "readings")\n    if flag:\n        raise RuntimeError()',
                     '    op.rename_table("readings_v2", "readings")\n'
                     '    if op.get_bind().dialect.name == "sqlite":\n        raise RuntimeError("x")\n    return',
                     '    op.rename_table("readings_v2", "readings")\n    try:\n        return\n    finally:\n        if flag:\n'
                     '            raise RuntimeError("x")',
                     '    op.rename_table("readings_v2", "readings")\n    if flag:\n        _fail()'):
            with self.subTest(body=body):
                self.assertEqual(crg.revision_findings(revision(rename, body)), [])
        steps = crg.revision_findings(revision(
            rename, '    op.rename_table("readings_v2", "readings")\n    for _ in STEPS:\n        raise RuntimeError("x")',
            'STEPS = (1,)\n'))
        self.assertIn("downgrade() raises", steps)
        shadowed_steps = crg.revision_findings(revision(
            rename, '    STEPS = ()\n    op.rename_table("readings_v2", "readings")\n    for _ in STEPS:\n'
                    '        raise RuntimeError("x")', 'STEPS = (1,)\n'))
        self.assertEqual(shadowed_steps, [])
        module_alias = crg.revision_findings(revision(
            rename, '    op.rename_table("readings_v2", "readings")\n    fail()', failing + 'fail = _fail\n'))
        self.assertIn("downgrade() raises", module_alias)
        short_circuit = crg.revision_findings(revision(
            rename, '    op.rename_table("readings_v2", "readings")\n    return flag and _fail()', failing))
        self.assertEqual(short_circuit, [])
        callback = 'def _rewrite(target, connection, **kw):\n    connection.execute(readings.update().values(value=0))\n'
        rewriter = ('class Rewriter:\n    @staticmethod\n    def run(connection):\n'
                    '        connection.execute(readings.update().values(value=0))\n')
        for body in ('    op.create_table("audit")\n    Rewriter.run(op.get_bind())',
                     '    op.create_table("audit")\n    Rewriter().run(op.get_bind())'):
            with self.subTest(body=body):
                found = crg.revision_findings(revision(body, '    op.drop_table("audit")', rewriter))
                self.assertIn("upgrade() executes an expression that cannot be inspected", found)
        for body, prelude in (('    sa.event.listen(metadata, "after_create", rewrite)\n    metadata.create_all(op.get_bind())',
                               'from legacy_migrations import rewrite\n'),
                              ('    sa.event.listen(metadata, "after_create", legacy_migrations.rewrite)\n'
                               '    metadata.create_all(op.get_bind())', 'import legacy_migrations\n')):
            with self.subTest(body=body):
                found = crg.revision_findings(revision(body, '    op.drop_table("audit")', prelude))
                self.assertTrue(any(f.startswith("upgrade() passes an imported callable") for f in found), found)
        module_registration = crg.revision_findings(revision(
            '    metadata.create_all(op.get_bind())', '    op.drop_table("audit")',
            'from legacy_migrations import rewrite\n\nsa.event.listen(metadata, "after_create", rewrite)\n'))
        self.assertTrue(any(f.startswith("upgrade() passes an imported callable") for f in module_registration),
                        module_registration)
        for prelude in ('from legacy_migrations import rewrite\n\n\nclass Hooks:\n'
                        '    sa.event.listen(metadata, "after_create", rewrite)\n',
                        'from legacy_migrations import rewrite\n\n\ndef _noop(hook=sa.event.listen(metadata, '
                        '"after_create", rewrite)):\n    pass\n'):
            with self.subTest(prelude=prelude):
                found = crg.revision_findings(revision('    metadata.create_all(op.get_bind())',
                                                       '    op.drop_table("audit")', prelude))
                self.assertTrue(any(f.startswith("upgrade() passes an imported callable") for f in found), found)
        ddl = crg.revision_findings(revision(
            '    verb = "UPDATE"\n    sa.event.listen(metadata, "after_create", sa.DDL(f"{verb} readings SET value = 0"))\n'
            '    metadata.create_all(op.get_bind())', '    op.drop_table("audit")'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", ddl)
        opaque_ddl = crg.revision_findings(revision(
            '    sa.event.listen(metadata, "after_create", sa.DDL(make_sql()))\n    metadata.create_all(op.get_bind())',
            '    op.drop_table("audit")'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", opaque_ddl)
        decorated = crg.revision_findings(revision(
            '    op.rename_table("readings", "readings_v2")', '    op.rename_table("readings_v2", "readings")',
            'def _skip(function):\n    def wrapped():\n        return None\n    return wrapped\n'
        ).replace("def downgrade()", "@_skip\ndef downgrade()"))
        self.assertIn("downgrade() is decorated or rebound: the code that runs cannot be inspected", decorated)
        skip = 'def _skip(function):\n    def wrapped():\n        return None\n    return wrapped\n\n\n'
        for prelude, body in ((skip + '@_skip\ndef _undo():\n    op.rename_table("readings_v2", "readings")\n', '    _undo()'),
                              (skip, '    @_skip\n    def _undo():\n        op.rename_table("readings_v2", "readings")\n'
                                     '    _undo()')):
            with self.subTest(body=body):
                found = crg.revision_findings(revision('    op.rename_table("readings", "readings_v2")', body, prelude))
                self.assertIn("downgrade() does nothing", found)
        rebound = crg.revision_findings(revision(
            '    op.rename_table("readings", "readings_v2")', '    op.rename_table("readings_v2", "readings")')
            + "\n\ndowngrade = print\n")
        self.assertIn("downgrade() is decorated or rebound: the code that runs cannot be inspected", rebound)
        unregistered = crg.revision_findings(revision(
            '    metadata.create_all(op.get_bind())', '    sa.event.remove(metadata, "after_create", _rewrite)\n'
            '    op.drop_table("audit")', callback + '\n\nsa.event.listen(metadata, "after_create", _rewrite)\n'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", unregistered)
        for body, prelude in (('    sa.event.listen(metadata, "after_create", _rewrite)\n    metadata.create_all(op.get_bind())',
                               callback),
                              ('    metadata.create_all(op.get_bind())',
                               '@sa.event.listens_for(metadata, "after_create")\n' + callback),
                              ('    metadata.create_all(op.get_bind())',
                               callback + '\n\nsa.event.listen(metadata, "after_create", _rewrite)\n')):
            with self.subTest(body=body):
                found = crg.revision_findings(revision(body, '    op.drop_table("audit")', prelude))
                self.assertIn("upgrade() executes an expression that cannot be inspected", found)
        returning = crg.revision_findings(revision(
            rename, '    _note()\n    op.rename_table("readings_v2", "readings")',
            'def _note():\n    if True:\n        return\n'))
        self.assertEqual(returning, [])
        loop_body = '    for table in TABLES:\n        op.rename_table(table, "readings")'
        for prelude in ('TABLES = ("readings_v2",)\nif (TABLES := ()):\n    pass\n',
                        'TABLES = ("readings_v2",)\nglobals()["TABLES"] = ()\n',
                        'import sys\nTABLES = ("readings_v2",)\nsetattr(sys.modules[__name__], "TABLES", ())\n',
                        'TABLES = ("readings_v2",)\ntry:\n    pass\nexcept Exception as TABLES:\n    pass\n'):
            with self.subTest(prelude=prelude):
                found = crg.revision_findings(revision(rename, loop_body, prelude))
                # dynamic rebinding (globals(), setattr on the module) also means downgrade() itself may be replaced
                self.assertTrue({"downgrade() does nothing",
                                 "downgrade() is decorated or rebound: the code that runs cannot be inspected"}
                                & set(found), found)
        constant = crg.revision_findings(revision(rename, '    for table in TABLES:\n        op.rename_table(table, "readings")',
                                                  'TABLES = ("readings_v2",)\n'))
        self.assertEqual(constant, [])
        sqlite_only = crg.revision_findings(revision(
            rename, '    if op.get_bind().dialect.name == "sqlite":\n        return\n    op.rename_table("readings_v2", "readings")'))
        self.assertEqual(sqlite_only, [])
        loop = crg.revision_findings(revision(rename, '    for table in ("readings_v2",):\n'
                                                      '        op.rename_table(table, "readings")'))
        self.assertEqual(loop, [])
        for statement in ("UPDATE ONLY (readings) SET value = 0", "UPDATE ONLY(readings) * SET value = 0",
                          "UPDATE ONLY ( public.readings ) AS r SET value = 0"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
                self.assertIn("destructive SQL outside downgrade(): UPDATE/MERGE overwrites stored values", found)
        for statement in ("DROP TYPE reading_value CASCADE", "DROP DOMAIN celsius CASCADE",
                          "DROP FUNCTION IF EXISTS stamp(integer) CASCADE", "ALTER TYPE reading DROP ATTRIBUTE value"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
                self.assertTrue(any(f.startswith("destructive SQL") for f in found), found)
        restrict = crg.revision_findings(revision('    op.execute("DROP TYPE IF EXISTS reading_value")',
                                                  '    op.execute("SELECT 1")'))
        self.assertEqual(restrict, [])
        sql_running = crg.revision_findings(revision(
            "    op.execute(\"SELECT query_to_xml('SELECT reset_readings()', false, false, '')\")",
            '    op.execute("SELECT 1")'))
        self.assertTrue(any("cannot be inspected: query_to_xml" in f for f in sql_running), sql_running)

    def test_a_called_nested_helper_that_raises_is_found(self) -> None:
        """#2361 review: downgrade() defines reverse() that raises, calls it, then an unreachable operation."""
        body = ('    def reverse():\n        raise NotImplementedError("one way")\n'
                '    reverse()\n    op.rename_table("readings_v2", "readings")')
        found = crg.revision_findings(revision('    op.rename_table("readings", "readings_v2")', body))
        self.assertIn("downgrade() raises", found)

    def test_generator_and_coroutine_rollbacks_do_nothing(self) -> None:
        """#2361 review: `yield op.rename_table(...)` in downgrade() is never consumed by Alembic."""
        rename = '    op.rename_table("readings", "readings_v2")'
        generator = crg.revision_findings(revision(rename, '    yield op.rename_table("readings_v2", "readings")'))
        self.assertIn("downgrade() does nothing", generator)
        helper = ('def _reverse():\n    yield op.rename_table("readings_v2", "readings")\n\n\n')
        called = crg.revision_findings(revision(rename, "    _reverse()", helper))
        self.assertIn("downgrade() does nothing", called)
        coroutine = ('async def _reverse():\n    op.rename_table("readings_v2", "readings")\n\n\n')
        self.assertIn("downgrade() does nothing", crg.revision_findings(revision(rename, "    _reverse()", coroutine)))

    def test_an_uncalled_nested_rollback_does_nothing(self) -> None:
        """#2361 review: defining reverse() inside downgrade() without calling it reverses nothing."""
        rename = '    op.rename_table("readings", "readings_v2")'
        defined = ('    def reverse():\n        op.rename_table("readings_v2", "readings")\n'
                   '    print("run reverse() by hand")')
        self.assertIn("downgrade() does nothing", crg.revision_findings(revision(rename, defined)))
        called = '    def reverse():\n        op.rename_table("readings_v2", "readings")\n    reverse()'
        self.assertEqual(crg.revision_findings(revision(rename, called)), [])
        lam = '    undo = lambda: op.rename_table("readings_v2", "readings")\n    print("not run")'
        self.assertIn("downgrade() does nothing", crg.revision_findings(revision(rename, lam)))

    def test_directly_imported_operations_count_as_work(self) -> None:
        """#2361 review: `from alembic.op import rename_table` in upgrade() with `downgrade(): pass` is not a merge."""
        prelude = "from alembic.op import rename_table\n"
        empty = crg.revision_findings(revision('    rename_table("readings", "readings_v2")', "    pass", prelude))
        self.assertIn("downgrade() does nothing", empty)
        working = crg.revision_findings(revision('    rename_table("readings", "readings_v2")',
                                                 '    rename_table("readings_v2", "readings")', prelude))
        self.assertEqual(working, [])
        aliased = crg.revision_findings(revision('    op.rename_table("a", "b")', '    undo("b", "a")',
                                                 "from alembic.op import rename_table as undo\n"))
        self.assertEqual(aliased, [])

    def test_a_merge_revision_that_does_nothing_both_ways_is_reversible(self) -> None:
        self.assertEqual(crg.revision_findings(revision("    pass", "    pass")), [])

    def test_destroying_data_on_upgrade_is_irreversible(self) -> None:
        drop = crg.revision_findings(revision('    op.drop_table("old")', '    op.create_table("old")'))
        self.assertIn("upgrade() calls drop_table", drop)
        column = crg.revision_findings(revision('    op.drop_column("t", "c")', '    op.add_column("t", c)'))
        self.assertIn("upgrade() calls drop_column", column)
        # SQL in a module constant that upgrade() executes
        prelude = 'CLEANUP = "DELETE FROM telemetry_samples WHERE captured_at < now()"'
        self.assertIn("destructive SQL outside downgrade(): DELETE FROM",
                      crg.revision_findings(revision("    op.execute(CLEANUP)", "    pass", prelude)))
        truncate = crg.revision_findings(revision('    op.execute("TRUNCATE alert_transitions")', "    pass"))
        self.assertIn("destructive SQL outside downgrade(): TRUNCATE", truncate)
        # #2361 review: ALTER TABLE ... DROP without COLUMN, and as one of several actions
        for statement in ("ALTER TABLE telemetry_samples DROP value", "alter table t add x int, drop y",
                          "ALTER TABLE IF EXISTS ONLY t DROP IF EXISTS c CASCADE"):
            found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
            self.assertIn("destructive SQL outside downgrade(): ALTER TABLE ... DROP", found, statement)
        for statement in ("ALTER TABLE t DROP CONSTRAINT fk", "ALTER TABLE t ALTER COLUMN c DROP DEFAULT",
                          "ALTER TABLE t ALTER COLUMN c DROP NOT NULL"):
            harmless = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
            self.assertEqual(harmless, [], statement)
        # #2361 review: a dropped schema, database or owned set takes its rows with it
        for statement, label in (("DROP SCHEMA archived CASCADE", "DROP SCHEMA"), ("drop database old", "DROP DATABASE"),
                                 ("DROP OWNED BY legacy", "DROP OWNED")):
            found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("CREATE SCHEMA x")'))
            self.assertIn(f"destructive SQL outside downgrade(): {label}", found)

    def test_destructive_operations_in_upgrade_helpers_are_found(self) -> None:
        """#2361 review: moving drop_table into a helper does not hide it; downgrade-only helpers do not count."""
        prelude = ('def _remove_old_data() -> None:\n    _really_remove()\n\n\n'
                   'def _really_remove() -> None:\n    op.drop_table("old_data")\n\n\n'
                   'def _restore() -> None:\n    op.execute("DELETE FROM t WHERE id = 1")\n    op.drop_column("t", "c")\n')
        hidden = crg.revision_findings(revision("    _remove_old_data()", '    op.create_table("old_data")', prelude))
        self.assertIn("upgrade() calls drop_table", hidden)
        downgrade_only = crg.revision_findings(revision('    op.add_column("t", c)', "    _restore()", prelude))
        self.assertEqual(downgrade_only, [])
        imported = crg.revision_findings(revision("    cleanup_rows()", "    pass",
                                                  "from app.maintenance import cleanup_rows\n"))
        self.assertIn("upgrade() calls an uninspected helper: cleanup_rows", imported)

    def test_sqlalchemy_deletes_and_opaque_executes_are_found(self) -> None:
        """#2361 review: op.execute(t.delete()) deletes rows without any SQL text."""
        prelude = 't = sa.table("telemetry_samples", sa.column("id"))\n'
        expression = crg.revision_findings(revision("    op.execute(t.delete())", '    op.add_column("x", c)', prelude))
        self.assertIn("upgrade() calls delete", expression)
        imported = crg.revision_findings(revision("    op.execute(delete(t))", "    pass", "from sqlalchemy import delete\n" + prelude))
        # sqlalchemy.delete is a known constructor now; the execute of its result is what cannot be inspected
        self.assertIn("upgrade() executes an expression that cannot be inspected", imported)
        opaque = crg.revision_findings(revision("    statement = build()\n    op.execute(statement)", "    pass"))
        self.assertIn("upgrade() executes an expression that cannot be inspected", opaque)
        plain = crg.revision_findings(revision('    op.execute(text("INSERT INTO t VALUES (1)"))\n    op.execute(SQL)',
                                               '    op.execute("UPDATE t SET c = NULL")', 'SQL = "SELECT 1"\n'))
        self.assertEqual(plain, [])

    def test_interpolated_sql_and_return_only_downgrades_are_caught(self) -> None:
        """#2361 review: «{operation} TABLE old_data» hides DROP TABLE; `return` alone undoes nothing."""
        prelude = 'operation = "DROP"\n'
        interpolated = crg.revision_findings(revision('    op.execute(f"{operation} TABLE old_data")',
                                                      '    op.create_table("old_data")', prelude))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", interpolated)
        built = crg.revision_findings(revision("    op.execute(SQL)", '    op.create_table("old_data")',
                                               'operation = "DROP"\nSQL = f"{operation} TABLE old_data"\n'))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", built)
        looped = crg.revision_findings(revision(
            '    for verb in ("CREATE", "DROP"):\n        op.execute(f"{verb} TABLE old_data")', "    pass"))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", looped)
        unknown = crg.revision_findings(revision('    op.execute(f"{compute()} TABLE old_data")', "    pass"))
        self.assertIn("upgrade() executes an expression that cannot be inspected", unknown)
        triggers = crg.revision_findings(revision(
            '    for table_name in ("session_events", "audit_log"):\n'
            '        op.execute(f"CREATE TRIGGER trg_{table_name} BEFORE UPDATE OR DELETE ON {table_name}")',
            '    op.execute("DROP TRIGGER trg_session_events")'))
        self.assertEqual(triggers, [])
        literal = crg.revision_findings(revision('    op.execute(f"SELECT 1")', '    op.execute("SELECT 2")'))
        self.assertEqual(literal, [])
        add = '    op.create_table("t")'
        for body in ("    return", "    return None", '    """Nothing."""\n    return'):
            with self.subTest(body=body):
                self.assertIn("downgrade() does nothing", crg.revision_findings(revision(add, body)))

    def test_local_bindings_shadow_module_constants(self) -> None:
        """#2361 review: a local `SQL = "DROP" + " TABLE x"` shadows a trusted module constant `SQL`."""
        prelude = 'SQL = "SELECT 1"\n'
        shadowed = crg.revision_findings(revision('    SQL = "DROP" + " TABLE old_data"\n    op.execute(SQL)',
                                                  '    op.create_table("old_data")', prelude))
        self.assertIn("upgrade() executes an expression that cannot be inspected", shadowed)
        helper = ('def _run(SQL) -> None:\n    op.execute(SQL)\n\n\n' + prelude)
        parameter = crg.revision_findings(revision('    _run("DROP TABLE old_data")', "    pass", helper))
        self.assertIn("upgrade() executes an expression that cannot be inspected", parameter)
        literal = crg.revision_findings(revision('    SQL = "DROP TABLE old_data"\n    op.execute(SQL)', "    pass",
                                                 prelude))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", literal)
        rendered = crg.revision_findings(revision('    verb = "DROP"\n    op.execute(f"{verb} TABLE old_data")', "    pass"))
        self.assertIn("upgrade() executes an expression that cannot be inspected", rendered)
        # #2361 review: a module value shadowed locally is never rendered into a local f-string
        shadow = crg.revision_findings(revision(
            '    verb = "DROP"\n    SQL = f"{verb} TABLE old_data"\n    op.execute(SQL)',
            '    op.create_table("old_data")', 'verb = "SELECT"\n'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", shadow)
        unshadowed = crg.revision_findings(revision('    op.execute(f"{verb} TABLE old_data")', "    pass",
                                                    'verb = "DROP"\n'))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", unshadowed)

    def test_type_conversions_and_quoted_update_aliases(self) -> None:
        """#2361 review: alter_column(type_=…, postgresql_using="0"); UPDATE readings AS "r" SET …."""
        for call in ('op.alter_column("readings", "value", type_=sa.Integer(), postgresql_using="0")',
                     'op.alter_column("readings", "value", type_=sa.String(10))', 'op.alter_column("t", "c", **kw)'):
            with self.subTest(call=call):
                found = crg.revision_findings(revision(f"    {call}", '    op.alter_column("readings", "value", type_=sa.Float())'))
                self.assertIn("upgrade() changes a column type (values may be rewritten)", found)
        nullable = crg.revision_findings(revision('    op.alter_column("t", "c", nullable=True)',
                                                  '    op.alter_column("t", "c", nullable=False)'))
        self.assertEqual(nullable, [])
        for statement in ('UPDATE readings AS \\"r\\" SET value = 0', 'UPDATE \\"Readings\\" SET value = 0',
                          "UPDATE вимірювання SET value = 0", "UPDATE схема.вимірювання AS в SET value = 0",
                          "ALTER TABLE т ALTER значення TYPE integer USING 0",
                          "ALTER TABLE t ALTER COLUMN c TYPE integer USING 0",
                          "ALTER TABLE readings ALTER value TYPE integer USING 0",
                          "ALTER TABLE t ALTER c SET DATA TYPE bigint"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
                self.assertIn("destructive SQL outside downgrade(): UPDATE/MERGE overwrites stored values", found)
        for statement in ("ALTER TABLE readings ALTER type TYPE integer USING 0",
                          "ALTER TABLE readings ALTER COLUMN type SET DATA TYPE integer"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
                self.assertIn("destructive SQL outside downgrade(): UPDATE/MERGE overwrites stored values", found)
        for statement in ("CALL purge_readings()", "call maintenance.purge(1); SELECT 1", "SELECT 1; CALL p()",
                          "CREATE PROCEDURE x() LANGUAGE sql AS $p$ CALL y() $p$"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
                self.assertIn("destructive SQL outside downgrade(): CALL of a stored procedure", found)
        for harmless in ("ALTER TABLE t ADD COLUMN type text", "ALTER TYPE mood ADD VALUE 'calm'",
                         "ALTER TABLE t ALTER COLUMN c SET DEFAULT 0"):
            with self.subTest(harmless=harmless):
                self.assertEqual(crg.revision_findings(revision(f'    op.execute("{harmless}")',
                                                                '    op.execute("SELECT 1")')), [])
        fk = crg.revision_findings(revision(
            '    op.execute("ALTER TABLE t ADD CONSTRAINT fk FOREIGN KEY (a) REFERENCES p(id) ON UPDATE SET NULL")',
            '    op.execute("ALTER TABLE t DROP CONSTRAINT fk")'))
        self.assertEqual(fk, [])

    def test_orm_session_writes_are_uninspectable(self) -> None:
        """#2361 review: session.query(readings).update({...}) overwrites values without SQL text."""
        for body in ('    session = Session(bind=op.get_bind())\n    session.query(readings).update({"value": 0})',
                     "    orm.Session(op.get_bind()).merge(obj)", "    s = sessionmaker()()\n    s.flush()",
                     "    session.bulk_update_mappings(Reading, rows)"):
            with self.subTest(body=body):
                found = crg.revision_findings(revision(body, '    op.execute("SELECT 1")'))
                self.assertIn("upgrade() writes through an ORM session that cannot be inspected", found)
        alembic_insert = crg.revision_findings(revision('    op.bulk_insert(table, [{"id": 1}])',
                                                        '    op.execute("DELETE FROM t WHERE id = 1")'))
        self.assertEqual(alembic_insert, [])

    def test_destructive_verbs_in_any_api_are_found(self) -> None:
        """#2361 review: SQLAlchemy Table.drop() and friends lose rows whatever API they come from."""
        for call in ('sa.Table("old_data", sa.MetaData(), autoload_with=op.get_bind()).drop(op.get_bind())',
                     "metadata.drop_all(op.get_bind())", "session.query(Old).delete()",
                     'batch_op.drop_column("c")', "store.truncate_all()", "cache.purge()"):
            with self.subTest(call=call):
                found = crg.revision_findings(revision(f"    {call}", '    op.create_table("old_data")'))
                self.assertTrue(any(f.startswith("upgrade() calls ") for f in found), found)
        for call in ('op.drop_index("ix")', 'op.drop_constraint("fk", "t")'):
            with self.subTest(call=call):
                self.assertEqual(crg.revision_findings(revision(f"    {call}", '    op.create_index("ix", "t", ["c"])')),
                                 [])

    def test_overwriting_stored_values_is_irreversible(self) -> None:
        """#2361 review: UPDATE … SET, an upsert or MERGE overwrite values a downgrade cannot restore."""
        for statement in ("UPDATE readings SET value = 0", "update only public.readings r set value = 0",
                          "INSERT INTO t VALUES (1) ON CONFLICT (id) DO UPDATE SET v = 1",
                          "MERGE INTO t USING s ON t.id = s.id WHEN MATCHED THEN UPDATE SET v = s.v"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")',
                                                       '    op.execute("UPDATE readings SET value = NULL")'))
                self.assertIn("destructive SQL outside downgrade(): UPDATE/MERGE overwrites stored values", found)
        for statement in ("CREATE TRIGGER t BEFORE UPDATE OR DELETE ON x FOR EACH ROW EXECUTE FUNCTION f()",
                          "SELECT * FROM t FOR UPDATE", "INSERT INTO t VALUES (1) ON CONFLICT DO NOTHING"):
            with self.subTest(statement=statement):
                self.assertEqual(crg.revision_findings(revision(f'    op.execute("{statement}")',
                                                                '    op.execute("SELECT 1")')), [])
        expression = crg.revision_findings(revision("    op.execute(t.update().values(v=0))", "    pass"))
        self.assertIn("upgrade() executes an expression that cannot be inspected", expression)

    def test_module_rebinding_applies_in_execution_order(self) -> None:
        """#2361 review: a module loop rebinds `verb` before a later f-string uses it."""
        prelude = 'verb = "SELECT"\nfor verb in ("DROP",):\n    pass\nSQL = f"{verb} TABLE old_data"\n'
        found = crg.revision_findings(revision("    op.execute(SQL)", '    op.create_table("old_data")', prelude))
        self.assertIn("upgrade() executes an expression that cannot be inspected", found)
        before = 'verb = "DROP"\nSQL = f"{verb} TABLE old_data"\nverb = "SELECT"\n'
        rendered = crg.revision_findings(revision("    op.execute(SQL)", '    op.create_table("old_data")', before))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", rendered)

    def test_module_walrus_rebinds_names(self) -> None:
        """#2361 review: `(SQL := "DROP" + ...)` at module level, alone or inside another assignment."""
        for statement in ('(SQL := "DROP" + " TABLE old_data")\n', 'OTHER = (SQL := "DROP" + " TABLE old_data")\n',
                          'if (SQL := "DROP" + " TABLE old_data"):\n    pass\n'):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision("    op.execute(SQL)", '    op.create_table("old_data")',
                                                       'SQL = "SELECT 1"\n' + statement))
                self.assertIn("upgrade() executes an expression that cannot be inspected", found)

    def test_string_slices_are_not_inspectable(self) -> None:
        """#2361 review: `SQL[2:]` of "__DROP TABLE old_data" executes DROP TABLE."""
        for expression in ("SQL[2:]", "SQL[::-1]", "SQL[2:][0:]"):
            with self.subTest(expression=expression):
                found = crg.revision_findings(revision(f"    op.execute({expression})", '    op.create_table("old_data")',
                                                       'SQL = "__DROP TABLE old_data"\n'))
                self.assertIn("upgrade() executes an expression that cannot be inspected", found)
        element = crg.revision_findings(revision("    op.execute(SQLS[1])", '    op.execute("SELECT 2")',
                                                 'SQLS = ("SELECT 1", "SELECT 2")\n'))
        self.assertEqual(element, [])

    def test_formatted_interpolations_are_not_rendered(self) -> None:
        """#2361 review: `{verb:.4}` executes DROP from "DROP_OLD"; conversions change the text too."""
        for expression in ("{verb:.4}", "{verb!r}", "{verb:>8}"):
            with self.subTest(expression=expression):
                found = crg.revision_findings(revision(f'    op.execute(f"{expression} TABLE old_data")',
                                                       '    op.create_table("old_data")', 'verb = "DROP_OLD"\n'))
                self.assertIn("upgrade() executes an expression that cannot be inspected", found)

    def test_text_keyword_and_module_loops(self) -> None:
        """#2361 review: text(text=SQL) is inspected; a module-level `for SQL in ...` rebinds SQL."""
        keyword = crg.revision_findings(revision(
            '    SQL = "DROP" + " TABLE old_data"\n    op.execute(text(text=SQL))', '    op.create_table("old_data")'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", keyword)
        literal = crg.revision_findings(revision('    op.execute(text(text="DROP TABLE old_data"))', "    pass"))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", literal)
        for call in ("text()", "text(**options)", 'text("SELECT 1", bind=x)'):
            with self.subTest(call=call):
                self.assertIn("upgrade() executes an expression that cannot be inspected",
                              crg.revision_findings(revision(f"    op.execute({call})", "    pass")))
        looped = crg.revision_findings(revision("    op.execute(SQL)", '    op.create_table("old_data")',
                                                'SQL = "SELECT 1"\nfor SQL in ("DROP" + " TABLE old_data",):\n    pass\n'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", looped)

    def test_every_execution_method_is_inspected(self) -> None:
        """#2361 review: cursor().executemany("UPDATE readings " + "SET value = ?", rows) bypassed the check."""
        for call in ('op.get_bind().connection.cursor().executemany("UPDATE readings " + "SET value = ?", [(0,)])',
                     'cursor.execute_batch(build())', 'cursor.executemany("UPDATE readings SET value = ?", rows)'):
            with self.subTest(call=call):
                found = crg.revision_findings(revision(f"    {call}", '    op.execute("UPDATE readings SET value = NULL")'))
                self.assertTrue(any("cannot be inspected" in f or "overwrites stored values" in f for f in found), found)
        procedure = crg.revision_findings(revision('    cursor.callproc("reset_readings")', "    pass"))
        self.assertIn("upgrade() calls a stored procedure that cannot be inspected", procedure)

    def test_comment_removal_is_quote_aware(self) -> None:
        """#2361 review: a quoted -- and an inter-keyword comment in one statement."""
        for statement, label in (
                ("INSERT INTO audit_log(message) VALUES ('-- cleanup'); DROP /* obsolete data */ TABLE old_data",
                 "DROP TABLE"),
                ("INSERT INTO t VALUES ('/* x'); DROP /* y */ TABLE old_data", "DROP TABLE"),
                ("INSERT INTO t VALUES (E'it\\\\'s -- x'); DROP /**/ TABLE old_data", "DROP TABLE"),
                ("CREATE FUNCTION f() RETURNS void AS $body$ BEGIN DELETE /* rows */ FROM t; END $body$ LANGUAGE plpgsql",
                 "DELETE FROM"),
                ("SELECT 'unterminated", "SQL that cannot be lexed"),
                ("SELECT 1 /* open", "SQL that cannot be lexed")):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', "    pass"))
                self.assertIn(f"destructive SQL outside downgrade(): {label}", found)
        self.assertEqual(crg._without_comments("SELECT '--x' -- note\nFROM t /* a /* b */ c */"),
                         "SELECT '--x'  \nFROM t  ")

    def test_quoted_comment_markers_and_mutable_collections(self) -> None:
        """#2361 review: a quoted `--` before DROP TABLE; a module list changed through a subscript."""
        quoted = crg.revision_findings(revision(
            '    op.execute("INSERT INTO audit_log(message) VALUES (\'-- cleanup\'); DROP TABLE old_data")',
            '    op.create_table("old_data")'))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", quoted)
        mutated = crg.revision_findings(revision(
            '    SQLS[0] = "DROP" + " TABLE old_data"\n    op.execute(SQLS[0])', '    op.create_table("old_data")',
            'SQLS = ["SELECT 1"]\n'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", mutated)
        frozen = crg.revision_findings(revision("    op.execute(SQLS[0])", '    op.execute("SELECT 2")',
                                                'SQLS = ("SELECT 1",)\n'))
        self.assertEqual(frozen, [])

    def test_unpacking_globals_and_sql_comments(self) -> None:
        """#2361 review: `SQL, = (...)` shadows; a helper's `global SQL`; comments between keywords; dynamic SQL."""
        prelude = 'SQL = "SELECT 1"\n'
        unpacked = crg.revision_findings(revision('    SQL, = ("DROP" + " TABLE old_data",)\n    op.execute(SQL)',
                                                  '    op.create_table("old_data")', prelude))
        self.assertIn("upgrade() executes an expression that cannot be inspected", unpacked)
        looped = crg.revision_findings(revision(
            '    for (SQL, n) in build():\n        op.execute(SQL)', "    pass", prelude))
        self.assertIn("upgrade() executes an expression that cannot be inspected", looped)
        global_helper = ('def _prepare() -> None:\n    global SQL\n    SQL = "DROP" + " TABLE old_data"\n\n\n' + prelude)
        rebound = crg.revision_findings(revision("    _prepare()\n    op.execute(SQL)", "    pass", global_helper))
        self.assertIn("upgrade() executes an expression that cannot be inspected", rebound)
        module_unpack = crg.revision_findings(revision("    op.execute(SQL)", "    pass",
                                                       prelude + 'SQL, other = build()\n'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", module_unpack)
        for statement, label in (("DROP /* obsolete data */ TABLE old_data", "DROP TABLE"),
                                 ("DROP -- old\\n TABLE old_data", "DROP TABLE"),
                                 ("DROP /* a /* nested */ comment */ TABLE t", "DROP TABLE"),
                                 ("DO $$ BEGIN EXECUTE 'DR' || 'OP TABLE t'; END $$", "dynamic EXECUTE")):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', "    pass"))
                self.assertIn(f"destructive SQL outside downgrade(): {label}", found)
        trigger = crg.revision_findings(revision(
            '    op.execute("CREATE TRIGGER t BEFORE UPDATE ON x FOR EACH ROW EXECUTE FUNCTION f()")',
            '    op.execute("DROP TRIGGER t ON x")'))
        self.assertEqual(trigger, [])

    def test_reassigned_loop_variables_and_the_image_inventory(self) -> None:
        """#2361 review: a loop variable reassigned in the body; the inventory feeds the agent image too."""
        reassigned = crg.revision_findings(revision(
            '    for SQL in ("SELECT 1",):\n        SQL = "DROP" + " TABLE old_data"\n        op.execute(SQL)',
            '    op.create_table("old_data")'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", reassigned)
        two_loops = crg.revision_findings(revision(
            '    for SQL in ("SELECT 1",):\n        pass\n    for SQL in build():\n        op.execute(SQL)', "    pass"))
        self.assertIn("upgrade() executes an expression that cannot be inspected", two_loops)
        for component in ("backend", "agent"):
            with self.subTest(component=component):
                report = crg.classify([("M", "security/container-images.json")], lambda _path: None, component)
                self.assertEqual(report["category"], "backend-compatible")

    def test_module_reassignment_and_keyword_sql_are_inspected(self) -> None:
        """#2361 review: a later module `SQL = "DROP" + ...` removes trust; `op.execute(sqltext=...)` is checked."""
        reassigned = crg.revision_findings(revision("    op.execute(SQL)", '    op.create_table("old_data")',
                                                    'SQL = "SELECT 1"\nSQL = "DROP" + " TABLE old_data"\n'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", reassigned)
        augmented = crg.revision_findings(revision("    op.execute(SQL)", "    pass", 'SQL = "SELECT 1"\nSQL += x\n'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", augmented)
        keyword = crg.revision_findings(revision('    SQL = "DROP" + " TABLE old_data"\n    op.execute(sqltext=SQL)',
                                                 '    op.create_table("old_data")'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", keyword)
        literal_keyword = crg.revision_findings(revision('    op.execute(sqltext="DROP TABLE old_data")', "    pass"))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", literal_keyword)
        for call in ("op.execute(**options)", "op.get_bind().exec_driver_sql(build())", "op.execute()"):
            with self.subTest(call=call):
                self.assertIn("upgrade() executes an expression that cannot be inspected",
                              crg.revision_findings(revision(f"    {call}", "    pass")))

    def test_loop_variables_shadow_module_values(self) -> None:
        """#2361 review: `for verb in ("DROP",)` shadows module `verb = "SELECT"`."""
        looped = crg.revision_findings(revision('    for verb in ("DROP",):\n        op.execute(f"{verb} TABLE old_data")',
                                                '    op.create_table("old_data")', 'verb = "SELECT"\n'))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", looped)
        computed = crg.revision_findings(revision('    for SQL in build():\n        op.execute(SQL)', "    pass",
                                                  'SQL = "SELECT 1"\n'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", computed)

    def test_unknown_functions_in_select_are_opaque(self) -> None:
        """#2361 review: SELECT reset_readings() runs a stored function whose effects cannot be read."""
        for statement in ("SELECT reset_readings()", "SELECT maintenance.purge(1)", "select 1 where purge() > 0",
                          'SELECT \\"Reset\\"()'):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
                self.assertTrue(any("SELECT calls a function that cannot be inspected" in f for f in found), found)
        for statement in ("INSERT INTO audit (affected) VALUES (reset_readings())",
                          "UPDATE t SET v = recompute(v)", "DELETE FROM t WHERE purge_id(id) > 0"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
                self.assertTrue(any("cannot be inspected: " in f for f in found), found)
        for statement in ("INSERT INTO t (a, b) VALUES (1, now())",
                          "CREATE TRIGGER x BEFORE UPDATE OR DELETE ON t FOR EACH ROW EXECUTE FUNCTION guard_t()",
                          "SELECT count(*) FROM t", "SELECT coalesce(max(id), 0) FROM t",
                          "SELECT pg_advisory_xact_lock(42)", "SELECT 'reset_readings()' AS note",
                          "CREATE TABLE t (id integer PRIMARY KEY)"):
            with self.subTest(statement=statement):
                self.assertEqual(crg.revision_findings(revision(f'    op.execute("{statement}")',
                                                                '    op.execute("SELECT 1")')), [])

    def test_ddl_expressions_and_qualified_functions(self) -> None:
        """#2361 review: DEFAULT reset_readings() runs for existing rows; maintenance.lower() is not pg lower()."""
        for statement in ("ALTER TABLE readings ADD COLUMN touched integer DEFAULT reset_readings()",
                          "ALTER TABLE t ADD CONSTRAINT c CHECK (audit(v) > 0)",
                          "ALTER TABLE t ADD COLUMN g integer GENERATED ALWAYS AS (stamp(v)) STORED",
                          "SELECT maintenance.lower(1)"):
            with self.subTest(statement=statement):
                found = crg.revision_findings(revision(f'    op.execute("{statement}")', '    op.execute("SELECT 1")'))
                self.assertTrue(any("cannot be inspected: " in f for f in found), found)
        for call in ('op.add_column("r", sa.Column("t", sa.Integer(), server_default=sa.text("reset_readings()")))',
                     'op.create_check_constraint("c", "t", "audit(v) > 0")',
                     'op.add_column("r", sa.Column("g", sa.Integer(), sa.Computed("stamp(v)")))'):
            with self.subTest(call=call):
                found = crg.revision_findings(revision(f"    {call}", '    op.drop_column("r", "t")'))
                self.assertTrue(any("evaluates a function that cannot be inspected" in f for f in found), found)
        named = crg.revision_findings(revision(
            '    op.create_table("audit", sa.Column("t", sa.Integer(), server_default=DEFAULT))\n'
            '    op.execute("INSERT INTO audit DEFAULT VALUES")', '    op.drop_table("audit")',
            'DEFAULT = sa.text("reset_readings()")\n'))
        self.assertIn("upgrade() passes a database expression that cannot be inspected", named)
        nested = crg.revision_findings(revision(
            '    op.create_table("audit", sa.Column("t", sa.Integer(), '
            'server_default=sa.func.coalesce(sa.literal_column("reset_readings()"), 0)))', '    op.drop_table("audit")'))
        self.assertTrue(any("cannot be inspected" in f for f in nested), nested)
        aliased = crg.revision_findings(revision(
            '    op.create_table("audit", sa.Column("v", sa.Integer()), CC("reset_readings() = 1"))',
            '    op.drop_table("audit")', "from sqlalchemy import CheckConstraint as CC\n"))
        self.assertIn("upgrade() evaluates a function that cannot be inspected: reset_readings", aliased)
        unpacked = crg.revision_findings(revision(
            '    op.create_table("audit", sa.Column("v", sa.Integer(), **{"server_default": sa.text("reset_readings()")}))',
            '    op.drop_table("audit")'))
        self.assertIn("upgrade() evaluates a function that cannot be inspected: reset_readings", unpacked)
        opaque = crg.revision_findings(revision('    op.create_table("audit", sa.Column("v", sa.Integer(), **options))',
                                                '    op.drop_table("audit")'))
        self.assertIn("upgrade() passes a database expression that cannot be inspected", opaque)
        quoted = crg.revision_findings(revision("    op.execute('SELECT \"maintenance\".\"lower\"(1)')",
                                                '    op.execute("SELECT 1")'))
        self.assertTrue(any("cannot be inspected" in f for f in quoted), quoted)
        upper = crg.revision_findings(revision("    op.execute('SELECT \"LOWER\"(1)')", '    op.execute("SELECT 1")'))
        self.assertTrue(any("cannot be inspected" in f for f in upper), upper)
        folded = crg.revision_findings(revision("    op.execute('SELECT LOWER(1), \"lower\"(2), PG_CATALOG.Lower(3)')",
                                                '    op.execute("SELECT 1")'))
        self.assertEqual(folded, [])
        catalog = crg.revision_findings(revision("    op.execute('SELECT \"pg_catalog\".\"lower\"(1)')",
                                                 '    op.execute("SELECT 1")'))
        self.assertEqual(catalog, [])
        for call in ('op.create_table("audit", sa.Column("v", sa.Integer(), sa.DefaultClause(sa.text("reset_readings()"))))',
                     'op.create_table("audit", sa.Column("v", sa.Integer(), sa.DefaultClause(arg=sa.text("reset_readings()"))))',
                     'audit = op.create_table("audit", sa.Column("v", sa.Integer(), default=sa.func.reset_readings()))\n'
                     '    op.bulk_insert(audit, [{}])',
                     'op.create_table("audit", sa.Column("v", sa.Integer(), onupdate=sa.text("reset_readings()")))',
                     'op.create_table("audit", sa.Column("v", sa.Integer(), sa.ColumnDefault(sa.func.reset_readings())))',
                     "op.create_exclude_constraint('ex', 'readings', ('value', '='), where=sa.text('reset_readings(value)'))",
                     "op.create_table('audit', sa.Column('v', sa.Integer()), "
                     "ExcludeConstraint(('v', '='), **{'where': sa.text('reset_readings(v)')}))",
                     "op.create_table('audit', sa.Column('v', sa.Integer()), "
                     "sa.UniqueConstraint('v', postgresql_where=sa.func.reset_readings()))",
                     'op.create_table("audit", sa.Column("v", sa.Integer()), sa.CheckConstraint(sqltext="audit(v) > 0"))',
                     'op.create_table("audit", sa.Column("v", sa.Integer(), sa.DefaultClause(**{"arg": sa.text("reset_readings()")})))',
                     'op.create_table("audit", sa.Column("v", sa.Integer()), sa.CheckConstraint(**{"sqltext": "audit(v) > 0"}))',
                     'op.create_index("ix", "readings", [sa.text("reset_readings()")])',
                     'sa.Index("ix", sa.text("stamp(v)"))',
                     'op.create_index(index_name="ix", table_name="audit", columns=[sa.text("reset_readings(v)")])',
                     'op.create_index(**{"index_name": "ix", "table_name": "audit", "columns": [sa.text("reset_readings(v)")]})'):
            with self.subTest(call=call):
                found = crg.revision_findings(revision(f"    {call}", '    op.drop_table("audit")'))
                self.assertTrue(any("cannot be inspected" in f for f in found), found)
        plain_index = crg.revision_findings(revision('    op.create_index("ix", "t", ["a", "b"])\n'
                                                     '    op.create_index(index_name="ix3", table_name="t", columns=["a"], '
                                                     'unique=True, postgresql_include=["b"])\n'
                                                     '    op.create_index("ix2", "t", [sa.text("lower(name)")])',
                                                     '    op.drop_index("ix")'))
        self.assertEqual(plain_index, [])
        literal_default = crg.revision_findings(revision(
            '    op.add_column("r", sa.Column("t", sa.Integer(), default=0, onupdate=sa.func.now()))',
            '    op.drop_column("r", "t")'))
        self.assertEqual(literal_default, [])
        raw = crg.revision_findings(revision(
            '    op.add_column("r", sa.Column("t", sa.Integer(), server_default=sa.literal_column("now()")))',
            '    op.drop_column("r", "t")'))
        self.assertEqual(raw, [])
        rendered = crg.revision_findings(revision(
            '    op.add_column("r", sa.Column("t", sa.Integer(), server_default=CAPACITY))', '    op.drop_column("r", "t")',
            'CAPACITY = "48"\n'))
        self.assertEqual(rendered, [])
        clean = crg.revision_findings(revision(
            '    op.add_column("r", sa.Column("t", sa.DateTime(), server_default=sa.text("now()")))\n'
            '    op.execute("CREATE INDEX ix ON t USING btree (lower(name)) WHERE deleted_at IS NULL")\n'
            '    op.execute("SELECT pg_catalog.lower(1)")', '    op.drop_column("r", "t")'))
        self.assertEqual(clean, [])

    def test_byte_string_sql_is_scanned(self) -> None:
        """#2361 review: cursor().execute(b"DROP TABLE old_data") is SQL too."""
        found = crg.revision_findings(revision(
            '    op.get_bind().connection.cursor().execute(b"DROP TABLE old_data")', '    op.create_table("old_data")'))
        self.assertIn("destructive SQL outside downgrade(): DROP TABLE", found)
        module = crg.revision_findings(revision("    op.execute(SQL)", '    op.create_table("old_data")',
                                                'SQL = b"DELETE FROM readings"\n'))
        self.assertIn("destructive SQL outside downgrade(): DELETE FROM", module)
        number = crg.revision_findings(revision("    op.execute(42)", '    op.execute("SELECT 1")'))
        self.assertIn("upgrade() executes an expression that cannot be inspected", number)

    def test_aliases_and_return_wrapped_helpers_are_followed(self) -> None:
        """#2361 review: `statement = SQL` after shadowing; `return _unsupported()` in downgrade()."""
        prelude = 'SQL = "SELECT 1"\n'
        aliased = crg.revision_findings(revision(
            '    SQL = "DROP" + " TABLE old_data"\n    statement = SQL\n    op.execute(statement)',
            '    op.create_table("old_data")', prelude))
        self.assertIn("upgrade() executes an expression that cannot be inspected", aliased)
        plain_alias = crg.revision_findings(revision("    statement = SQL\n    op.execute(statement)", "    pass", prelude))
        self.assertIn("upgrade() executes an expression that cannot be inspected", plain_alias)
        raising = 'def _unsupported() -> None:\n    raise NotImplementedError("one way")\n'
        wrapped = crg.revision_findings(revision('    op.create_table("t")', "    return _unsupported()", raising))
        self.assertIn("downgrade() raises", wrapped)
        empty = 'def _nothing() -> None:\n    return None\n'
        self.assertIn("downgrade() does nothing",
                      crg.revision_findings(revision('    op.create_table("t")', "    return _nothing()", empty)))

    def test_destructive_sql_inside_downgrade_only_is_reversible(self) -> None:
        text = revision('    op.execute("INSERT INTO t VALUES (1)")', '    op.execute("DELETE FROM t WHERE id = 1")')
        self.assertEqual(crg.revision_findings(text), [])

    def test_an_unparseable_revision_is_irreversible(self) -> None:
        self.assertTrue(crg.revision_findings("def upgrade(:\n")[0].startswith("not parseable"))

    def test_the_repository_history_has_only_the_known_flagged_revisions(self) -> None:
        """New destructive revisions must be seen; 0026 prunes rows, 0037 corrects rows, 0024 runs dynamic SQL."""
        versions = ROOT / "services" / "telemetry-service" / "migrations" / "versions"
        flagged = sorted(path.name for path in versions.glob("2*.py") if crg.revision_findings(path.read_text()))
        # 0024 builds its INSERT text with a join, which the scan cannot read: flagged conservatively.
        # 0008, 0009, 0021 and 0023 overwrite stored values (backfills, a normalisation, an upsert); 0018 runs an
        # anonymous DO block.
        self.assertEqual(flagged, ["20260725_0008_add_security_rbac_audit.py",
                                   "20260726_0009_scope_test_sessions_to_organizations.py",
                                   "20260729_0018_backfill_refrigeration_equipment_from_layouts.py",
                                   "20260731_0021_normalize_refrigeration_sensor_capacity.py",
                                   "20260807_0023_add_telemetry_latest_projection.py",
                                   "20260807_0024_add_local_membership_permissions.py",
                                   "20260820_0026_add_equipment_discovery_inbox.py",
                                   "20260908_0037_correct_kk2_panel_catalog.py"])


class ClassifyTests(unittest.TestCase):
    def read(self, texts: dict[str, str]):
        return lambda path: texts.get(path)

    def test_a_frontend_release_needs_no_backup_gate(self) -> None:
        report = crg.classify([("M", "src/app/page.tsx"), ("M", "docs/x.md")], self.read({}))
        self.assertEqual(report["category"], "frontend")
        self.assertEqual(report["categories"], ["no-runtime", "frontend"])
        self.assertFalse(any("backup" in gate for gate in gates(report)))
        self.assertTrue(any(gate.startswith("verified artifact") for gate in gates(report)))
        self.assertTrue(any(gate.startswith("rollback") for gate in gates(report)))

    def test_a_backend_release_needs_a_verified_backup_and_rollback(self) -> None:
        report = crg.classify([("M", "services/telemetry-service/app/main.py")], self.read({}))
        self.assertEqual(report["category"], "backend-compatible")
        self.assertTrue(any(gate.startswith("verified backup") for gate in gates(report)))
        self.assertTrue(any("edge.db" in gate for gate in gates(report)))
        self.assertFalse(any(gate.startswith("migration rehearsal") for gate in gates(report)))

    def test_a_reversible_migration_needs_a_rehearsal(self) -> None:
        report = crg.classify([("A", REVISION)], self.read({REVISION: REVERSIBLE}))
        self.assertEqual(report["category"], "postgres-migration")
        self.assertTrue(any(gate.startswith("migration rehearsal") for gate in gates(report)))
        self.assertEqual(report["revisions"][0]["reversible"], True)

    def test_an_irreversible_or_removed_revision_needs_a_separate_approval(self) -> None:
        one_way = revision('    op.drop_table("old")', '    raise RuntimeError("one way")')
        for change, texts in ((("A", REVISION), {REVISION: one_way}), (("D", REVISION), {}),
                              (("M", REVISION), {})):
            with self.subTest(change=change):
                report = crg.classify([change], self.read(texts))
                self.assertEqual(report["category"], "irreversible-data")
                self.assertTrue(any(gate.startswith("separate owner approval") for gate in gates(report)))
                self.assertTrue(any(gate.startswith("migration rehearsal") for gate in gates(report)))
                self.assertFalse(report["revisions"][0]["reversible"])

    def test_host_infrastructure_needs_the_full_recovery_plan(self) -> None:
        report = crg.classify([("M", "infrastructure/systemd/nexolab-dr-backup.timer")], self.read({}))
        self.assertEqual(report["category"], "critical-infra")
        self.assertTrue(any(gate.startswith("full recovery plan") for gate in gates(report)))
        self.assertTrue(any(gate.startswith("controlled acceptance") for gate in gates(report)))

    def test_an_unknown_path_fails_closed_in_every_component(self) -> None:
        for component in crg.COMPONENTS:
            with self.subTest(component=component):
                report = crg.classify([("A", "middleware.ts"), ("M", "src/a.ts")], self.read({}), component)
                self.assertEqual(report["category"], "critical-infra")
                self.assertEqual(report["unclassified"], ["middleware.ts"])

    def test_a_component_release_counts_only_what_ships_in_it(self) -> None:
        changes = [("M", "src/a.ts"), ("M", "services/telemetry-service/app/main.py"), ("A", REVISION),
                   ("M", "infrastructure/systemd/x.service"), ("M", "docs/operations/ai-runtime/tool.py"),
                   ("M", "services/device-agent/main.py")]
        texts = {REVISION: REVERSIBLE}
        frontend = crg.classify(changes, self.read(texts), "frontend")
        self.assertEqual((frontend["category"], frontend["not_shipped_in_component"]), ("frontend", 5))
        backend = crg.classify(changes, self.read(texts), "backend")
        self.assertEqual((backend["category"], backend["not_shipped_in_component"]), ("postgres-migration", 4))
        agent = crg.classify(changes, self.read(texts), "agent")
        self.assertEqual((agent["category"], agent["not_shipped_in_component"]), ("backend-compatible", 5))
        everything = crg.classify(changes, self.read(texts), "all")
        self.assertEqual((everything["category"], everything["not_shipped_in_component"]), ("critical-infra", 0))
        with self.assertRaises(ValueError):
            crg.classify(changes, self.read(texts), "dashboard")

    def test_build_recipes_ship_in_the_artifact_they_build(self) -> None:
        """#2361 review: the dashboard Dockerfile builds the released frontend artifact."""
        for path in ("infrastructure/offline/Dockerfile.dashboard", "scripts/build-frontend-release-artifact.sh",
                     ".github/workflows/frontend-release-artifact.yml"):
            with self.subTest(path=path):
                report = crg.classify([("M", path)], self.read({}), "frontend")
                self.assertEqual(report["category"], "frontend")
                self.assertTrue(any(gate.startswith("verified artifact") for gate in gates(report)))
                self.assertEqual(crg.classify([("M", path)], self.read({}), "backend")["not_shipped_in_component"], 1)
        bundle = crg.classify([("M", "scripts/build-offline-bundle.sh")], self.read({}), "agent")
        self.assertEqual(bundle["category"], "backend-compatible")
        for component in ("frontend", "backend", "agent", "all"):
            with self.subTest(component=component):
                compose = crg.classify([("M", "infrastructure/compose/compose.central.yaml")], self.read({}),
                                       component)
                self.assertEqual(compose["category"], "critical-infra")

    def test_image_publishing_workflows_ship_in_the_images(self) -> None:
        """#2361 review: these workflows build and publish runtime images."""
        edge = crg.classify([("M", ".github/workflows/edge-image.yml")], self.read({}), "agent")
        self.assertEqual(edge["category"], "backend-compatible")
        chain = crg.classify([("M", ".github/workflows/container-supply-chain.yml")], self.read({}), "backend")
        self.assertEqual(chain["category"], "backend-compatible")
        self.assertEqual(crg.path_category(".github/workflows/ci.yml"), "no-runtime")

    def test_a_frontend_release_follows_the_backend(self) -> None:
        report = crg.classify([("M", "src/a.ts")], self.read({}), "frontend", backend_changed=True)
        self.assertIn(crg.FRONTEND_FOLLOWS_BACKEND, gates(report))
        quiet = crg.classify([("M", "src/a.ts")], self.read({}), "frontend", backend_changed=False)
        self.assertNotIn(crg.FRONTEND_FOLLOWS_BACKEND, gates(quiet))

    def test_gates_are_listed_once_from_the_least_strict(self) -> None:
        report = crg.classify([("M", "src/a.ts"), ("M", "services/device-agent/main.py")], self.read({}))
        listed = gates(report)
        self.assertEqual(len(listed), len(set(listed)))
        self.assertEqual(report["gates"][0]["category"], "no-runtime")

    def test_no_change_is_no_runtime(self) -> None:
        report = crg.classify([], self.read({}))
        self.assertEqual((report["category"], report["categories"]), ("no-runtime", []))


class CommandLineTests(unittest.TestCase):
    def run_main(self, argv: list[str]) -> dict:
        buffer = io.StringIO()
        with redirect_stdout(buffer):
            self.assertEqual(crg.main(argv), 0)
        return json.loads(buffer.getvalue())

    def test_paths_mode_reads_revisions_from_the_repository(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / REVISION
            target.parent.mkdir(parents=True)
            target.write_text(revision('    op.drop_table("old")', "    pass"), encoding="utf-8")
            report = self.run_main(["--repo", directory, "--paths", REVISION])
        self.assertEqual(report["category"], "irreversible-data")
        # ADR 0014 transition recorded on 2026-12-13: Backup Lite is the default backup gate
        self.assertEqual(report["backup_gate"]["source"], "backup-lite")

    def test_the_backup_gate_names_its_source(self) -> None:
        report = self.run_main(["--paths", "services/telemetry-service/app/main.py", "--backup-gate", "backup-lite"])
        self.assertIn("LOCAL_RESTORE_VERIFIED", report["backup_gate"]["meaning"])
        # a same-host restore is never presented as independent recovery
        self.assertIn("not independent recovery", report["backup_gate"]["meaning"])
        previous = self.run_main(["--paths", "services/telemetry-service/app/main.py", "--backup-gate", "dr-1428"])
        self.assertEqual(previous["backup_gate"]["source"], "dr-1428")
        frontend = self.run_main(["--paths", "src/a.ts"])
        self.assertNotIn("backup_gate", frontend)

    def test_git_mode_classifies_a_commit_range(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            def git(*args: str) -> str:
                return subprocess.run(["git", "-C", directory, "-c", "user.name=t", "-c", "user.email=t@example.invalid",
                                       "-c", "commit.gpgsign=false", *args], capture_output=True, text=True,
                                      check=True, timeout=60).stdout.strip()
            git("init", "-q")
            (Path(directory) / "src").mkdir()
            (Path(directory) / "src" / "a.ts").write_text("1\n", encoding="utf-8")
            git("add", "-A")
            git("commit", "-q", "-m", "one")
            base = git("rev-parse", "HEAD")
            (Path(directory) / "src" / "a.ts").write_text("2\n", encoding="utf-8")
            (Path(directory) / "services" / "telemetry-service" / "app").mkdir(parents=True)
            (Path(directory) / "services" / "telemetry-service" / "app" / "m.py").write_text("x = 1\n", encoding="utf-8")
            git("add", "-A")
            git("commit", "-q", "-m", "two")
            head = git("rev-parse", "HEAD")
            report = self.run_main(["--repo", directory, "--from", base, "--to", head, "--component", "frontend",
                                    "--backend-deployed", base])
        self.assertEqual((report["category"], report["from"], report["to"]), ("frontend", base, head))
        self.assertIn(crg.FRONTEND_FOLLOWS_BACKEND, gates(report))

    def test_conflicting_arguments_are_refused(self) -> None:
        for argv in (["--paths", "a", "--from", "x", "--to", "y"], [], ["--paths", "src/a.ts", "--backend-deployed", "x"]):
            with self.subTest(argv=argv), self.assertRaises(SystemExit), redirect_stdout(io.StringIO()):
                import contextlib
                with contextlib.redirect_stderr(io.StringIO()):
                    crg.main(argv)


if __name__ == "__main__":
    unittest.main()
