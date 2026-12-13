#!/usr/bin/env python3
"""Classify a NEXOLAB release into the release-gate categories of ADR 0014 (#2359).

A release is the change between the source deployed on the Pi and the target source. Every changed path
falls into one category; the release takes the strictest one, and the gates it needs are the union of all
categories met. Unknown paths fail closed to ``critical-infra``.

Categories, from the least to the most strict:

* ``no-runtime``: documentation, tests, CI and project state only;
* ``frontend``: the Next.js application;
* ``backend-compatible``: services, contracts and configuration, without a schema change;
* ``postgres-migration``: an Alembic revision is added or changed;
* ``critical-infra``: host infrastructure, owner tools, operational scripts, or an unknown path;
* ``irreversible-data``: a revision without a working downgrade, one that destroys data on upgrade, or a
  revision removed from history.

A release usually deploys one component. With ``--component frontend`` (or ``backend``, ``agent``) only the paths
that ship in that component's artifact count; host tools and units under ``infrastructure/``, ``scripts/`` and
``docs/operations/`` ship through owner packages with their own approval and count only with ``--component all``
(the default). Unknown paths count in every mode. For a frontend release, ``--backend-deployed <sha>`` adds the
«frontend follows backend» compatibility gate when the backend changed after the deployed backend source.

The classifier only reads Git objects or files; it changes nothing.

    python3 scripts/classify-release-gate.py --from <deployed sha> --to <target sha> [--component frontend]
    python3 scripts/classify-release-gate.py --paths <path> ...   # files read from --repo
"""
from __future__ import annotations

import argparse
import ast
import copy
import fnmatch
import json
import re
import subprocess
import sys
from pathlib import Path, PurePosixPath

ORDER = ("no-runtime", "frontend", "backend-compatible", "postgres-migration", "critical-infra", "irreversible-data")

MIGRATIONS = "services/telemetry-service/migrations/"
REVISIONS = MIGRATIONS + "versions/"

NO_RUNTIME_PREFIXES = (".project/", "tests/", "e2e/", "evidence/", ".github/", "scripts/tests/")
NO_RUNTIME_FILES = {
    "AGENTS.md", "CLAUDE.md", "README.md", "CONTRIBUTING.md", "CODE_OF_CONDUCT.md", "SECURITY.md",
    "PROJECT_PROFILE.yaml", ".gitignore", ".gitattributes", ".prettierignore", "commitlint.config.mjs",
    "eslint.config.mjs", "vitest.config.ts", "security/vulnerability-exceptions.json",
    # development and CI validators only, named one by one (#2361 review): operational validators such as
    # validate-site-dr-inventory-v2.py are loaded by recovery tools on the host and stay critical-infra
    "scripts/classify-ci-impact.py", "scripts/classify-release-gate.py", "scripts/validate-project-state.py",
    "scripts/validate-adr-registry.py", "scripts/validate-container-supply-chain.py",
    "scripts/validate-dependency-policy.py", "scripts/validate-playwright-migration.py", "scripts/verify-project.ps1",
}
NO_RUNTIME_GLOBS = ("playwright*.config.ts", "services/*/tests/*", "services/*/tests/**", "services/*/README.md",
                    "services/*/requirements-dev.txt", "services/*/pytest.ini")
FRONTEND_PREFIXES = ("src/", "public/")
FRONTEND_FILES = {"next.config.ts", "package.json", "package-lock.json", "postcss.config.mjs", "tsconfig.json",
                  ".nvmrc"}
BACKEND_PREFIXES = ("services/telemetry-service/", "services/device-agent/", "services/telegram-gateway/",
                    "services/nexolab-mcp/", "contracts/", "schemas/", "config/")
BACKEND_FILES: set[str] = set()
CRITICAL_PREFIXES = ("infrastructure/", "scripts/", "security/", "tools/")

# SQL that loses rows or columns when a revision is applied
# #2361 review: schemas, databases and owned objects take their tables and rows with them
# #2361 review: any DROP … CASCADE takes dependent objects with it — DROP TYPE/DOMAIN/EXTENSION … CASCADE drops the
# columns of that type, DROP FUNCTION … CASCADE drops generated columns built on it; ALTER TYPE … DROP ATTRIBUTE
# loses the stored attribute values
DESTRUCTIVE_SQL = re.compile(
    r"\b(DELETE\s+FROM|TRUNCATE|DROP\s+TABLE|DROP\s+COLUMN|DROP\s+SCHEMA|DROP\s+DATABASE|DROP\s+OWNED"
    r"|ALTER\s+TYPE\b[^;]*?\bDROP\s+ATTRIBUTE)\b",
    re.IGNORECASE)
CASCADE_DROP = re.compile(r"\bDROP\b[^;]*?\bCASCADE\b", re.IGNORECASE)
# #2361 review: `ALTER TABLE t DROP c` drops a column without the optional COLUMN keyword, also as one of several
# comma-separated actions; DROP CONSTRAINT/DEFAULT/NOT NULL/EXPRESSION/IDENTITY lose no rows or values
ALTER_DROP = re.compile(
    r"\bALTER\s+TABLE\b[^;]*?(?:\s|,)DROP\s+(?!CONSTRAINT\b|DEFAULT\b|NOT\s+NULL\b|EXPRESSION\b|IDENTITY\b)",
    re.IGNORECASE)


BLOCK_COMMENT = re.compile(r"/\*(?:(?!/\*|\*/).)*\*/", re.DOTALL)
LINE_COMMENT = re.compile(r"--[^\n]*")
# #2361 review: dynamic SQL inside a DO block or function body (EXECUTE '…' || …) cannot be read statically;
# EXECUTE FUNCTION/PROCEDURE in CREATE TRIGGER is not dynamic SQL
# #2361 review: an UPDATE, an upsert or a MERGE overwrites stored values that a downgrade cannot bring back. A
# backfill of a new column is flagged too: statically it looks the same, and a reviewer confirms it with the owner.
# Any UPDATE … SET (quoted names and aliases included, #2361 review), a MERGE, and a column type change with or
# without USING; foreign-key actions (ON UPDATE SET NULL …) are removed before matching.
# PostgreSQL identifiers: quoted, or a Unicode letter or underscore followed by letters, digits, _ or $ (#2361 review)
_IDENT = r'(?:"(?:[^"]|"")+"|[^\W\d][\w$]*)'
_QUALIFIED = _IDENT + r"(?:\s*\.\s*" + _IDENT + r")*"
# #2361 review: CALL runs a stored procedure whose effects cannot be read from the migration
PROCEDURE_CALL = re.compile(r"\bCALL\s+" + _QUALIFIED + r"\s*\(", re.IGNORECASE)
# #2361 review: an anonymous DO block runs procedural code (CALL, PERFORM, dynamic SQL …) that cannot be inspected
ANONYMOUS_BLOCK = re.compile(r"\bDO\s+(?:LANGUAGE\s+\w+\s+)?(?:\$|')", re.IGNORECASE)
OVERWRITE_SQL = re.compile(
    # the target may be parenthesized after ONLY (`UPDATE ONLY (readings) SET`, PostgreSQL grammar, #2361 review)
    r"\bUPDATE\s+(?:ONLY\s*)?(?:\(\s*" + _QUALIFIED + r"\s*\)|" + _QUALIFIED + r")\s*\*?(?:\s+(?:AS\s+)?" + _IDENT
    + r")?\s+SET\b"
    r"|\bDO\s+UPDATE\s+SET\b|\bMERGE\s+INTO\b"
    # ALTER [COLUMN] c [SET DATA] TYPE … inside an ALTER TABLE statement, COLUMN optional and any column name,
    # `type` included (#2361 review); a standalone ALTER TYPE (enums) is not a column conversion
    r"|\bALTER\s+TABLE\b[^;]*?(?:\s|,)ALTER\s+(?:COLUMN\s+)?" + _IDENT + r"\s+(?:SET\s+DATA\s+)?TYPE\b",
    re.IGNORECASE | re.DOTALL)
FK_ACTION = re.compile(
    r"\bON\s+(?:UPDATE|DELETE)\s+(?:SET\s+NULL|SET\s+DEFAULT|CASCADE|RESTRICT|NO\s+ACTION)\b", re.IGNORECASE)
DYNAMIC_EXECUTE = re.compile(r"\bEXECUTE\s+(?!FUNCTION\b|PROCEDURE\b)", re.IGNORECASE)


DOLLAR_TAG = re.compile(r"\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$")


def _without_comments(text: str) -> str | None:
    """SQL with its comments replaced by a space, by a small PostgreSQL lexer (#2361 review): '…' and E'…' strings,
    "…" identifiers and $tag$…$tag$ bodies are kept as they are, -- line comments and nested /* */ block comments
    are removed. None when the text ends inside a string, identifier or comment: it cannot be read reliably."""
    out: list[str] = []
    i, n = 0, len(text)
    while i < n:
        char = text[i]
        if char == "-" and text.startswith("--", i):
            end = text.find("\n", i)
            i = n if end < 0 else end
            out.append(" ")
        elif char == "/" and text.startswith("/*", i):
            depth, i = 1, i + 2
            while i < n and depth:
                if text.startswith("/*", i):
                    depth, i = depth + 1, i + 2
                elif text.startswith("*/", i):
                    depth, i = depth - 1, i + 2
                else:
                    i += 1
            if depth:
                return None
            out.append(" ")
        elif char in "'\"":
            escaped = char == "'" and i > 0 and text[i - 1] in "eE"
            j = i + 1
            while j < n:
                if escaped and text[j] == "\\":
                    j += 2
                    continue
                if text[j] == char:
                    if j + 1 < n and text[j + 1] == char:
                        j += 2  # '' or "" inside the quotes
                        continue
                    break
                j += 1
            if j >= n:
                return None
            out.append(text[i:j + 1])
            i = j + 1
        elif char == "$" and DOLLAR_TAG.match(text, i):
            tag = DOLLAR_TAG.match(text, i).group(0)
            end = text.find(tag, i + len(tag))
            if end < 0:
                return None
            # a function body is SQL too: its comments are removed and it is scanned like the rest
            inner = _without_comments(text[i + len(tag):end])
            if inner is None:
                return None
            out.append(tag + inner + tag)
            i = end + len(tag)
        else:
            out.append(char)
            i += 1
    return "".join(out)


# Built-in PostgreSQL functions and SQL constructs that read or compute and change no stored data
KNOWN_SQL_FUNCTIONS = {
    "count", "sum", "min", "max", "avg", "coalesce", "nullif", "greatest", "least", "now", "lower", "upper", "length",
    "char_length", "substring", "substr", "trim", "btrim", "ltrim", "rtrim", "concat", "concat_ws", "replace",
    "split_part", "position", "strpos", "left", "right", "lpad", "rpad", "md5", "encode", "decode", "abs", "round",
    "floor", "ceil", "ceiling", "trunc", "mod", "power", "sqrt", "random", "cast", "to_char", "to_timestamp",
    "to_date", "to_number", "date_trunc", "date_part", "extract", "age", "make_interval", "timezone",
    "json_build_object", "json_build_array", "json_agg", "json_object_agg", "jsonb_build_object",
    "jsonb_build_array", "jsonb_agg", "jsonb_object_agg", "to_json", "to_jsonb", "row_to_json", "jsonb_set",
    "json_extract_path_text", "jsonb_extract_path_text", "jsonb_typeof", "json_typeof", "jsonb_array_elements",
    "json_array_elements", "jsonb_each", "json_each", "jsonb_each_text", "array_agg", "string_agg", "array_length",
    "unnest", "generate_series", "gen_random_uuid", "uuid_generate_v4", "row_number", "rank", "dense_rank", "lag",
    "lead", "first_value", "last_value", "exists", "in", "any", "all", "some", "values", "row", "array",
    "string_to_array", "array_to_string", "regexp_replace", "regexp_matches", "regexp_match", "bool_and", "bool_or",
    "every", "current_setting", "pg_advisory_xact_lock", "pg_advisory_lock", "pg_try_advisory_xact_lock",
    "set_config", "format", "quote_ident", "quote_literal", "xpath", "count_if", "filter", "over",
    "partition", "case", "when", "then", "else", "end", "and", "or", "not", "is", "from", "where", "on", "using",
    "as", "select", "distinct", "group", "order", "by", "having", "limit", "offset", "join", "lateral", "with",
    "union", "intersect", "except", "into", "insert", "update", "delete", "set", "returning", "conflict", "do",
    "nothing", "default", "primary", "key", "references", "foreign", "unique", "check", "constraint", "index",
    "table", "create", "alter", "add", "column", "type", "varchar", "numeric", "decimal", "timestamp",
    "timestamptz", "interval", "char", "character", "bit", "time", "double", "precision", "float", "integer",
    "bigint", "smallint", "boolean", "text", "uuid", "jsonb", "json", "within", "tablesample", "nextval", "currval",
    "setval", "lastval", "raise", "json_type", "tstzrange", "tsrange", "daterange", "int4range", "int8range",
    "numrange", "json_array_elements_text", "jsonb_array_elements_text", "isfinite", "lower_inf", "upper_inf",
    "isempty", "upper", "lower", "range_merge", "json_extract", "json_object", "json_array", "datetime", "julianday",
    "strftime", "ifnull", "iif", "typeof", "instr", "printf", "hex", "quote", "zeroblob", "changes", "function",
    "procedure", "include", "nulls", "desc", "asc", "collate", "tablespace", "only", "btree", "gist", "gin", "hash", "brin", "spgist", "tsvector", "to_tsvector", "clock_timestamp",
    "statement_timestamp", "transaction_timestamp", "localtimestamp", "current_date", "current_time",
    "char_length", "octet_length", "jsonb_path_exists", "array_position", "cardinality", "nullif", "sign"}
# the whole qualified name, each part quoted or not (#2361 review: "maintenance"."lower"( is not pg lower)
SQL_CALL = re.compile(r"(\B|\b)(" + _QUALIFIED + r")\s*\(", re.UNICODE)
# every data statement runs the functions it names (#2361 review: VALUES (reset_readings()) inside an INSERT too)
SELECT_STATEMENT = re.compile(r"\b(?:SELECT|PERFORM|INSERT|UPDATE|DELETE|MERGE|VALUES|RETURNING)\b[^;]*",
                              re.IGNORECASE | re.DOTALL)


