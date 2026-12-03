# DCC-04A — Private mobile access

Issue #2061. Source-only preflight; no network changes or live listener installation. Dependencies for activation: #2047, #2049, #2052, their integrated runtime acceptance, and a separately authorized private-access change.

## Architecture

Use Tailscale Serve for an owner-only HTTPS endpoint, never Funnel. The candidate external port is 9443; the existing DCC application remains on loopback port 8765. Preserve the currently deployed production routes, including 443, 8443 and 8444. Neither candidate port is reserved or proven free. Keep the existing monitoring URL and the SSH fallback unchanged.

References: [Serve CLI](https://tailscale.com/docs/reference/tailscale-cli/serve), [Serve identity and local trust boundary](https://tailscale.com/docs/features/tailscale-serve), [access grants](https://tailscale.com/docs/features/access-control/grants). The Serve status JSON is not a complete inventory of Services; inspect the installed version and the full Services inventory as well.

## Offline diagnostic

```bash
python3 -I -B docs/operations/dev-session/control-center/mobile_preflight.py --self-test
python3 -m py_compile docs/operations/dev-session/control-center/mobile_preflight.py
```

From an authorized local context only, the read-only status command can supply a snapshot:

```bash
tailscale serve status --json | python3 -I -B docs/operations/dev-session/control-center/mobile_preflight.py
```

The parser reads at most 64 KiB plus one byte. It checks known TCP, Web and AllowFunnel keys for the candidate port. Unknown top-level fields, malformed maps and nonempty Foreground or Services inventories prevent a no-collision result unless a collision is already observed. It emits no raw routes or hostnames. A no-collision result refers only to the supplied snapshot, not live port availability, current policy or an activation decision. Do not treat an empty snapshot as proof of complete inventory.

## Activation gates for DCC-04B

1. Verify authorization and existing device/resource limits. Record the installed Serve version, all current Serve/Funnel/Services routes and actual host listeners without exporting private configuration. Compare snapshots immediately before and after a scoped change. Do not run reset or modify any existing production route.
2. Confirm a dedicated private endpoint and a least-privilege owner-only access rule. A broad existing grant can defeat an added narrow grant: verify effective access, including an unauthorized tailnet member. Never use Funnel for DCC. No policy change is made by this work package.
3. Resolve the current dashboard loopback Host guard against the actual reverse proxy Host header. Do not disable host validation. Define a trust boundary for local requests; identity headers alone are not sufficient if arbitrary local clients can reach and spoof them. Require independent authorization or an adequately isolated proxy/backend boundary.
4. Verify owner access, denial for unauthorized and non-tailnet clients, rejection of forged headers and unexpected Hosts, and no unintended access to JSON routes. Test Safari on iPhone over Wi-Fi and cellular with Tailscale enabled. Test offline behavior and ensure the public monitoring URL remains unchanged.
5. Document and verify a rollback limited to the newly installed endpoint; no global reset, no changes to other endpoints or to Claude/tmux. Capture actual evidence before describing mobile access as ready.

## Evidence and checkpoint

Local isolated execution: five unit tests passed; Python compilation passed; a synthetic snapshot reported no collision while authorization, owner access and listener verification remained false. Tested blob `363be92b87f2ee56337fa3659b117fcf16c0777a` matches GitHub. Live Tailscale configuration, port availability, ACLs and iPhone access remain unverified. Exact-head CI pending. No real-device actions or production changes performed.

DCC-01/02A/03A have green historical exact-head runs but require synchronization with moving main. Coordinate merging and integration before opening more runtime changes. This independent source checkpoint is stored here and in #2061; shared pilot state is not overwritten.
