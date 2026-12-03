#!/usr/bin/env python3
"""Tailscale Serve snapshot checks for the DCC owner package (#2082). Reads JSON files only; never calls tailscale.

  validate SNAP                      exit 0 if SNAP is a JSON object
  has SNAP PORT                      exit 0 if PORT is served (TCP or Web)
  added BEFORE AFTER PORT OUT        exit 0 if AFTER = BEFORE + exactly the PORT route; writes that route to OUT
  ours SNAP MARKER PORT              exit 0 if the PORT route in SNAP equals the one recorded in MARKER
  removed BEFORE AFTER PORT          exit 0 if AFTER = BEFORE without the PORT route
  intended SNAP PORT TARGET          exit 0 if the PORT route is an HTTPS proxy of "/" (and any other path) to TARGET
  summary SNAP                       one line: served ports and Funnel entry count
"""
import json
import sys

OTHER = ("AllowFunnel", "Services", "Foreground")


def load(path):
    with open(path, encoding="utf-8") as handle:
        value = json.load(handle)
    if not isinstance(value, dict):
        raise ValueError("not an object")
    for section in ("TCP", "Web") + OTHER:
        if value.get(section) is not None and not isinstance(value[section], dict):
            raise ValueError(section)
    return value


def section(snapshot, name):
    return snapshot.get(name) or {}


def route(snapshot, port):
    """The entries that belong to PORT: TCP[port] and Web keys '<host>:<port>'."""
    return {"TCP": {k: v for k, v in section(snapshot, "TCP").items() if k == port},
            "Web": {k: v for k, v in section(snapshot, "Web").items() if k.endswith(":" + port)}}


def without(snapshot, port):
    return {name: {k: v for k, v in section(snapshot, name).items() if not (k == port or k.endswith(":" + port))}
            for name in ("TCP", "Web")}


def has(snapshot, port):
    own = route(snapshot, port)
    return bool(own["TCP"] or own["Web"])


def others_equal(a, b):
    return all(section(a, name) == section(b, name) for name in OTHER)


def main(argv):
    command, args = argv[1], argv[2:]
    try:
        if command == "validate":
            load(args[0])
            return 0
        if command == "has":
            return 0 if has(load(args[0]), args[1]) else 1
        if command == "summary":
            snap = load(args[0])
            print("serve ports:", sorted(section(snap, "TCP")), "| funnel entries:", len(section(snap, "AllowFunnel")))
            return 0
        if command == "added":
            before, after, port, out = load(args[0]), load(args[1]), args[2], args[3]
            own = route(after, port)
            ok = (not has(before, port) and len(own["TCP"]) == 1 and len(own["Web"]) == 1
                  and without(after, port) == without(before, port) and others_equal(before, after)
                  and not any(k == port or k.endswith(":" + port) for k in section(after, "AllowFunnel")))
            if ok:
                with open(out, "w", encoding="utf-8") as handle:
                    json.dump(own, handle, sort_keys=True)
            return 0 if ok else 1
        if command == "ours":
            snap, port = load(args[0]), args[2]
            with open(args[1], encoding="utf-8") as handle:
                marker = json.load(handle)
            return 0 if route(snap, port) == marker and has(snap, port) else 1
        if command == "intended":
            snap, port, target = load(args[0]), args[1], args[2]
            own = route(snap, port)
            if list(own["TCP"].values()) != [{"HTTPS": True}] or len(own["Web"]) != 1:
                return 1
            handlers = (next(iter(own["Web"].values())) or {}).get("Handlers") or {}
            ok = "/" in handlers and all(isinstance(h, dict) and set(h) == {"Proxy"} and h["Proxy"] == target
                                         for h in handlers.values())   # the dashboard and its API live at /
            return 0 if ok else 1
        if command == "removed":
            before, after, port = load(args[0]), load(args[1]), args[2]
            ok = not has(after, port) and without(after, port) == without(before, port) and others_equal(before, after)
            return 0 if ok else 1
    except (OSError, ValueError, IndexError, KeyError):
        return 2
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