def _unknown_select_function(text: str) -> str | None:
    """A function called inside a SELECT/PERFORM that is no known built-in (#2361 review: `SELECT reset_readings()`
    runs a stored function whose effects cannot be read from the migration). Quoted strings are ignored."""
    unquoted = re.sub(r"'(?:[^']|'')*'", "''", text)
    # the target table of INSERT INTO t (a, b) / MERGE INTO t is a name followed by a column list, not a call
    unquoted = re.sub(r"\bINTO\s+" + _QUALIFIED, "INTO ", unquoted, flags=re.IGNORECASE)
    # a trigger binding (EXECUTE FUNCTION f()) or a definition (CREATE FUNCTION f(…)) names a function without
    # running it now; a definition's own body is scanned by the destructive patterns
    unquoted = re.sub(r"\b(?:FUNCTION|PROCEDURE)\s+" + _QUALIFIED + r"\s*\(", "FUNCTION (", unquoted,
                      flags=re.IGNORECASE)
    pieces = [statement.group(0) for statement in SELECT_STATEMENT.finditer(unquoted)]
    pieces += _ddl_expressions(unquoted)  # DEFAULT, CHECK, GENERATED AS, USING, WHERE are evaluated (#2361 review)
    for piece in pieces:
        for match in SQL_CALL.finditer(piece):
            if not _known_function(match.group(2)):
                return match.group(2)
    return None


# built-ins that run SQL given to them as text: their argument is never inspected, so they are not exempt (#2361
# review: query_to_xml('SELECT reset_readings()', …) runs reset_readings)
SQL_RUNNING_FUNCTIONS = {"query_to_xml", "query_to_xmlschema", "query_to_xml_and_xmlschema", "cursor_to_xml",
                         "cursor_to_xmlschema", "ts_stat", "ts_rewrite", "dblink", "dblink_exec", "dblink_open",
                         "dblink_send_query", "xmlexists", "xmlquery"}


def _known_function(qualified: str) -> bool:
    """A built-in by name, either unqualified or in pg_catalog; `maintenance.lower` is not the built-in lower
    (#2361 review)."""
    # unquoted identifiers fold to lower case; quoted ones keep their case, so "LOWER" is not lower (#2361 review)
    parts = [part[1:-1].replace('""', '"') if part.startswith('"') else part.lower()
             for part in re.findall(_IDENT, qualified)]
    if not parts:
        return False
    if len(parts) > 1 and parts[:-1] != ["pg_catalog"]:
        return False
    return parts[-1] in KNOWN_SQL_FUNCTIONS and parts[-1] not in SQL_RUNNING_FUNCTIONS


# also the element list of CREATE INDEX … ON table (…) without USING, and EXCLUDE (…) (#2361 review)
DDL_EXPRESSION = re.compile(r"\b(?:(?:DEFAULT|CHECK|GENERATED\s+ALWAYS\s+AS|USING|WHERE|EXCLUDE)\b|ON\s+(?:ONLY\s+)?"
                            + _QUALIFIED + r"(?=\s*\())", re.IGNORECASE | re.UNICODE)


def _ddl_expressions(text: str) -> list[str]:
    """The expressions DDL evaluates against existing rows: what follows DEFAULT, CHECK, GENERATED ALWAYS AS, USING
    or WHERE, up to the next comma or semicolon at the same depth, or the parenthesis that closes it."""
    expressions = []
    for keyword in DDL_EXPRESSION.finditer(text):
        depth, i = 0, keyword.end()
        while i < len(text):
            char = text[i]
            if char == "(":
                depth += 1
            elif char == ")":
                depth -= 1
                if depth < 0:
                    break
            elif char in ",;" and depth == 0:
                break
            i += 1
        expressions.append(text[keyword.end():i])
    return expressions


def _regex_without_comments(text: str) -> str:
    """Comment removal without a lexer, for fragments that are not complete SQL (docstrings, f-string parts)."""
    previous = None
    while previous != text:
        previous, text = text, BLOCK_COMMENT.sub(" ", text)
    return LINE_COMMENT.sub(" ", text)


def _destructive(text: str, complete: bool = False) -> str | None:
    """The destructive statement found in SQL text, or None. The text is scanned twice, as written and with comments
    removed (#2361 review): removing comments without a SQL lexer can also remove code after a quoted `--` or `/*`,
    and keeping them can split keywords, so a hit in either form counts."""
    stripped = _without_comments(text)
    if stripped is None:
        if complete:  # executed SQL the lexer cannot follow is never assumed safe
            return "SQL that cannot be lexed"
        stripped = _regex_without_comments(text)  # a fragment: the whole text is checked where it is executed
    for candidate in (text, stripped):
        if DYNAMIC_EXECUTE.search(candidate):
            return "dynamic EXECUTE"
        if PROCEDURE_CALL.search(candidate):
            return "CALL of a stored procedure"
        if ANONYMOUS_BLOCK.search(candidate):
            return "anonymous DO block"
        unknown = _unknown_select_function(candidate)
        if unknown:
            return f"SELECT calls a function that cannot be inspected: {unknown}"
        hit = DESTRUCTIVE_SQL.search(candidate)
        if hit:
            return " ".join(hit.group(1).upper().split())
        if ALTER_DROP.search(candidate):
            return "ALTER TABLE ... DROP"
        if CASCADE_DROP.search(candidate):
            return "DROP ... CASCADE"
        if OVERWRITE_SQL.search(FK_ACTION.sub(" ", candidate)):
            return "UPDATE/MERGE overwrites stored values"
    return None
DESTRUCTIVE_OPS = {"drop_table", "drop_column", "delete"}  # `delete`: t.delete() / sa.delete(t) (#2361 review)
# #2361 review: any attribute in upgrade-reachable code whose name carries a destructive verb, whatever the API
# (Alembic, SQLAlchemy Table.drop(), metadata.drop_all(), query.delete(), batch_op.drop_column, …). Index and
# constraint drops change the schema only and lose no rows or values.
DESTRUCTIVE_VERB = re.compile(r"(?:^|_)(?:drop|delete|truncate|purge|clear|remove)(?:_|$)", re.IGNORECASE)
SCHEMA_ONLY_DROPS = {"drop_index", "drop_constraint", "drop_index_op", "drop_constraint_op"}


def _snake(name: str) -> str:
    """CamelCase to snake_case, so `DropTableOp` reads as drop_table_op (#2361 review)."""
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", name).lower()
# #2361 review: an ORM session writes without any SQL text or execute() call (query().update(), merge(), flush(),
# bulk_*_mappings, …); any session use in upgrade-reachable code is uninspectable
ORM_NAMES = {"Session", "sessionmaker", "scoped_session"}
# Alembic's own op.bulk_insert only inserts rows and stays allowed
ORM_ATTRIBUTES = re.compile(r"^(?:query|merge|flush|commit|add_all|bulk_(?!insert$)\w+|Session|sessionmaker|scoped_session)$")

GATES = {
    "no-runtime": ["CI: every required check GREEN on the exact head"],
    "frontend": [
        "verified artifact: the checksum of the CI-built artifact, and the runtime identity (source SHA and build id) "
        "after the deploy",
        "rollback: the previous artifact is present and its identity is recorded",
    ],
    "backend-compatible": [
        "compatibility: contract and service tests GREEN; for Device Agent changes, the new agent started on a copy of "
        "the production edge.db keeps the registry revision, the scheduler targets and every identifier",
        "verified backup: a fresh verified set (see «backup gate») taken immediately before the window",
        "rollback: the previous images are present, and the rollback steps are written for this release",
    ],
    "postgres-migration": [
        "migration rehearsal on a restored copy of the production database: upgrade and downgrade, both timed",
        "a reviewer reads every revision in the release and confirms that no stored row or value is lost or "
        "rewritten; any doubt takes the irreversible-data approval (the revision analysis is a static aid, not a "
        "proof)",
    ],
    "critical-infra": [
        "full recovery plan: an off-device copy of the latest verified backup and the key custody recorded",
        "controlled acceptance: the owner approves the window, and the acceptance checks are written in advance",
    ],
    "irreversible-data": [
        "separate owner approval that names the data that cannot be restored by a downgrade",
    ],
}
REQUIRES = {  # each category also needs the gates of these
    "no-runtime": (),
    "frontend": ("no-runtime",),
    "backend-compatible": ("frontend",),
    "postgres-migration": ("backend-compatible",),
    "critical-infra": ("backend-compatible",),
    "irreversible-data": ("postgres-migration",),
}
BACKUP_GATE = {
    "dr-1428": "until ADR 0014's transition criteria are met on the Pi, a «verified backup» means the DR #1428 "
               "gate: a fresh capture, the key custody (B), the off-device copy (C) and the isolated restore (D)",
    "backup-lite": "a Backup Lite set no older than 26 hours whose stream was authenticated and whose same-host "
                   "isolated restore check returned LOCAL_RESTORE_VERIFIED (ADR 0014 transition recorded 2026-12-13; "
                   "a same-host restore is not independent recovery: critical-infra keeps the off-device copy (C))",
}


def matches(path: str, patterns) -> bool:
    return any(fnmatch.fnmatch(path, pattern) for pattern in patterns)


COMPONENTS = ("all", "frontend", "backend", "agent")
AGENT_PREFIXES = ("services/device-agent/", "config/")
# #2361 review: build recipes ship in the artifact they build, wherever they live
BUILD_INPUTS = {
    "infrastructure/offline/Dockerfile.dashboard": ("frontend", frozenset({"frontend"})),
    "infrastructure/offline/Dockerfile.dashboard.dockerignore": ("frontend", frozenset({"frontend"})),
    "scripts/build-frontend-release-artifact.sh": ("frontend", frozenset({"frontend"})),
    ".github/workflows/frontend-release-artifact.yml": ("frontend", frozenset({"frontend"})),
    "scripts/build-offline-bundle.sh": ("backend-compatible", frozenset({"frontend", "backend", "agent"})),
    ".github/workflows/offline-bundle.yml": ("backend-compatible", frozenset({"frontend", "backend", "agent"})),
    # #2361 review: workflows that build and publish runtime images
    ".github/workflows/edge-image.yml": ("backend-compatible", frozenset({"agent"})),
    # the image inventory feeds the published backend and agent builds (#2361 review)
    "security/container-images.json": ("backend-compatible", frozenset({"backend", "agent"})),
    ".github/workflows/container-supply-chain.yml": ("backend-compatible", frozenset({"backend", "agent"})),
}
# compose files define how the deployed containers run: they count for every component and for the host
COMPOSE_PREFIXES = ("infrastructure/compose/", "infrastructure/offline/compose.")
EVERYWHERE = frozenset({"frontend", "backend", "agent", "host"})


def path_category(path: str) -> str | None:
    """The category of one path, or None when no rule knows it (the caller fails closed)."""
    return path_rule(path)[0]


def path_rule(path: str) -> tuple[str | None, frozenset[str] | None]:
    """(category, components the path ships in); None components for paths that ship in no artifact
    (no-runtime); «host» for owner-installed infrastructure."""
    if path in BUILD_INPUTS:
        return BUILD_INPUTS[path]
    if path.startswith(MIGRATIONS):
        return "postgres-migration", frozenset({"backend"})
    if path in NO_RUNTIME_FILES or path.startswith(NO_RUNTIME_PREFIXES) or matches(path, NO_RUNTIME_GLOBS):
        return "no-runtime", None
    if path.startswith("docs/"):
        # owner tools and units shipped under docs/operations are installed on the host by the owner
        if path.endswith(".md") or not path.startswith("docs/operations/"):
            return "no-runtime", None
        return "critical-infra", frozenset({"host"})
    # #2361 review: a service's host deployment files (systemd units, its own Compose file, a deploy/ folder) are
    # installed on the host, not built into its image
    if path.startswith("services/") and ("/deploy/" in path or path.endswith((".service", ".timer", ".socket"))
                                         or PurePosixPath(path).name.startswith("compose")):
        return "critical-infra", frozenset({"host"})
    if path in FRONTEND_FILES or path.startswith(FRONTEND_PREFIXES):
        return "frontend", frozenset({"frontend"})
    if path.startswith(AGENT_PREFIXES):
        return "backend-compatible", frozenset({"agent"})
    if path in BACKEND_FILES or path.startswith(BACKEND_PREFIXES):
        return "backend-compatible", frozenset({"backend"})
    if path.startswith(COMPOSE_PREFIXES):
        return "critical-infra", EVERYWHERE
    if path.startswith(CRITICAL_PREFIXES):
        return "critical-infra", frozenset({"host"})
    return None, None


def _function(tree: ast.Module, name: str) -> ast.FunctionDef | None:
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return node
    return None


def _is_noop(body: list[ast.stmt]) -> bool:
    for statement in body:
        if isinstance(statement, ast.Pass):
            continue
        if isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Constant):
            continue  # a docstring or `...`
        if isinstance(statement, ast.Return) and (statement.value is None or (
                isinstance(statement.value, ast.Constant) and statement.value.value is None)):
            continue  # `return` / `return None` (#2361 review)
        return False
    return True


# plain calls that never touch data: builtins and the usual SQLAlchemy/Alembic constructors imported by name
SAFE_CALLS = {"len", "str", "int", "float", "bool", "list", "dict", "set", "tuple", "sorted", "range", "enumerate",
              "zip", "print", "isinstance", "getattr", "hasattr", "repr", "min", "max", "any", "all", "text",
              "Column", "ForeignKey", "Index", "UniqueConstraint", "CheckConstraint", "PrimaryKeyConstraint",
              "ForeignKeyConstraint", "column", "table", "select", "and_", "or_", "func", "literal_column",
              "date", "datetime", "timedelta", "timezone", "uuid4", "Decimal"}


RENDER_LIMIT = 256


def _strings(node: ast.AST, values: dict[str, list[str]], loops: dict) -> list[str] | None:
    """Every string a name, a literal or a literal tuple/list can stand for; None when that is not known."""
    if isinstance(node, ast.Constant) and isinstance(node.value, (str, int, float)) and not isinstance(node.value, bool):
        return [str(node.value)]
    if isinstance(node, ast.Name):
        # #2361 review: a loop variable shadows a module value of the same name, so the loop is resolved first
        if node.id in loops:
            # outer loops stay visible to an inner loop's iterable; the variable itself is removed, so a
            # self-referencing iterable cannot recurse (#2361 review)
            return _strings(loops[node.id], values, {k: v for k, v in loops.items() if k != node.id})
        return values.get(node.id)
    if isinstance(node, (ast.Tuple, ast.List)):
        result: list[str] = []
        for element in node.elts:
            options = _strings(element.value if isinstance(element, ast.Starred) else element, values, loops)
            if options is None:
                return None
            result.extend(options)
        return result
    if isinstance(node, ast.JoinedStr):
        return _render(node, values, loops)
    if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in ("lower", "upper")
            and not node.args and not node.keywords):
        options = _strings(node.func.value, values, loops)
        return None if options is None else [getattr(option, node.func.attr)() for option in options]
    return None


def _render(node: ast.JoinedStr, values: dict[str, list[str]], loops: dict) -> list[str] | None:
    """All complete texts of an f-string whose interpolations are known strings (#2361 review: «{op} TABLE x» is
    scanned as a whole); None when an interpolation is not known."""
    texts = [""]
    for part in node.values:
        if isinstance(part, ast.Constant):
            options = [str(part.value)]
        elif isinstance(part, ast.FormattedValue):
            if part.format_spec is not None or part.conversion != -1:
                return None  # `{x:.4}`, `{x!r}`: the executed text differs from the value (#2361 review)
            options = _strings(part.value, values, loops)
            if options is None:
                return None
        else:
            return None
        texts = [text + option for text in texts for option in options]
        if len(texts) > RENDER_LIMIT:
            return None
    return texts


def _inspectable(argument: ast.AST, constants: set[str], loops: dict | None = None,
                 values: dict[str, list[str]] | None = None, sink: list[str] | None = None) -> bool:
    """An op.execute() argument whose SQL text the scan sees: a string, an f-string whose interpolations are known
    strings (its rendered texts go to ``sink``), text("...") (with or without .bindparams()), a module-level name
    (its string constants are scanned), a subscript of one, or a loop variable over such names; anything else (an
    expression object, a local variable, a call result, an unknown interpolation) is flagged."""
    loops = loops or {}
    values = values or {}
    if isinstance(argument, ast.Constant):
        # str and bytes are SQL text (bytes are decoded where scanned, #2361 review); a number, None or … is not SQL
        return isinstance(argument.value, (str, bytes))
    if isinstance(argument, ast.JoinedStr):
        rendered = _render(argument, values, loops)
        if rendered is None:
            return False
        if sink is not None:
            sink.extend(rendered)
        return True
    if isinstance(argument, ast.Name):
        if argument.id in loops:  # the loop shadows a module constant of the same name (#2361 review)
            return _inspectable(loops[argument.id], constants,
                                {k: v for k, v in loops.items() if k != argument.id}, values, sink)
        return argument.id in constants
    if isinstance(argument, ast.Starred):
        return _inspectable(argument.value, constants, loops, values, sink)
    if isinstance(argument, ast.Tuple):  # only an immutable tuple; a list can be changed later (#2361 review)
        return all(_inspectable(element, constants, loops, values, sink) for element in argument.elts)
    if isinstance(argument, ast.Subscript):
        # an index picks a scanned tuple element (or one character of a string); a slice can cut new SQL out of a
        # string («__DROP TABLE x»[2:]), so it is not inspectable (#2361 review)
        if isinstance(argument.slice, ast.Slice):
            return False
        return _inspectable(argument.value, constants, loops, values, sink)
    if isinstance(argument, ast.Call):
        if isinstance(argument.func, ast.Attribute) and argument.func.attr == "bindparams":
            return _inspectable(argument.func.value, constants, loops, values, sink)
        name = argument.func.id if isinstance(argument.func, ast.Name) else getattr(argument.func, "attr", "")
        sql = _text_arguments(argument) if name == "text" else None
        return sql is not None and all(_inspectable(arg, constants, loops, values, sink) for arg in sql)
    return False


# scalar()/scalars()/stream() execute a statement like execute() does; psycopg's copy_from/copy_expert write rows
# (#2361 review)
EXECUTE_CALLS = {"execute", "exec_driver_sql", "executescript", "executemany", "scalar", "scalars", "stream",
                 "stream_scalars", "copy_from", "copy_expert"}


def _executes(name: str) -> bool:
    """Every SQL execution method, by name (#2361 review): execute, executemany, executescript, exec_driver_sql, and any
    other `exec…` method of a connection or DBAPI cursor."""
    return name in EXECUTE_CALLS or name.lower().startswith("exec")


def _as_text(value: str | bytes) -> str:
    """SQL text from a str or bytes constant: psycopg and sqlite accept byte strings as queries (#2361 review)."""
    return value.decode("utf-8", "replace") if isinstance(value, bytes) else value


EXPRESSION_KEYWORDS = {"server_default", "server_onupdate", "postgresql_where", "sqlite_where", "postgresql_using",
                       "sqltext", "condition"}
EXPRESSION_CALLS = {"CheckConstraint": 0, "Computed": 0, "create_check_constraint": 2, "DefaultClause": 0,
                    "ColumnDefault": 0}
# the same argument given by keyword (#2361 review: DefaultClause(arg=sa.text(…)))
EXPRESSION_CALL_KEYWORDS = {"CheckConstraint": {"sqltext"}, "Computed": {"sqltext"},
                            "create_check_constraint": {"condition"}, "DefaultClause": {"arg"},
                            "ColumnDefault": {"arg"},
                            # client-side defaults: SQLAlchemy runs them on inserts such as op.bulk_insert(), so a
                            # SQL function or Python callable there runs during the upgrade (#2361 review)
                            "Column": {"default", "onupdate", "insert_default"},
                            "ExcludeConstraint": {"where"}, "create_exclude_constraint": {"where"}}
# index expressions are evaluated for every existing row when the index is built (#2361 review)
INDEX_CALLS = {"Index", "create_index"}
# index keywords that name things or set options, never an evaluated expression (postgresql_where is inspected as an
# expression keyword; postgresql_ops maps column names to operator classes)
INDEX_PLAIN_KEYWORDS = {"index_name", "table_name", "name", "schema", "unique", "if_not_exists", "quote", "info",
                        "postgresql_concurrently", "postgresql_using", "postgresql_with", "postgresql_tablespace",
                        "postgresql_ops", "postgresql_include", "postgresql_nulls_not_distinct", "sqlite_where",
                        "postgresql_where", "_table"}
EXPRESSION_BEARING = {"Column", "Index", "create_index", "CheckConstraint", "Computed", "create_check_constraint",
                      "alter_column", "add_column", "UniqueConstraint", "create_unique_constraint", "ExcludeConstraint",
                      "create_exclude_constraint", "Identity", "Sequence", "create_table", "Table",
                      "DefaultClause", "ColumnDefault", "batch_alter_table"}
# foreign and primary keys take column names and referential actions only, never an evaluated expression


def _plain_expression(expression: ast.AST) -> bool:
    """A default or condition that runs no stored function: a literal, a name, sa.true()/false()/null(),
    sa.literal(…), or sa.func.<known built-in>()."""
    # a name or attribute is accepted only when it renders to known text, which is then scanned; an object such as
    # DEFAULT = sa.text("reset_readings()") does not render and is uninspectable (#2361 review)
    if isinstance(expression, ast.Constant):
        return True
    if isinstance(expression, ast.Call) and isinstance(expression.func, ast.Attribute):
        name = expression.func.attr
        # literal_column("…") is raw SQL: it is rendered and scanned, never accepted as plain (#2361 review)
        if name in ("true", "false", "null", "literal") and \
                all(isinstance(arg, ast.Constant) for arg in expression.args):
            return True
        receiver = expression.func.value
        if isinstance(receiver, ast.Attribute) and receiver.attr == "func":
            return _known_function(name) and all(_plain_expression(arg) for arg in expression.args)
    return False


def _rendered_expression(expression: ast.AST, values: dict[str, list[str]], loops: dict) -> list[str]:
    """The texts of an expression argument built from known values: an f-string, text(f"…"), a module constant or
    str(<constant>); [] when it cannot be rendered."""
    node = expression
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "bindparams":
        node = node.func.value
    while isinstance(node, ast.Call):  # text(str(X)), text(f"…"), str(48)
        name = node.func.id if isinstance(node.func, ast.Name) else getattr(node.func, "attr", "")
        if name in ("text", "str", "literal_column") and len(node.args) == 1 and not node.keywords:
            node = node.args[0]
        else:
            return []
    return _strings(node, values, loops) or []


def _expression_arguments(call: ast.Call, callables: dict[str, set[str]] | None = None) -> list[ast.AST]:
    """Arguments holding SQL expressions the database evaluates (defaults, check conditions, computed columns,
    partial-index predicates, index expressions). An aliased constructor (`CheckConstraint as CC`) is resolved to its
    originals, and a literal ** dict is expanded into keywords first, so every rule applies to both forms (#2361
    review); any other ** unpacking on a constructor that takes expressions is opaque."""
    name = call.func.attr if isinstance(call.func, ast.Attribute) else getattr(call.func, "id", None)
    names = {name} | ((callables or {}).get(name, set()) if isinstance(call.func, ast.Name) else set())
    bearing = bool(names & (EXPRESSION_BEARING | set(EXPRESSION_CALLS) | INDEX_CALLS))
    keywords: list[tuple[str | None, ast.AST]] = []
    found: list[ast.AST] = []
    for keyword in call.keywords:
        if keyword.arg is not None:
            keywords.append((keyword.arg, keyword.value))
        elif isinstance(keyword.value, ast.Dict) and all(isinstance(k, ast.Constant) and isinstance(k.value, str)
                                                         for k in keyword.value.keys):
            keywords += [(k.value, v) for k, v in zip(keyword.value.keys, keyword.value.values)]
        elif bearing:
            found.append(ast.Call(func=ast.Name(id="__opaque_keywords__", ctx=ast.Load()), args=[], keywords=[]))
    specific = set().union(*(EXPRESSION_CALL_KEYWORDS.get(n, set()) for n in names))
    found += [value for key, value in keywords if key in EXPRESSION_KEYWORDS or key in specific]
    for original in sorted(n for n in names if n in EXPRESSION_CALLS):
        position = EXPRESSION_CALLS[original]
        if len(call.args) > position and call.args[position] not in found:
            found.append(call.args[position])
    if names & EXPRESSION_BEARING:
        # #2361 review: whatever argument of a schema construct a SQL expression is given to (where=, elements,
        # options), it ends up in DDL the database evaluates. A lowercase call (text(), func.x(), literal_column(),
        # cast(), select(), and_() …) builds SQL; capitalised calls are types and nested constructs, checked on
        # their own.
        values = list(call.args) + [value for _key, value in keywords]
        stack = list(values)
        while stack:
            value = stack.pop()
            if isinstance(value, (ast.List, ast.Tuple, ast.Set)):
                stack.extend(value.elts)
            elif isinstance(value, ast.Dict):
                stack.extend(v for v in value.values if v is not None)
            elif isinstance(value, ast.Starred):
                stack.append(value.value)
            elif isinstance(value, ast.Call) and value not in found:
                callee = value.func.attr if isinstance(value.func, ast.Attribute) else \
                    getattr(value.func, "id", "")
                if callee[:1].islower():
                    found.append(value)
    if names & INDEX_CALLS:
        # positional or keyword (columns=, expressions=, a literal ** dict): every element that is not a plain
        # column name is an expression (#2361 review)
        values = list(call.args) + [value for key, value in keywords if key not in INDEX_PLAIN_KEYWORDS]
        elements = [element for arg in values
                    for element in (arg.elts if isinstance(arg, (ast.List, ast.Tuple)) else [arg])]
        # column names are plain strings; any expression element (text(), func.x(), literal_column()) is evaluated
        found += [element for element in elements if not isinstance(element, ast.Constant)
                  and element not in found]
    return found


def _complete_literals(arguments: list[ast.AST]) -> list[str]:
    """Literal SQL handed to an execute call (directly or through text(...)/.bindparams()): complete statements."""
    texts: list[str] = []
    for argument in arguments:
        node = argument
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "bindparams":
            node = node.func.value
        if isinstance(node, ast.Call):
            node = (_text_arguments(node) or [None])[0]
        if isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes)):
            texts.append(_as_text(node.value))
    return texts


def _text_arguments(call: ast.Call) -> list[ast.AST] | None:
    """The SQL given to text(...): positional or `text=` (#2361 review). None (not inspectable) for *args, **kwargs,
    any other keyword, or no SQL at all."""
    if any(isinstance(arg, ast.Starred) for arg in call.args) or any(k.arg != "text" for k in call.keywords):
        return None
    sql = [*call.args, *(k.value for k in call.keywords)]
    return sql or None


def _sql_arguments(call: ast.Call) -> list[ast.AST]:
    """The SQL a call executes: the first positional argument or `sqltext=` (#2361 review). `**kwargs`, `*args` or
    no SQL argument at all yields an opaque marker, which is never inspectable."""
    opaque = ast.Call(func=ast.Name(id="__opaque__", ctx=ast.Load()), args=[], keywords=[])
    if any(isinstance(arg, ast.Starred) for arg in call.args) or any(k.arg is None for k in call.keywords):
        return [opaque]
    if call.args:
        return [call.args[0]]
    sql = [k.value for k in call.keywords if k.arg in ("sqltext", "statement", "sql")]
    return sql or [opaque]


def _target_names(target: ast.AST) -> list[str]:
    """Every name an assignment target binds, through tuple/list unpacking and starred targets."""
    if isinstance(target, ast.Name):
        return [target.id]
    if isinstance(target, (ast.Tuple, ast.List)):
        return [name for element in target.elts for name in _target_names(element)]
    if isinstance(target, ast.Starred):
        return _target_names(target.value)
    return []


def _bindings(scope) -> dict[str, list]:
    """Every name bound inside ``scope`` (#2361 review), with its value when it is a plain `name = value`, else None:
    unpacking, augmented/annotated assignment, walrus, with-as, comprehension and except targets, imports, deletes,
    nested definitions and `global`/`nonlocal`. `for` targets are returned separately by _loop_bindings."""
    bound: dict[str, list] = {}

    def opaque(names) -> None:
        for name in names:
            bound.setdefault(name, []).append(None)

    for node in ast.walk(scope):
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    bound.setdefault(target.id, []).append(node.value)
                else:
                    opaque(_target_names(target))
        elif isinstance(node, (ast.AugAssign, ast.AnnAssign, ast.NamedExpr)):
            opaque(_target_names(node.target))
        elif isinstance(node, (ast.With, ast.AsyncWith)):
            for item in node.items:
                if item.optional_vars is not None:
                    opaque(_target_names(item.optional_vars))
        elif isinstance(node, ast.comprehension):
            opaque(_target_names(node.target))
        elif isinstance(node, (ast.For, ast.AsyncFor)) and not isinstance(node.target, ast.Name):
            opaque(_target_names(node.target))
        elif isinstance(node, ast.ExceptHandler) and node.name:
            opaque([node.name])
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            opaque([(alias.asname or alias.name).split(".")[0] for alias in node.names])
        elif isinstance(node, ast.Delete):
            for target in node.targets:
                opaque(_target_names(target))
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            opaque(node.names)
        # #2361 review: match captures (case x, *x, **x) and `type X = …` bind names too
        elif isinstance(node, (ast.MatchAs, ast.MatchStar)) and node.name:
            opaque([node.name])
        elif isinstance(node, ast.MatchMapping) and node.rest:
            opaque([node.rest])
        elif type(node).__name__ == "TypeAlias" and isinstance(getattr(node, "name", None), ast.Name):
            opaque([node.name.id])
        elif node is not scope and isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            opaque([node.name])
    return bound


def _loop_bindings(function) -> dict[str, ast.AST]:
    """Loop variables bound only by `for name in …` and nowhere else in the function (#2361 review). A name bound by
    several loops stands for the union of their iterables."""
    targets: dict[str, list[ast.AST]] = {}
    for node in ast.walk(function):
        if isinstance(node, (ast.For, ast.AsyncFor)) and isinstance(node.target, ast.Name):
            targets.setdefault(node.target.id, []).append(node.iter)
    assigned = set(_bindings(function))
    return {name: iters[0] if len(iters) == 1 else
            ast.Tuple(elts=[ast.Starred(value=source, ctx=ast.Load()) for source in iters], ctx=ast.Load())
            for name, iters in targets.items() if name not in assigned}


def _literal_sql(value: ast.AST) -> bool:
    """An immutable SQL value a name may be trusted with: a string, an f-string, or a tuple of those. A text(...)
    object is mutable (`.text` can be reassigned, also through an alias), so a name holding one is never trusted;
    text(...) is inspected only where it is passed straight to an execute call (#2361 review)."""
    if isinstance(value, (ast.Constant, ast.JoinedStr)):
        return True
    if isinstance(value, ast.Tuple):
        return all(_literal_sql(element) for element in value.elts)
    return False


# Modules whose functions build SQL objects or values and do not touch the database by themselves; Alembic's `op`
# is checked call by call (operations, execute) elsewhere
SAFE_MODULES = {
    "alembic.op", "sqlalchemy", "sqlalchemy.dialects.postgresql", "sqlalchemy.dialects.sqlite", "sqlalchemy.sql",
    "sqlalchemy.types", "sqlalchemy.schema", "json", "datetime", "uuid", "re", "logging", "warnings", "enum",
    "decimal", "typing", "hashlib", "base64", "textwrap", "string", "math", "collections", "collections.abc"}


def _imported_modules(tree: ast.Module) -> dict[str, set[str]]:
    """Local name → every module it is imported as, in any scope (#2361 review: an unrelated local `import json as
    helper` in another function must not make a module-level `helper` safe). Values are fully qualified modules, or
    `module.name` for `from module import name`."""
    names: dict[str, set[str]] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                name = alias.asname or alias.name.split(".")[0]
                names.setdefault(name, set()).add(alias.name if alias.asname else alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom) and node.module:
            for alias in node.names:
                qualified = f"{node.module}.{alias.name}"
                # `from alembic import op`, `from sqlalchemy.dialects import postgresql`: the name is a module
                names.setdefault(alias.asname or alias.name, set()).add(
                    qualified if qualified in SAFE_MODULES else (node.module if node.module in SAFE_MODULES else qualified))
    return names


def _callable_names(tree: ast.Module) -> dict[str, set[str]]:
    """Local name → every original callable name it may stand for (#2361 review): `from m import f as g` makes g
    stand for f; `g = op.f` or `g = m.f` too, and aliases of aliases. The sets only grow, so the loop ends."""
    names: dict[str, set[str]] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if alias.asname and alias.name != "*":
                    names.setdefault(alias.asname, set()).add(alias.name)
    changed = True
    while changed:
        changed = False
        for node in ast.walk(tree):
            if not isinstance(node, ast.Assign):
                continue
            if isinstance(node.value, ast.Attribute):
                originals = {node.value.attr}
            elif isinstance(node.value, ast.Name):
                originals = {node.value.id} | names.get(node.value.id, set())
            else:
                continue
            for target in node.targets:
                for name in _target_names(target):
                    known = names.setdefault(name, set())
                    if not originals <= known:
                        known |= originals
                        changed = True
    return names


def _root_name(node: ast.AST) -> str | None:
    """The variable at the root of an attribute/subscript chain: `SQL` for `SQL.text` or `SQL[0].x`."""
    while isinstance(node, (ast.Attribute, ast.Subscript, ast.Starred)):
        node = node.value
    return node.id if isinstance(node, ast.Name) else None


def _mutated_roots(scope: ast.AST) -> set[str]:
    """Names whose attributes or items are assigned or deleted inside ``scope``, or passed to setattr/delattr."""
    roots: set[str] = set()
    for node in ast.walk(scope):
        targets: list = []
        if isinstance(node, (ast.Assign, ast.Delete)):
            targets = list(node.targets)
        elif isinstance(node, (ast.AugAssign, ast.AnnAssign)):
            targets = [node.target]
        elif isinstance(node, (ast.For, ast.AsyncFor, ast.comprehension)):
            targets = [node.target]
        elif isinstance(node, (ast.With, ast.AsyncWith)):
            targets = [item.optional_vars for item in node.items if item.optional_vars is not None]
        elif (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ("setattr", "delattr")
              and node.args):
            targets = [ast.Attribute(value=node.args[0], attr="_", ctx=ast.Store())]
        for target in targets:
            for element in ([target] if not isinstance(target, (ast.Tuple, ast.List)) else ast.walk(target)):
                if isinstance(element, (ast.Attribute, ast.Subscript)):
                    root = _root_name(element)
                    if root:
                        roots.add(root)
    return roots


def _local_bindings(function, constants: set[str], values: dict[str, list[str]], loops: dict,
                    sink: list[str]) -> tuple[set[str], dict[str, list[str]]]:
    """#2361 review: a local assignment or a parameter shadows a module constant. A shadowed name stays trusted only
    when every local value is itself inspectable (its rendered texts go to ``sink``); otherwise it is not."""
    bound = _bindings(function)
    arguments = function.args
    for argument in [*arguments.posonlyargs, *arguments.args, *arguments.kwonlyargs,
                     *(a for a in (arguments.vararg, arguments.kwarg) if a)]:
        bound.setdefault(argument.arg, []).append(None)
    # #2361 review: every name bound in this function loses its module value; f-strings may interpolate only
    # module values that this function does not rebind, and loop variables over literals. A locally bound name is
    # never interpolated, so no shadowed or reordered value can be rendered wrongly.
    shadowed = {name for name in bound if name not in loops}
    local_values = {name: options for name, options in values.items() if name not in shadowed}
    mutated = _mutated_roots(function)
    local_constants = set(constants) - shadowed - mutated
    for name in shadowed - mutated:  # a local SQL object changed after creation is never re-trusted (#2361 review)
        # only literal text is trusted locally: an alias (`statement = SQL`), a subscript or a tuple is not
        if all(value is not None and _literal_sql(value) and _inspectable(value, local_constants, loops, local_values,
                                                                            sink)
               for value in bound[name]):
            local_constants.add(name)
    return local_constants, local_values


def _called_helper(statement: ast.stmt, helpers: dict):
    """The local helper a statement only calls (`_helper()` or `return _helper()`, #2361 review), or None."""
    if (isinstance(statement, (ast.Expr, ast.Return)) and isinstance(statement.value, ast.Call)
            and isinstance(statement.value.func, ast.Name)):
        return helpers.get(statement.value.func.id)
    return None


# Calls that change the schema or the data: Alembic operations (also on a batch_alter_table handle) and SQL
# execution. Anything else in a function (print, logging, warnings, assignments, conditions) changes nothing.
ALEMBIC_OPERATIONS = {
    # batch_alter_table only opens a context: the operations on its handle are what count (#2361 review)
    "add_column", "alter_column", "bulk_insert", "create_check_constraint", "create_exclude_constraint",
    "create_foreign_key", "create_index", "create_primary_key", "create_table", "create_table_comment",
    "create_unique_constraint", "drop_column", "drop_constraint", "drop_index", "drop_table", "drop_table_comment",
    "execute", "rename_table", "create_sequence", "drop_sequence", "invoke"}


def _does_nothing(function, helpers: dict, seen: frozenset = frozenset(),
                  callables: dict[str, set[str]] | None = None) -> bool:
    """No Alembic operation or SQL execution anywhere in the function or in the local helpers it calls (#2361 review: a
    downgrade that only prints or logs a message reverses nothing)."""
    if id(function) in seen or _is_lazy(function):
        return True
    # #2361 review: a nested function counts only when it is called; defining rollback code is not running it
    nested = {node.name: node for node in _own_nodes(function)
              if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}
    scope = {**helpers, **nested}
    for node in _own_nodes(function):
        if not isinstance(node, ast.Call):
            continue
        if isinstance(node.func, ast.Attribute) and (node.func.attr in ALEMBIC_OPERATIONS or _executes(node.func.attr)):
            return False
        # a directly imported or aliased operation (`from alembic.op import rename_table`) counts too (#2361 review)
        if isinstance(node.func, ast.Name) and node.func.id not in scope and any(
                name in ALEMBIC_OPERATIONS or _executes(name)
                for name in {node.func.id} | (callables or {}).get(node.func.id, set())):
            return False
        if isinstance(node.func, ast.Name) and node.func.id in scope and \
                not _does_nothing(scope[node.func.id], scope, seen | {id(function)}, callables):
            return False
    return True


def _live(statements: list) -> list:
    """The statements of a block up to and including the first one that always leaves it: a return, raise, break
    or continue, a nested block that does so on every path (`if True: return`, #2361 review), or an endless loop.
    What follows never runs. A statement that only may leave the block (`if flag: return`) does not end it."""
    live = []
    for statement in statements:
        live.append(statement)
        if _must_end(statement):
            break
    return live


def _constant_truth(node) -> bool | None:
    """The truth of a test built only from constants, not, and, or; None when it depends on anything else."""
    def value(item):
        if isinstance(item, ast.Constant):
            return bool(item.value)
        if isinstance(item, ast.UnaryOp) and isinstance(item.op, ast.Not):
            return not value(item.operand)
        if isinstance(item, ast.BoolOp):
            values = [value(v) for v in item.values]
            return all(values) if isinstance(item.op, ast.And) else any(values)
        raise ValueError
    try:
        return value(node)
    except ValueError:
        return None


DYNAMIC_BINDING = {"globals", "vars", "locals", "exec", "eval", "setattr", "delattr", "__import__", "compile"}


def _binding_counts(tree: ast.Module) -> dict[str, int] | None:
    """How often each name is bound anywhere in the module: assignment, walrus, loop/with/except/match targets,
    del, definitions and imports. None when the module can rebind names dynamically (globals(), vars(), exec,
    setattr, sys.modules, …): then no module binding is trusted (#2361 review)."""
    counts: dict[str, int] = {}
    for node in ast.walk(tree):
        names: list[str] = []
        if isinstance(node, ast.Name):
            if node.id in DYNAMIC_BINDING:
                return None
            if isinstance(node.ctx, (ast.Store, ast.Del)):
                names = [node.id]
        elif isinstance(node, ast.Attribute) and node.attr in ("modules", "__dict__") or \
                isinstance(node, ast.Attribute) and node.attr in DYNAMIC_BINDING:
            return None
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names = [node.name]
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            names = [(alias.asname or alias.name).split(".")[0] for alias in node.names]
            if any(alias.name == "*" for alias in node.names):
                return None
        elif isinstance(node, ast.ExceptHandler) and node.name:
            names = [node.name]
        elif type(node).__name__ in ("MatchAs", "MatchStar") and getattr(node, "name", None):
            names = [node.name]
        elif type(node).__name__ == "MatchMapping" and getattr(node, "rest", None):
            names = [node.rest]
        for name in names:
            counts[name] = counts.get(name, 0) + 1
    return counts


def _bound_once(helpers: dict, tree: ast.Module) -> dict:
    """The module helpers whose name is bound nowhere else in the module: a helper rebound by an assignment, an
    import, another definition or a `global` write is not known to be the code that runs (#2361 review)."""
    counts = _binding_counts(tree)
    if counts is None:
        return {}
    # a decorated helper may be replaced by its decorator's wrapper: its body is not known to be what runs (#2361)
    return {name: helper for name, helper in helpers.items() if counts.get(name) == 1 and not helper.decorator_list}


def _module_sequences(tree: ast.Module) -> dict[str, ast.AST]:
    """Module constants bound exactly once, at module level, to a tuple literal (immutable: a list could be emptied by
    `.clear()`, #2361 review), counting every form of binding (a walrus too)."""
    counts = _binding_counts(tree)
    if counts is None:
        return {}
    return {node.targets[0].id: node.value for node in tree.body
            if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, ast.Tuple) and counts.get(node.targets[0].id) == 1}


def _non_empty_iterable(node, sequences: dict[str, ast.AST]) -> bool:
    """A literal (or a once-bound module tuple/list) with at least one element, possibly through reversed(),
    sorted(), list(), tuple() or enumerate()."""
    if isinstance(node, ast.Name) and node.id in sequences:
        node = sequences[node.id]
    if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
        return bool(node.elts) and not any(isinstance(element, ast.Starred) for element in node.elts)
    if isinstance(node, ast.Constant):
        return isinstance(node.value, (str, bytes)) and bool(node.value)
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and len(node.args) == 1 and \
            not node.keywords and node.func.id in ("reversed", "sorted", "list", "tuple", "enumerate"):
        return _non_empty_iterable(node.args[0], sequences)
    return False


def _dialect_names(function) -> set[str]:
    """Local names bound once, to `<bind>.dialect.name`."""
    bound: dict[str, list] = {}
    for node in ast.walk(function):
        targets = node.targets if isinstance(node, ast.Assign) else \
            [node.target] if isinstance(node, (ast.AugAssign, ast.AnnAssign, ast.For, ast.NamedExpr)) else []
        for target in targets:
            for name in ast.walk(target):
                if isinstance(name, ast.Name):
                    bound.setdefault(name.id, []).append(node)
    return {name for name, nodes in bound.items() if len(nodes) == 1 and isinstance(nodes[0], ast.Assign)
            and _is_dialect_name(nodes[0].value)}


def _is_dialect_name(node) -> bool:
    return isinstance(node, ast.Attribute) and node.attr == "name" and \
        isinstance(node.value, ast.Attribute) and node.value.attr == "dialect"


def _branch_truth(test, dialects: set[str]) -> bool | None:
    """A constant test, or a comparison of the dialect name with a string: production runs PostgreSQL."""
    known = _constant_truth(test)
    if known is not None:
        return known
    if isinstance(test, ast.Compare) and len(test.ops) == 1 and isinstance(test.comparators[0], ast.Constant) and \
            isinstance(test.ops[0], (ast.Eq, ast.NotEq)) and \
            (_is_dialect_name(test.left) or isinstance(test.left, ast.Name) and test.left.id in dialects):
        equal = test.comparators[0].value == "postgresql"
        return equal if isinstance(test.ops[0], ast.Eq) else not equal
    return None


def _bound_names(function) -> set[str]:
    """Every name the function binds: parameters, assignment/loop/with/comprehension targets, imports,
    global/nonlocal declarations and lambda or nested-function arguments."""
    arguments = function.args
    names = {arg.arg for arg in arguments.posonlyargs + arguments.args + arguments.kwonlyargs}
    names |= {arg.arg for arg in (arguments.vararg, arguments.kwarg) if arg is not None}
    for node in ast.walk(function):
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            names.add(node.id)
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            names.update(node.names)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            names.update((alias.asname or alias.name).split(".")[0] for alias in node.names)
        elif isinstance(node, ast.arg):
            names.add(node.arg)
    return names


def _identity(function) -> int:
    """The identity of a function for recursion guards: a specialized copy keeps its original's."""
    return getattr(function, "_nexolab_original", id(function))


class _ParameterValues(ast.NodeTransformer):
    def __init__(self, values: dict[str, ast.Constant]) -> None:
        self.values = values

    def visit_Name(self, node: ast.Name) -> ast.AST:
        if isinstance(node.ctx, ast.Load) and node.id in self.values:
            return ast.copy_location(ast.Constant(value=self.values[node.id].value), node)
        return node

    def visit_FunctionDef(self, node):  # nested scopes keep their own names
        return node if node is not self.root else self.generic_visit(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Lambda(self, node):
        return node


def _specialize(function, call):
    """#2361 review: a helper called with literal arguments (`_undo(True)`) is analysed with those values in place of
    its parameters, so `if skip: raise` / `if skip: return` resolve. Parameters the helper rebinds keep their names."""
    if not isinstance(call, ast.Call) or not isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef)):
        return function
    arguments = function.args
    positional = [a.arg for a in arguments.posonlyargs + arguments.args]
    values: dict[str, ast.Constant] = {}
    # literal defaults first (#2361 review: `_undo()` with `def _undo(skip=True)`), then the call's own arguments
    for name, default in zip(positional[len(positional) - len(arguments.defaults):], arguments.defaults):
        if _literal(default) is not None:
            values[name] = _literal(default)
    for arg, default in zip(arguments.kwonlyargs, arguments.kw_defaults):
        if default is not None and _literal(default) is not None:
            values[arg.arg] = _literal(default)
    given = {name for name, _ in zip(positional, call.args)} | {k.arg for k in call.keywords if k.arg}
    if any(isinstance(a, ast.Starred) for a in call.args) or any(k.arg is None for k in call.keywords):
        values = {}  # *args / **kwargs may bind any parameter: no default is known to apply
    values = {k: v for k, v in values.items() if k not in given}
    for name, value in zip(positional, call.args):
        if isinstance(value, ast.Starred):
            break
        if _literal(value) is not None:
            values[name] = _literal(value)
    for keyword in call.keywords:
        if keyword.arg and _literal(keyword.value) is not None:
            values[keyword.arg] = _literal(keyword.value)
    stored = {n.id for n in ast.walk(function) if isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del))}
    values = {k: v for k, v in values.items() if k not in stored}
    if not values:
        return function
    clone = copy.deepcopy(function)
    transformer = _ParameterValues(values)
    transformer.root = clone
    transformer.visit(clone)
    clone._nexolab_original = _identity(function)
    return clone


def _local_callable_aliases(function) -> dict[str, ast.expr]:
    """Names bound exactly once in the function to a dotted name (`stop = sys.exit`, #2361 review)."""
    stores: dict[str, int] = {}
    for node in ast.walk(function):
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            stores[node.id] = stores.get(node.id, 0) + 1
    return {node.targets[0].id: node.value for node in ast.walk(function)
            if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, (ast.Name, ast.Attribute)) and stores.get(node.targets[0].id) == 1}


EXIT_NAMES = {"exit", "quit", "_exit", "abort"}


def _exits_through(call, local: dict[str, ast.expr], callables: dict[str, set[str]] | None) -> bool:
    """A process exit, also through a local alias (`stop = sys.exit; stop()`) or a module-level alias whose
    originals are exits."""
    if _process_exit(call):
        return True
    if isinstance(call.func, ast.Name):
        target = local.get(call.func.id)
        if target is not None and _process_exit(ast.Call(func=target, args=[], keywords=[])):
            return True
        originals = (callables or {}).get(call.func.id) or set()
        return bool(originals) and originals <= EXIT_NAMES
    return False


def _local_aliases(function) -> dict[str, str]:
    """Names bound exactly once in the function, by `name = other_name`."""
    stores: dict[str, int] = {}
    for node in ast.walk(function):
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            stores[node.id] = stores.get(node.id, 0) + 1
    return {node.targets[0].id: node.value.id for node in ast.walk(function)
            if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, ast.Name) and stores.get(node.targets[0].id) == 1}


def _resolve_alias(name: str, aliases: dict[str, str]) -> str:
    seen = {name}
    while name in aliases and aliases[name] not in seen:
        name = aliases[name]
        seen.add(name)
    return name


def _never_returns(function, scope: dict, stack: frozenset = frozenset(),
                   callables: dict[str, set[str]] | None = None, sequences: dict | None = None) -> bool:
    """The function raises or exits on every path: no reachable return, and its body never falls off its end, also
    through helpers that never return (#2361 review: an operation followed by `if True: raise …` is rolled back with
    the failing transaction)."""
    if _identity(function) in stack or _is_lazy(function):
        return False
    inner = stack | {_identity(function)}
    dialects = _dialect_names(function)

    def truth(test):
        return _branch_truth(test, dialects)  # production runs PostgreSQL (#2361 review)

    local = {**scope, **{node.name: node for node in function.body
                         if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.decorator_list}}
    # module tuples prove a loop runs (`for _ in STEPS: raise …`, #2361 review), unless a local name shadows them
    shadowing = _bound_names(function)
    visible = {name: value for name, value in (sequences or {}).items() if name not in shadowing}

    aliases = _local_aliases(function)

    exit_aliases = _local_callable_aliases(function)

    def ends_call(call) -> bool:
        if isinstance(call, ast.Call) and _exits_through(call, exit_aliases, callables):
            return True
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Name)):
            return False
        name = _resolve_alias(call.func.id, aliases)  # `fail = _unsupported; fail()` (#2361 review)
        if name in local:
            return _never_returns(_specialize(local[name], call), local, inner, callables, sequences)
        # a module-level alias (`fail = _unsupported` at module scope) stands for its originals (#2361 review)
        return any(original in local and _never_returns(local[original], local, inner, callables, sequences)
                   for original in (callables or {}).get(call.func.id, set()))

    def may_return(statements) -> bool:
        """A return is reachable in this block: before anything that raises on every path."""
        for statement in statements:
            # `return _unsupported()`, `if _unsupported():` raise before anything else of the statement runs
            if any(ends_call(call) for call in _header_calls(statement)):
                return False
            if isinstance(statement, ast.Return):
                return True
            if isinstance(statement, ast.If):
                known = truth(statement.test)
                branches = [statement.body] if known else [statement.orelse] if known is False else \
                    [statement.body, statement.orelse]
            elif isinstance(statement, (ast.For, ast.AsyncFor)):
                branches = [statement.orelse] if _empty_iterable(statement.iter) else [statement.body, statement.orelse]
            elif isinstance(statement, ast.While):
                branches = [statement.orelse] if truth(statement.test) is False else \
                    [statement.body, statement.orelse]
            elif isinstance(statement, (ast.With, ast.AsyncWith)):
                branches = [statement.body]
            elif isinstance(statement, ast.Try) or type(statement).__name__ == "TryStar":
                # a finally that raises on every path overrides any return in the body, handlers or else (#2361
                # review: `try: return` / `finally: raise …`)
                if _block_ends(statement.finalbody, truth=truth, sequences=visible, returns=False,
                               ends_call=ends_call) and not may_return(statement.finalbody):
                    branches = [statement.finalbody]
                else:
                    raised = _only_raise(statement.body)
                    if raised is not None:
                        # #2361 review: the body raises exactly this builtin exception, so the else never runs and
                        # only handlers that can catch it count
                        branches = [statement.body, statement.finalbody] + \
                            [h.body for h in statement.handlers if _handler_may_catch(h, raised)]
                    else:
                        branches = [statement.body, statement.orelse, statement.finalbody] + \
                            [handler.body for handler in statement.handlers]
            elif type(statement).__name__ == "Match":
                branches = [case.body for case in _reachable_cases(statement)]
            else:
                branches = []
            if any(may_return(branch) for branch in branches):
                return True
            if _must_end(statement, truth=truth, sequences=visible, returns=False, ends_call=ends_call):
                return False
        return False

    return not may_return(function.body) and \
        _block_ends(function.body, truth=truth, sequences=visible, returns=False, ends_call=ends_call)


def _runs_operation(function, helpers: dict, sequences: dict[str, ast.AST],
                    callables: dict[str, set[str]] | None = None, seen: frozenset = frozenset(),
                    bound: dict[str, int] | None = None, classes: frozenset = frozenset()) -> bool:
    """Positive evidence that the function runs an Alembic operation or SQL every time it completes (#2361 review).

    Only straight-line code counts: an operation called as a statement (or returned or assigned), inside `with` or
    `try`, in a branch whose test is constant or compares the dialect with "postgresql" (or in both branches of
    any other test), or in a loop over a non-empty literal. Operations behind anything else — a loop over an
    unknown or empty iterable, a loop's else, a short-circuit, a conditional expression, a comprehension, a lambda
    — do not count, and nothing after a statement that always leaves the block counts."""
    if _identity(function) in seen or _is_lazy(function):
        return False
    dialects = _dialect_names(function)
    inner = seen | {_identity(function)}
    aliases = _local_aliases(function)
    exit_aliases = _local_callable_aliases(function)
    # a parameter or any name bound in the function shadows the module tuple or helper of the same name (#2361
    # review: `_undo(tables)` called as `_undo(())`; `_undo = lambda: None; _undo()`)
    arguments = function.args
    local = {arg.arg for arg in arguments.posonlyargs + arguments.args + arguments.kwonlyargs}
    local |= {arg.arg for arg in (arguments.vararg, arguments.kwarg) if arg is not None}
    for node in ast.walk(function):
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            local.add(node.id)
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            local.update(node.names)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            local.update((alias.asname or alias.name).split(".")[0] for alias in node.names)
        elif isinstance(node, ast.arg):
            local.add(node.arg)
    visible = {name: value for name, value in sequences.items() if name not in local}
    scope = {**{name: helper for name, helper in helpers.items() if name not in local},
             **{node.name: node for node in function.body
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name not in local
                and not node.decorator_list}}

    def operation(call) -> bool:
        if not isinstance(call, ast.Call):
            return False
        if isinstance(call.func, ast.Attribute):
            return call.func.attr in ALEMBIC_OPERATIONS or _executes(call.func.attr)
        if isinstance(call.func, ast.Name):
            resolved = _resolve_alias(call.func.id, aliases)
            if resolved in scope:
                return _runs_operation(_specialize(scope[resolved], call), helpers, sequences, callables, inner, bound,
                                       classes)
            if call.func.id in local:
                return False  # rebound here: whatever it was imported or defined as no longer applies
            # #2361 review: a module-level name is evidence only when it is bound exactly once and everything it may
            # stand for is an operation (`undo = op.rename_table` then `undo = print` is not)
            if bound is None or bound.get(call.func.id, 0) != 1:
                return False
            names = (callables or {}).get(call.func.id) or {call.func.id}
            return all(name in ALEMBIC_OPERATIONS or _executes(name) for name in names)
        return False

    def ends_call(call) -> bool:
        """A call to a local helper that raises or exits on every path, directly or through another such helper,
        also through an alias (`fail = _unsupported; fail()`, #2361 review). A call to any other locally bound name
        (a parameter, a computed callable) may never return either, so no later rollback work counts after it."""
        if isinstance(call, ast.Call) and _exits_through(call, exit_aliases, callables):
            return True  # op.execute(sys.exit()) never reaches the operation
        # #2361 review: a module-level class or any other module-level object (instantiated, called, or a method
        # called through it, also through an alias such as `rollback = Rollback`) runs code this check does not
        # follow, which may never return: no later rollback work counts after it
        root = _root_name(call.func) if isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute) \
            else getattr(getattr(call, "func", None), "id", None)
        if isinstance(call, ast.Call) and root in classes and root not in local:
            return True
        if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Name)):
            return False
        resolved = _resolve_alias(call.func.id, aliases)
        if resolved in scope:
            return _never_returns(_specialize(scope[resolved], call), scope, callables=callables, sequences=sequences)
        originals = (callables or {}).get(call.func.id, set())
        if any(original in scope and _never_returns(scope[original], scope, callables=callables, sequences=sequences)
               for original in originals):
            return True
        return call.func.id in local

    def block(statements, loop: bool = False) -> bool:
        for statement in statements:
            # a statement whose test, iterable or value calls a helper that never returns runs nothing more
            if any(ends_call(call) for call in _header_calls(statement)):
                return False
            if isinstance(statement, (ast.Expr, ast.Return, ast.Assign, ast.AnnAssign, ast.AugAssign)) and \
                    operation(statement.value):
                return True
            # the enclosing loop context goes into nested branches: a break or continue there skips the loop body too
            # (#2361 review)
            if isinstance(statement, (ast.With, ast.AsyncWith)) and block(statement.body, loop):
                return True
            if isinstance(statement, ast.Try) or type(statement).__name__ == "TryStar":
                # #2361 review: an exception caught before the body's operation completes through its handler, so
                # every handler must do rollback work itself or always raise again
                def handler_ok(handler) -> bool:
                    truth = lambda test: _branch_truth(test, dialects)  # noqa: E731
                    raises_again = _block_ends(handler.body, truth=truth, returns=False, ends_call=ends_call) and \
                        not any(_returns_within(inner, truth, loop_exits=loop) for inner in handler.body)
                    return raises_again or block(handler.body, loop)
                if block(statement.finalbody, loop) or (
                        block(statement.body, loop) and all(handler_ok(h) for h in statement.handlers)):
                    return True
            if isinstance(statement, ast.If):
                truth = _branch_truth(statement.test, dialects)
                if truth is True and block(statement.body, loop) or truth is False and block(statement.orelse, loop) \
                        or truth is None and block(statement.body, loop) and block(statement.orelse, loop):
                    return True
            if isinstance(statement, (ast.For, ast.AsyncFor)) and _non_empty_iterable(statement.iter, visible) \
                    and block(statement.body, loop=True):
                return True
            # #2361 review: the evidence is for every completion, so a return reachable before any operation (`if skip:
            # return` in a helper called with skip=True) is a completion without rollback work
            if _returns_within(statement, lambda test: _branch_truth(test, dialects), loop_exits=loop):
                return False
            # a branch the production dialect takes ends the block too (#2361 review: `if dialect == "postgresql":
            # return` before the reverse rename)
            if _must_end(statement, truth=lambda test: _branch_truth(test, dialects), sequences=visible,
                         ends_call=ends_call):
                return False
        return False

    return block(function.body)


def _returns_within(statement, truth=_constant_truth, loop_exits: bool = False) -> bool:
    """A return statement can run inside this statement: in a branch that may be taken, before anything that ends
    that branch (nested functions, lambdas and classes return to someone else). With ``loop_exits`` a break or
    continue of the enclosing loop counts too: it skips the rest of that loop's body (#2361 review)."""
    if isinstance(statement, ast.Return):
        return True
    if loop_exits and isinstance(statement, (ast.Break, ast.Continue)):
        return True
    if isinstance(statement, ast.If):
        known = truth(statement.test)
        branches = [statement.body] if known else [statement.orelse] if known is False else \
            [statement.body, statement.orelse]
    elif isinstance(statement, (ast.For, ast.AsyncFor, ast.While)):
        # a nested loop's own break/continue stay inside it; its returns still leave the function
        empty = _empty_iterable(statement.iter) if isinstance(statement, (ast.For, ast.AsyncFor)) \
            else truth(statement.test) is False
        loops = [] if empty else [statement.body]
        return any(_branch_returns(branch, truth, False) for branch in loops) or \
            _branch_returns(statement.orelse, truth, loop_exits)
    elif isinstance(statement, (ast.With, ast.AsyncWith)):
        branches = [statement.body]
    elif isinstance(statement, ast.Try) or type(statement).__name__ == "TryStar":
        branches = [statement.body, statement.orelse, statement.finalbody, *(h.body for h in statement.handlers)]
    elif type(statement).__name__ == "Match":
        branches = [case.body for case in _reachable_cases(statement)]
    else:
        return False
    return any(_branch_returns(branch, truth, loop_exits) for branch in branches)


def _branch_returns(branch: list, truth, loop_exits: bool) -> bool:
    for inner in branch:
        if _returns_within(inner, truth, loop_exits):
            return True
        if _must_end(inner, truth=truth):
            return False
    return False


def _opaque_module_names(tree: ast.Module, callables: dict[str, set[str]]) -> frozenset:
    """Module-level names a call through which runs code the rollback check does not follow: classes, and names
    bound to anything but a literal or an Alembic/SQL operation alias (`rollback = Rollback`, `hooks = Hooks()`)."""
    names = {node.name for node in tree.body if isinstance(node, ast.ClassDef)}
    literal = (ast.Constant, ast.Tuple, ast.List, ast.Dict, ast.Set)
    for node in tree.body:
        if not isinstance(node, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
            continue
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        for target in targets:
            for name in (t.id for t in ast.walk(target) if isinstance(t, ast.Name)):
                originals = callables.get(name) or set()
                if originals and all(o in ALEMBIC_OPERATIONS or _executes(o) for o in originals):
                    continue  # an operation alias (`undo = op.rename_table`), judged by operation()
                if isinstance(node.value, literal):
                    continue
                names.add(name)
    return frozenset(names)


def _empty_iterable(node) -> bool:
    """A literal that iterates over nothing: (), [], {}, set(), "", b"", range(0) or range with constant bounds that
    give no values."""
    if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
        return not node.elts
    if isinstance(node, ast.Dict):
        return not node.keys
    if isinstance(node, ast.Constant):
        return isinstance(node.value, (str, bytes)) and not node.value
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords:
        if node.func.id in ("set", "list", "tuple", "dict", "frozenset") and not node.args:
            return True
        if node.func.id == "range" and node.args and all(isinstance(a, ast.Constant) and type(a.value) is int
                                                         for a in node.args):
            return len(range(*[a.value for a in node.args])) == 0 if len(node.args) <= 3 else False
    return False


def _breaks(statements: list) -> bool:
    """A break that leaves this loop: one outside every inner loop, function and class."""
    stack = list(statements)
    while stack:
        node = stack.pop()
        if isinstance(node, ast.Break):
            return True
        if isinstance(node, (ast.For, ast.AsyncFor, ast.While)):
            stack.extend(node.orelse)  # a break in an inner loop's else leaves this loop
            continue
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
            stack.extend(ast.iter_child_nodes(node))
    return False


def _evaluated_calls(expression) -> list:
    """The calls an expression always makes: not those behind a short-circuit, the untaken side of a conditional
    expression, a lambda or a comprehension's element (#2361 review: `return _unsupported()`, `x = 1 + _fail()`)."""
    calls, stack = [], [expression] if expression is not None else []
    while stack:
        node = stack.pop()
        if isinstance(node, ast.Call):
            calls.append(node)
        if isinstance(node, ast.BoolOp):
            # the first operand always runs; a later one runs when every operand before it is a constant that
            # does not decide the result (`True and _fail()`, #2361 review)
            for value in node.values:
                stack.append(value)
                if _constant_truth(value) is not isinstance(node.op, ast.And):
                    break
        elif isinstance(node, ast.IfExp):
            stack.append(node.test)
            known = _constant_truth(node.test)
            if known is not None:
                stack.append(node.body if known else node.orelse)
        elif isinstance(node, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
            stack.append(node.generators[0].iter)
        elif not isinstance(node, ast.Lambda):
            stack.extend(ast.iter_child_nodes(node))
    return calls


def _header_calls(statement) -> list:
    """The calls a statement always makes before anything else of it runs: its test, iterable, context managers,
    subject or value (#2361 review: `if _unsupported(): pass`)."""
    expressions: list = []
    if isinstance(statement, (ast.If, ast.While, ast.Assert)):
        expressions = [statement.test]
    elif isinstance(statement, (ast.For, ast.AsyncFor)):
        expressions = [statement.iter]
    elif isinstance(statement, (ast.With, ast.AsyncWith)):
        expressions = [item.context_expr for item in statement.items]
    elif type(statement).__name__ == "Match":
        expressions = [statement.subject]
        # #2361 review: the guard of the first case that can run is evaluated whenever its pattern matches for sure
        cases = _reachable_cases(statement)
        if cases and cases[0].guard is not None and _certain_match(cases[0].pattern, statement.subject):
            expressions.append(cases[0].guard)
    elif isinstance(statement, (ast.Expr, ast.Return, ast.Assign, ast.AnnAssign, ast.AugAssign)):
        expressions = [statement.value]
        # #2361 review: attribute and subscript targets evaluate their receiver and index (`_fail().value = 1`)
        targets = statement.targets if isinstance(statement, ast.Assign) else \
            [statement.target] if isinstance(statement, (ast.AnnAssign, ast.AugAssign)) else []
        expressions += [t for t in targets if not isinstance(t, ast.Name)]
    elif isinstance(statement, ast.Delete):
        expressions = [t for t in statement.targets if not isinstance(t, ast.Name)]
    elif isinstance(statement, ast.Raise):
        expressions = [statement.exc]
    elif isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
        # #2361 review: decorators, default values and annotations are evaluated when the def runs
        arguments = statement.args
        expressions = [*statement.decorator_list, *arguments.defaults,
                       *(d for d in arguments.kw_defaults if d is not None),
                       *(a.annotation for a in arguments.posonlyargs + arguments.args + arguments.kwonlyargs
                         + [arguments.vararg, arguments.kwarg] if a is not None and a.annotation is not None),
                       *([statement.returns] if statement.returns is not None else [])]
    elif isinstance(statement, ast.ClassDef):
        expressions = [*statement.decorator_list, *statement.bases, *(k.value for k in statement.keywords)]
    calls = [call for expression in expressions for call in _evaluated_calls(expression)]
    if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
        # #2361 review: `@_fail` calls _fail(function) when the definition runs; a bare decorator name or attribute
        # is that implicit call
        calls += [ast.Call(func=decorator, args=[], keywords=[]) for decorator in statement.decorator_list
                  if isinstance(decorator, (ast.Name, ast.Attribute))]
    return calls


def _only_raise(body: list) -> type | None:
    """The builtin exception class a try body certainly raises and nothing else: `raise RuntimeError(...)` after
    statements that cannot raise (pass, constant assignments). None when that cannot be shown."""
    import builtins
    for statement in body:
        if isinstance(statement, ast.Raise):
            exc = statement.exc.func if isinstance(statement.exc, ast.Call) else statement.exc
            if isinstance(exc, ast.Name) and isinstance(getattr(builtins, exc.id, None), type) \
                    and issubclass(getattr(builtins, exc.id), BaseException) and \
                    (not isinstance(statement.exc, ast.Call) or all(isinstance(a, ast.Constant)
                                                                    for a in statement.exc.args)):
                return getattr(builtins, exc.id)
            return None
        if isinstance(statement, ast.Pass):
            continue
        if isinstance(statement, ast.Assign) and isinstance(statement.value, ast.Constant) and \
                all(isinstance(t, ast.Name) for t in statement.targets):
            continue
        return None
    return None


def _handler_may_catch(handler, raised: type) -> bool:
    """The handler may catch ``raised``: a bare except, or a type that is not a builtin exception it is certainly
    unrelated to."""
    import builtins
    if handler.type is None:
        return True
    types = handler.type.elts if isinstance(handler.type, ast.Tuple) else [handler.type]
    for item in types:
        candidate = getattr(builtins, item.id, None) if isinstance(item, ast.Name) else None
        if not (isinstance(candidate, type) and issubclass(candidate, BaseException)):
            return True  # unknown type: it may catch anything
        if issubclass(raised, candidate):
            return True
    return False


NON_SUPPRESSING_MANAGERS = {"batch_alter_table", "nullcontext", "open"}


def _may_suppress(statement) -> bool:
    """Some context manager of the with statement may swallow an exception: any but known non-suppressing ones."""
    for item in statement.items:
        expr = item.context_expr
        name = expr.func.attr if isinstance(expr, ast.Call) and isinstance(expr.func, ast.Attribute) else \
            expr.func.id if isinstance(expr, ast.Call) and isinstance(expr.func, ast.Name) else None
        if name not in NON_SUPPRESSING_MANAGERS:
            return True
    return False


def _process_exit(call) -> str | None:
    """'hard' for os._exit()/os.abort() (the process ends, nothing can catch it), 'raise' for sys.exit()/exit()/quit()
    (SystemExit), None for any other call."""
    callee = call.func
    name = callee.id if isinstance(callee, ast.Name) else \
        f"{callee.value.id}.{callee.attr}" if isinstance(callee, ast.Attribute) and isinstance(callee.value, ast.Name) \
        else None
    return "hard" if name in ("os._exit", "os.abort") else "raise" if name in ("sys.exit", "exit", "quit") else None


def _must_end(statement, raises: bool = True, truth=_constant_truth, sequences: dict | None = None,
              loops: bool = True, returns: bool = True, ends_call=None) -> bool:
    """Nothing after this statement in its block ever runs: it returns, raises, breaks or continues on every path,
    or loops forever. Inside `with` a raise may be suppressed by the context manager, so it does not count there.
    `truth` decides branch tests (constants by default; the rollback check also knows the production dialect).
    `returns=False` asks whether the code leaves its caller too (a helper's return does not); `ends_call` says
    whether a call never returns (a helper that raises on every path, #2361 review)."""
    # a call the statement always makes first that never returns ends it, whatever the statement is
    if ends_call is not None and any(ends_call(call) for call in _header_calls(statement)):
        return raises
    if isinstance(statement, ast.Return):
        return returns
    if isinstance(statement, (ast.Break, ast.Continue)):
        return loops  # inside a loop body being checked for leaving the function, they only end the iteration
    if isinstance(statement, ast.Raise):
        return raises
    # `assert False` raises AssertionError (#2361 review); sys.exit()/exit()/quit() raise SystemExit; os._exit()
    # and os.abort() end the process and cannot be caught
    if isinstance(statement, ast.Assert):
        return raises and truth(statement.test) is False
    # a process exit anywhere the statement always evaluates (`sys.exit()`, `return sys.exit(...)`, #2361 review)
    exits = {_process_exit(call) for call in _header_calls(statement)}
    if "hard" in exits:
        return True
    if "raise" in exits:
        return raises
    rest = dict(truth=truth, sequences=sequences, loops=loops, returns=returns, ends_call=ends_call)
    if isinstance(statement, ast.If):
        known = truth(statement.test)
        if known is not None:
            return _block_ends(statement.body if known else statement.orelse, raises, **rest)
        return _block_ends(statement.body, raises, **rest) and _block_ends(statement.orelse, raises, **rest)
    if isinstance(statement, (ast.With, ast.AsyncWith)):
        # a raise inside `with` may be suppressed by the context manager, unless every manager is known not to
        # suppress (#2361 review: op.batch_alter_table re-raises)
        return _block_ends(statement.body, raises and not _may_suppress(statement), **rest)
    if isinstance(statement, ast.Try) or type(statement).__name__ == "TryStar":
        if _block_ends(statement.finalbody, raises, **rest):
            return True
        # normal completion runs the else block, so the body or the else must end; an exception the body raises
        # either propagates (ends) or reaches a handler, which must end as well (#2361 review)
        # a handler that cannot catch the only builtin exception the body raises never runs (#2361 review)
        raised = _only_raise(statement.body)
        handlers = [h for h in statement.handlers if raised is None or _handler_may_catch(h, raised)]
        return (_block_ends(statement.body, raises, **rest) or _block_ends(statement.orelse, raises, **rest)) and \
            all(_block_ends(handler.body, raises, **rest) for handler in handlers)
    if isinstance(statement, ast.While):
        # an endless loop, or one whose else (run whenever the loop finishes without break) ends (#2361 review)
        return not _breaks(statement.body) and (
            truth(statement.test) is True or _block_ends(statement.orelse, raises, **rest))
    if isinstance(statement, ast.ClassDef):
        return _block_ends(statement.body, raises, **rest)  # a class body runs when the class statement does
    if type(statement).__name__ == "Match":
        # #2361 review: a match ends when a case is certainly taken (an irrefutable pattern, or a literal equal to a
        # constant subject, with no guard) and every case up to it ends: an earlier case may be the one taken
        for case in _reachable_cases(statement):
            if not _block_ends(case.body, raises, **rest):
                return False
            if (case.guard is None or _constant_truth(case.guard) is True) and \
                    _certain_match(case.pattern, statement.subject):
                return True
        return False
    if isinstance(statement, (ast.For, ast.AsyncFor)):
        # a loop that runs at least once and whose body returns or raises on every path leaves the function
        # (#2361 review: `for _ in (1,): return`)
        if _non_empty_iterable(statement.iter, sequences or {}) and \
                _block_ends(statement.body, raises, truth=truth, sequences=sequences, loops=False, returns=returns,
                            ends_call=ends_call):
            return True
        # #2361 review: without a break the else runs whenever the loop finishes (`for _ in (): pass` /
        # `else: return`), so an ending else ends the loop
        return not _breaks(statement.body) and _block_ends(statement.orelse, raises, **rest)
    return False


def _pattern_equal(value, subject) -> bool:
    """A value pattern matches by equality, as Python does (`match 1: case 1.0` is taken, #2361 review)."""
    try:
        return bool(value == subject)
    except Exception:  # pragma: no cover - constants compare without raising
        return False


def _literal(node) -> ast.Constant | None:
    """A constant, or a signed numeric literal (`-1` is UnaryOp(USub, 1) in the AST, #2361 review)."""
    if isinstance(node, ast.Constant):
        return node
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)) and \
            isinstance(node.operand, ast.Constant) and type(node.operand.value) in (int, float, complex):
        value = node.operand.value
        return ast.Constant(value=-value if isinstance(node.op, ast.USub) else value)
    return None


def _certain_mismatch(pattern, subject) -> bool:
    """The subject is a constant the pattern can never match (`match 1: case 0`)."""
    subject = _literal(subject)
    if subject is None:
        return False
    name = type(pattern).__name__
    if name == "MatchValue" and _literal(pattern.value) is not None:
        return not _pattern_equal(_literal(pattern.value).value, subject.value)
    if name == "MatchSingleton":
        return pattern.value is not subject.value
    if name == "MatchOr":
        return all(_certain_mismatch(option, subject) for option in pattern.patterns)
    if name in ("MatchSequence", "MatchMapping", "MatchClass", "MatchStar"):
        return isinstance(subject.value, (int, float, complex, bool, type(None))) and name != "MatchClass"
    return False


def _reachable_cases(statement) -> list:
    """The cases of a match that may run (#2361 review): never one that cannot match a constant subject, and none
    after a case that is certainly taken."""
    cases = []
    for case in statement.cases:
        guard = True if case.guard is None else _constant_truth(case.guard)
        if guard is False or _certain_mismatch(case.pattern, statement.subject):
            continue  # a constant false guard never lets the case run (#2361 review)
        cases.append(case)
        if guard is True and _certain_match(case.pattern, statement.subject):
            break
    return cases


def _certain_match(pattern, subject) -> bool:
    """The pattern matches whatever the subject is (`case _`, `case x`), or the subject is a constant the pattern
    names exactly (`match 1: case 1`)."""
    name = type(pattern).__name__
    if name == "MatchAs":
        return pattern.pattern is None or _certain_match(pattern.pattern, subject)
    if name == "MatchOr":
        return any(_certain_match(option, subject) for option in pattern.patterns)
    subject = _literal(subject)
    if subject is not None:
        if name == "MatchValue" and _literal(pattern.value) is not None:
            return _pattern_equal(_literal(pattern.value).value, subject.value)
        if name == "MatchSingleton":
            return pattern.value is subject.value
    return False


def _block_ends(statements: list, raises: bool = True, truth=_constant_truth, sequences: dict | None = None,
                loops: bool = True, returns: bool = True, ends_call=None) -> bool:
    return any(_must_end(statement, raises, truth, sequences, loops, returns, ends_call) for statement in statements)


def _is_lazy(function) -> bool:
    """A generator or coroutine function: calling it returns an object and runs none of its body, and Alembic never
    consumes what downgrade() or a helper returns (#2361 review)."""
    if isinstance(function, ast.AsyncFunctionDef):
        return True
    # every statement counts here, unreachable ones too: one `yield` anywhere makes the whole function a generator
    stack = list(function.body)
    while stack:
        node = stack.pop()
        if isinstance(node, (ast.Yield, ast.YieldFrom, ast.Await)):
            return True
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
            stack.extend(ast.iter_child_nodes(node))
    return False


def _own_nodes(function):
    """The reachable nodes of a function's own body: every block stops at its first return/raise/break/continue,
    and nested function, lambda and class bodies are not entered (their definitions are yielded, so callers can
    resolve calls to them)."""
    stack = list(reversed(_live(function.body)))
    while stack:
        node = stack.pop()
        yield node
        # a generator expression is deferred like a lambda: building one runs none of its body (#2361 review)
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef, ast.GeneratorExp)):
            continue
        children: list = []
        # a branch behind a constant test never runs: `if False: op.rename_table(…)` reverses nothing; nor does the
        # body of a loop over a literal empty iterable (`for t in (): …`, #2361 review)
        known = _constant_truth(node.test) if isinstance(node, (ast.If, ast.While, ast.IfExp)) else None
        if isinstance(node, (ast.For, ast.AsyncFor)) and _empty_iterable(node.iter):
            known = False
        # expressions short-circuit too (#2361 review): `False and op.x()` and `op.x() if False else None` never call
        # op.x, and a comprehension over nothing (or with a constant false filter) never builds its element
        if isinstance(node, ast.BoolOp):
            for value in node.values:
                children.append(value)
                if _constant_truth(value) is isinstance(node.op, ast.Or):
                    break
            stack.extend(reversed(children))
            continue
        if isinstance(node, (ast.ListComp, ast.SetComp, ast.DictComp)) and any(
                _empty_iterable(generator.iter) or any(_constant_truth(test) is False for test in generator.ifs)
                for generator in node.generators):
            stack.extend(reversed(node.generators))
            continue
        for field, value in ast.iter_fields(node):
            if known is not None and (field == "body" and not known or field == "orelse" and known):
                continue
            if isinstance(value, list):
                if value and all(isinstance(item, ast.stmt) for item in value):
                    children.extend(_live(value))
                else:
                    children.extend(item for item in value if isinstance(item, ast.AST))
            elif isinstance(value, ast.AST):
                children.append(value)
        stack.extend(reversed(children))


def _always_raises(function, helpers: dict, seen: frozenset = frozenset()) -> bool:
    """A statement at the function's top level raises, directly or in a local helper that always raises."""
    if id(function) in seen or _is_lazy(function):
        return False  # calling a generator or coroutine function runs none of its body
    # #2361 review: functions defined in this body are helpers too, as in _does_nothing()
    scope = {**helpers, **{node.name: node for node in function.body
                           if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}}
    for statement in function.body:
        if isinstance(statement, ast.Raise):
            return True
        helper = _called_helper(statement, scope)
        if helper is not None and _always_raises(helper, scope, seen | {id(function)}):
            return True
    return False


def _reachable(start: ast.AST, helpers: dict, extra: tuple = (), classes: dict | None = None) -> list:
    """``start`` (and ``extra``) and every local helper they call or refer to, transitively: a helper passed as a
    callback (`sa.event.listen(metadata, "after_create", _rewrite)`), stored or wrapped runs when the framework calls
    it (#2361 review). A local class referred to brings every method it defines (`Rewriter.run(bind)`)."""
    seen: dict[int, ast.AST] = {id(start): start}
    queue = [start]
    for function in extra:
        if id(function) not in seen:
            seen[id(function)] = function
            queue.append(function)
    while queue:
        for node in ast.walk(queue.pop()):
            if not (isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)):
                continue
            targets = [helpers[node.id]] if node.id in helpers else list((classes or {}).get(node.id, []))
            for helper in targets:
                if id(helper) not in seen:
                    seen[id(helper)] = helper
                    queue.append(helper)
    return list(seen.values())


def _import_time_code(statements: list) -> list:
    """The statements that run when the module is imported: top-level code, class bodies (#2361 review: a
    registration inside `class Hooks:`), and the decorators, default values, annotations and class bases evaluated
    when a function or class is defined. Docstrings and imports are inert."""
    code: list = []
    for statement in statements:
        if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
            arguments = statement.args
            evaluated = list(statement.decorator_list) + list(arguments.defaults) + \
                [default for default in arguments.kw_defaults if default is not None]
            evaluated += [arg.annotation for arg in arguments.posonlyargs + arguments.args + arguments.kwonlyargs +
                          [arguments.vararg, arguments.kwarg] if arg is not None and arg.annotation is not None]
            if statement.returns is not None:
                evaluated.append(statement.returns)
            code += [ast.Expr(value=expression) for expression in evaluated]
        elif isinstance(statement, ast.ClassDef):
            evaluated = list(statement.decorator_list) + list(statement.bases) + \
                [keyword.value for keyword in statement.keywords]
            code += [ast.Expr(value=expression) for expression in evaluated]
            code += _import_time_code(statement.body)
        elif isinstance(statement, (ast.Import, ast.ImportFrom)):
            continue
        elif isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Constant):
            continue
        else:
            code.append(statement)
    return code


def _class_methods(tree: ast.Module) -> dict[str, list]:
    """Every module-level class and the functions defined anywhere in its body."""
    return {node.name: [item for item in ast.walk(node) if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef))]
            for node in tree.body if isinstance(node, ast.ClassDef)}


def revision_findings(source: str) -> list[str]:
    """Reasons why a revision cannot be undone by its downgrade; empty when it can."""
    try:
        tree = ast.parse(source)
    except SyntaxError as error:
        return [f"not parseable: {error.msg}"]
    findings = []
    downgrade = _function(tree, "downgrade")
    upgrade = _function(tree, "upgrade")
    # module names whose value the scan sees as whole SQL text: strings, text(...), tuples/lists of those, in
    # assignment order; a name built by interpolation, concatenation or a call is not inspectable (#2361 review)
    constants: set[str] = set()
    values: dict[str, list[str]] = {}
    rendered: list[str] = []  # complete texts of f-strings, scanned for destructive SQL below

    def forget(names) -> None:
        for name in names:
            constants.discard(name)
            values.pop(name, None)

    # One pass over the module in execution order (#2361 review): every rebinding is applied before any later
    # statement is evaluated, so a value rendered into SQL is always the one in force at that point.
    for node in tree.body:
        if any(isinstance(inner, ast.ImportFrom) and any(alias.name == "*" for alias in inner.names)
               for inner in ast.walk(node)):
            # a star import can rebind any name, also inside a module-level if/try/with (#2361 review)
            forget(list(constants))
            continue
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            forget([node.name])
            continue
        # a walrus anywhere in the statement rebinds its target before the statement's own binding
        forget(name for inner in ast.walk(node) if isinstance(inner, ast.NamedExpr)
               for name in _target_names(inner.target))
        if isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value is not None:
            targets = ([t for t in node.targets] if isinstance(node, ast.Assign) else [node.target])
            names = [t.id for t in targets if isinstance(t, ast.Name)]
            forget(name for t in targets if not isinstance(t, ast.Name) for name in _target_names(t))
            if names and _literal_sql(node.value) and _inspectable(node.value, constants, values=values,
                                                                   sink=rendered):
                options = _strings(node.value, values, {})
                constants.update(names)
                for name in names:
                    if options is not None:
                        values[name] = options
                    else:
                        values.pop(name, None)
            else:
                forget(names)
            continue
        if isinstance(node, (ast.AugAssign, ast.AnnAssign)):
            forget(_target_names(node.target))
            continue
        # loops, conditionals, with, try, imports, deletes, expressions: everything they bind
        rebound = set(_bindings(ast.Module(body=[node], type_ignores=[])))
        rebound.update(name for inner in ast.walk(node) if isinstance(inner, (ast.For, ast.AsyncFor))
                       for name in _target_names(inner.target))
        forget(rebound)
    for node in ast.walk(tree):
        if isinstance(node, (ast.Global, ast.Nonlocal)):
            for name in node.names:
                constants.discard(name)
                values.pop(name, None)
    # #2361 review: an object whose attribute or item is assigned or deleted anywhere (`SQL.text = …`,
    # `SQL[0] = …`, setattr(SQL, …)) no longer holds the text it was trusted with
    forget(_mutated_roots(tree))
    helpers = {node.name: node for node in tree.body
               if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name not in ("upgrade", "downgrade")}
    # every module a name may stand for; `worker = legacy_migrations` (anywhere, aliases of aliases too) adds to it.
    # The sets only grow over a finite set of modules, so the loop always ends (#2361 review).
    imported_modules: dict[str, set[str]] = _imported_modules(tree)
    callable_names = _callable_names(tree)
    changed = True
    while changed:
        changed = False
        for node in ast.walk(tree):
            if isinstance(node, ast.Assign) and isinstance(node.value, (ast.Name, ast.Attribute)):
                root = _root_name(node.value)
                if root in imported_modules:
                    # an attribute of a module (legacy.worker) is no known safe module
                    modules = imported_modules[root] if isinstance(node.value, ast.Name) else {"<attribute of a module>"}
                    for target in node.targets:
                        for name in _target_names(target):
                            known = imported_modules.setdefault(name, set())
                            if not modules <= known:
                                known |= modules
                                changed = True
    # #2361 review: a decorator may replace the function Alembic calls (a wrapper that never calls the body), and a
    # second binding of the name replaces it outright; then the body read here is not the code that runs
    counts = _binding_counts(tree)
    replaced = {name for name, function in (("upgrade", upgrade), ("downgrade", downgrade)) if function is not None
                and (function.decorator_list or counts is None or counts.get(name, 0) != 1)}
    for name in sorted(replaced):
        findings.append(f"{name}() is decorated or rebound: the code that runs cannot be inspected")
    # #2361 review: a downgrade that delegates to a helper which does nothing or always raises does not work either
    if downgrade is None:
        findings.append("no downgrade()")
    elif "downgrade" in replaced:
        pass  # already reported: no evidence from a body that may not run
    elif _always_raises(downgrade, helpers) or _never_returns(downgrade, _bound_once(helpers, tree),
                                                              callables=callable_names,
                                                              sequences=_module_sequences(tree)):
        findings.append("downgrade() raises")
    elif not _runs_operation(downgrade, _bound_once(helpers, tree), _module_sequences(tree), callable_names,
                             bound=_binding_counts(tree),
                             classes=_opaque_module_names(tree, callable_names)) and not (
            upgrade is not None and _does_nothing(upgrade, helpers, callables=callable_names)):
        findings.append("downgrade() does nothing")  # a merge revision does nothing both ways
    # #2361 review: downgrade() code that calls a module-level object (a class, an instance, an alias) or an untrusted
    # imported module runs code this check does not read; it may raise after the rollback work, which the failing
    # transaction then undoes. Its reversibility cannot be established.
    if downgrade is not None and "downgrade" not in replaced:
        opaque = _opaque_module_names(tree, callable_names)
        imported = _imported_modules(tree)
        uninspected = set()
        for function in _reachable(downgrade, helpers):
            # #2361 review: a callable received as a parameter (`_undo(finish)` then `finish()`) is unresolved
            parameters = {a.arg for a in function.args.posonlyargs + function.args.args + function.args.kwonlyargs
                          + [function.args.vararg, function.args.kwarg] if a is not None} \
                if isinstance(function, (ast.FunctionDef, ast.AsyncFunctionDef)) else set()
            for node in ast.walk(function):
                if not isinstance(node, ast.Call):
                    continue
                root = _root_name(node.func) if isinstance(node.func, ast.Attribute) else getattr(node.func, "id", None)
                if root in opaque or root in parameters or (root in imported and not imported[root] <= SAFE_MODULES):
                    uninspected.add(root)
        for name in sorted(uninspected):
            findings.append(f"downgrade() calls code that cannot be inspected: {name}")
    # a helper registered by a decorator (`@event.listens_for(…)`) or by module code (`sa.event.listen(metadata,
    # "after_create", _rewrite)` at module scope, a class attribute) runs when the framework fires the event during
    # the upgrade: it is inspected with upgrade(), even when downgrade() refers to it too (unregistering it there
    # does not undo what it did, #2361 review)
    module_code = [node for statement in tree.body
                   for node in ([statement] if not isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef))
                                else statement.decorator_list)]
    referenced = {node.id for code in module_code for node in ast.walk(code)
                  if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load)}
    registered = tuple(helper for name, helper in helpers.items() if helper.decorator_list or name in referenced)
    # local classes: referring to one (calling a method, instantiating it, registering it) brings all its methods; a
    # decorated class, or one module code refers to, is registered like a helper
    classes = _class_methods(tree)
    registered += tuple(method for node in tree.body if isinstance(node, ast.ClassDef)
                        and (node.decorator_list or node.name in referenced) for method in classes[node.name])
    # module code runs when Alembic imports the revision, right before upgrade(): it is inspected as upgrade-side
    # code (#2361 review: `sa.event.listen(metadata, "after_create", rewrite)` at module scope with an imported
    # rewrite); docstrings and imports are inert
    module_body = _import_time_code(tree.body)
    if module_body:
        module_function = ast.FunctionDef(
            name="<module>", args=ast.arguments(posonlyargs=[], args=[], vararg=None, kwonlyargs=[], kw_defaults=[],
                                                kwarg=None, defaults=[]),
            body=module_body, decorator_list=[], returns=None)
        if "type_params" in ast.FunctionDef._fields:  # Python 3.12+
            module_function.type_params = []
        registered += (module_function,)
    if upgrade is None:
        findings.append("no upgrade()")
    else:
        # #2361 review: an operation moved into a local helper still runs on upgrade; follow the helpers that
        # upgrade() reaches, and flag calls to names that are neither local helpers nor known-safe callables
        for function in _reachable(upgrade, helpers, registered, classes):
            loops = _loop_bindings(function)
            local_constants, local_values = _local_bindings(function, constants, values, loops, rendered)
            called = {id(node.func) for node in ast.walk(function) if isinstance(node, ast.Call)}
            for node in ast.walk(function):
                # #2361 review: an imported callable passed rather than called (`sa.event.listen(metadata,
                # "after_create", rewrite)`, a stored reference) runs code this scan cannot read when the framework
                # calls it; anything taken from an untrusted module that is not called here counts the same way
                if id(node) not in called and isinstance(node, (ast.Name, ast.Attribute)) and \
                        isinstance(node.ctx, ast.Load):
                    root = node.id if isinstance(node, ast.Name) else _root_name(node)
                    if root in imported_modules and not imported_modules[root] <= SAFE_MODULES and (
                            isinstance(node, ast.Attribute) or root == node.id):
                        label = root if isinstance(node, ast.Name) else f"{root}.{node.attr}"
                        findings.append(f"upgrade() passes an imported callable that cannot be inspected: {label}")
                # #2361 review: a function reached through an imported module (`legacy.backfill(bind)`) runs code
                # this scan cannot read, unless the module is one of the known operation or utility modules
                if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                        and _root_name(node.func) in imported_modules
                        # no exemption by operation name: `legacy.alter_column(...)` is still the legacy module
                        # (#2361 review)
                        and not imported_modules[_root_name(node.func)] <= SAFE_MODULES):
                    findings.append(f"upgrade() calls an imported helper that cannot be inspected: "
                                    f"{_root_name(node.func)}.{node.func.attr}")
                # #2361 review: expressions the database evaluates for existing rows, given as Alembic/SQLAlchemy
                # arguments (server_default=, CheckConstraint("…"), Computed("…"), postgresql_where=, …)
                if isinstance(node, ast.Call):
                    for expression in _expression_arguments(node, callable_names):
                        texts = _complete_literals([expression]) or _rendered_expression(expression, local_values,
                                                                                         loops)
                        if not texts and not _plain_expression(expression):
                            findings.append("upgrade() passes a database expression that cannot be inspected")
                        for text in texts:
                            unknown = next((m.group(2) for m in SQL_CALL.finditer(text)
                                            if not _known_function(m.group(2))), None)
                            if unknown:
                                findings.append(f"upgrade() evaluates a function that cannot be inspected: {unknown}")
                # #2361 review: a call whose target is computed (getattr(op, "execute")(…), ops["x"](…), a lambda or a
                # call's result) cannot be resolved, so its effect cannot be inspected
                if isinstance(node, ast.Call) and not isinstance(node.func, (ast.Name, ast.Attribute)):
                    findings.append("upgrade() makes an indirect call that cannot be inspected")
                if isinstance(node, ast.Attribute) and node.attr == "callproc":
                    findings.append("upgrade() calls a stored procedure that cannot be inspected")
                if ((isinstance(node, ast.Name) and node.id in ORM_NAMES)
                        or (isinstance(node, ast.Attribute) and ORM_ATTRIBUTES.match(node.attr))):
                    findings.append("upgrade() writes through an ORM session that cannot be inspected")
                # #2361 review: a column type change can rewrite or truncate every stored value
                # the called name, whether written op.drop_table(...) or drop_table(...) after
                # `from alembic.op import drop_table` (#2361 review): every operation check applies to both
                callee = (node.func.attr if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                          else node.func.id if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) else None)
                # an alias stands for every original it may name: `from alembic.op import drop_table as discard`,
                # `discard = op.drop_table` (#2361 review)
                callees = {callee} | callable_names.get(callee, set()) if isinstance(node, ast.Call) and \
                    isinstance(node.func, ast.Name) else ({callee} if callee else set())
                if ("alter_column" in callees
                        and any(k.arg in ("type_", "postgresql_using") or k.arg is None for k in node.keywords)):
                    findings.append("upgrade() changes a column type (values may be rewritten)")
                if isinstance(node, ast.Attribute) and (node.attr in DESTRUCTIVE_OPS or (
                        DESTRUCTIVE_VERB.search(_snake(node.attr)) and _snake(node.attr) not in SCHEMA_ONLY_DROPS)):
                    findings.append(f"upgrade() calls {node.attr}")
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                    for name in sorted(callees):
                        if name in DESTRUCTIVE_OPS or (DESTRUCTIVE_VERB.search(_snake(name))
                                                       and _snake(name) not in SCHEMA_ONLY_DROPS):
                            findings.append(f"upgrade() calls {name}")
                # #2361 review: a sa.DDL(...) object runs its SQL when an event fires it (`sa.event.listen(metadata,
                # "after_create", sa.DDL(...))`), so its statement is inspected like an execute() argument. Only on
                # the upgrade side: constructing one is not rollback work.
                executes = any(_executes(name) for name in callees) or "DDL" in callees
                if (executes and not all(_inspectable(sql, local_constants, loops, local_values, rendered)
                                         for sql in _sql_arguments(node))):
                    findings.append("upgrade() executes an expression that cannot be inspected")
                if executes:
                    rendered.extend(_complete_literals(_sql_arguments(node)))
                # #2361 review: an imported name is judged by where it comes from, before any safe-name exemption
                # (`from legacy import backfill as text` is not sqlalchemy's text)
                untrusted_import = (isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                                    and node.func.id in imported_modules
                                    and not imported_modules[node.func.id] <= SAFE_MODULES)
                if untrusted_import or (
                        isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                        and node.func.id not in helpers and node.func.id not in SAFE_CALLS
                        and node.func.id not in imported_modules
                        and not node.func.id.endswith(("Error", "Exception"))):
                    findings.append(f"upgrade() calls an uninspected helper: {node.func.id}")
    # SQL text anywhere except in downgrade() and in helpers only downgrade() reaches: module constants are
    # often executed by upgrade()
    upgrade_side = {id(function) for function in _reachable(upgrade, helpers, registered, classes)} if upgrade else set()
    downgrade_only = [function for function in (_reachable(downgrade, helpers) if downgrade else [])
                      if id(function) not in upgrade_side]
    skip = {id(node) for function in downgrade_only for node in ast.walk(function)}
    for node in ast.walk(tree):
        if id(node) in skip or not (isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes))):
            continue
        hit = _destructive(_as_text(node.value))
        if hit:
            findings.append(f"destructive SQL outside downgrade(): {hit}")
    for text in rendered:  # complete SQL: rendered f-strings and literal execute() arguments
        hit = _destructive(text, complete=True)
        if hit:
            findings.append(f"destructive SQL outside downgrade(): {hit}")
    return sorted(set(findings))


def classify(changes: list[tuple[str, str]], read, component: str = "all",
             backend_changed: bool = False) -> dict:
    """``changes`` are (status, path) with status A, M or D; ``read(path)`` returns the target text or None.
    ``backend_changed`` says the backend or agent changed after the deployed backend source (frontend releases)."""
    if component not in COMPONENTS:
        raise ValueError(f"unknown component: {component}")
    met = {"no-runtime"} if changes else set()
    counts: dict[str, int] = {}
    unclassified, revisions, not_shipped = [], [], 0
    for status, path in changes:
        category, ships_in = path_rule(path)
        if category is None:
            unclassified.append(path)  # fail closed in every mode: it may be part of any artifact
            category = "critical-infra"
        elif component != "all" and ships_in is not None and component not in ships_in:
            not_shipped += 1
            continue
        counts[category] = counts.get(category, 0) + 1
        met.add(category)
        if path.startswith(REVISIONS) and path.endswith(".py") and not path.endswith("__init__.py"):
            if status == "D":
                findings = ["revision removed from history"]
            else:
                text = read(path)
                findings = ["target text unreadable"] if text is None else revision_findings(text)
            revisions.append({"path": path, "status": status, "reversible": not findings, "findings": findings})
            if findings:
                met.add("irreversible-data")
    category = max(met, key=ORDER.index) if met else "no-runtime"
    needed: list[str] = []

    def collect(name: str) -> None:
        for parent in REQUIRES[name]:
            collect(parent)
        if name not in needed:
            needed.append(name)

    for name in sorted(met, key=ORDER.index):
        collect(name)
    gates = [{"category": name, "gate": gate} for name in needed for gate in GATES[name]]
    if component == "frontend" and backend_changed:
        gates.append({"category": "frontend", "gate": FRONTEND_FOLLOWS_BACKEND})
    return {"component": component, "category": category, "categories": sorted(met, key=ORDER.index),
            "paths": counts, "not_shipped_in_component": not_shipped, "unclassified": sorted(unclassified),
            "revisions": revisions, "gates": gates}


FRONTEND_FOLLOWS_BACKEND = ("compatibility: the backend changed after the deployed backend source; release the "
                            "backend first, or show that this frontend works against the deployed backend (its "
                            "missing endpoints appear as unavailable, never as errors or as empty data)")


def backend_changed_since(repo: Path, deployed: str, head: str) -> bool:
    return any(path_rule(path)[1] and path_rule(path)[1] & {"backend", "agent"}
               for _, path in git_changes(repo, deployed, head))


def git_changes(repo: Path, base: str, head: str) -> list[tuple[str, str]]:
    out = subprocess.run(["git", "-C", str(repo), "diff", "--name-status", "--no-renames", f"{base}..{head}"],
                         capture_output=True, text=True, check=True, timeout=120).stdout
    changes = []
    for line in out.splitlines():
        status, _, path = line.partition("\t")
        changes.append((status[:1], path))
    return changes


def git_reader(repo: Path, head: str):
    def read(path: str) -> str | None:
        result = subprocess.run(["git", "-C", str(repo), "show", f"{head}:{path}"], capture_output=True, text=True,
                                check=False, timeout=60)
        return result.stdout if result.returncode == 0 else None
    return read


def file_reader(repo: Path):
    def read(path: str) -> str | None:
        try:
            return (repo / path).read_text(encoding="utf-8")
        except OSError:
            return None
    return read


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--repo", type=Path, default=Path("."))
    parser.add_argument("--from", dest="base")
    parser.add_argument("--to", dest="head")
    parser.add_argument("--paths", nargs="+")
    parser.add_argument("--component", choices=COMPONENTS, default="all",
                        help="the artifact this release deploys; «all» counts host tools and units too")
    parser.add_argument("--backend-deployed", help="frontend releases: the backend source running on the Pi")
    parser.add_argument("--backup-gate", choices=sorted(BACKUP_GATE), default="backup-lite",
                        help="backup-lite since the ADR 0014 transition was recorded on 2026-12-13; dr-1428 for the "
                             "previous gate")
    args = parser.parse_args(argv)
    if args.paths and (args.base or args.head):
        parser.error("use either --paths or --from/--to")
    if args.backend_deployed and not (args.component == "frontend" and args.head):
        parser.error("--backend-deployed applies to --component frontend with --to")
    if args.paths:
        report = classify([("M", path) for path in args.paths], file_reader(args.repo), args.component)
    elif args.base and args.head:
        changed = bool(args.backend_deployed) and backend_changed_since(args.repo, args.backend_deployed, args.head)
        report = classify(git_changes(args.repo, args.base, args.head), git_reader(args.repo, args.head),
                          args.component, changed)
        report.update({"from": args.base, "to": args.head})
    else:
        parser.error("give --from and --to, or --paths")
    if any(gate["gate"].startswith("verified backup") for gate in report["gates"]):
        report["backup_gate"] = {"source": args.backup_gate, "meaning": BACKUP_GATE[args.backup_gate]}
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
