import { connect } from "node:net";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function result(status: number, body: unknown = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

// Unix socket owned by the dashboard service user. The bridge rechecks each
// bearer against the local identity service and accepts a fixed action schema.
async function handle(request: Request, write: boolean) {
  const h = request.headers;
  const org = h.get("x-organization-id"),
    auth = h.get("authorization");
  if (!auth?.startsWith("Bearer ") || auth.length > 8192 || !org || !/^[0-9a-f-]{36}$/i.test(org))
    return result(401);
  if (h.get("sec-fetch-site") && h.get("sec-fetch-site") !== "same-origin") return result(403);
  let action: unknown = null;
  if (write) {
    if (h.get("content-type") !== "application/json" || h.get("x-door-action") !== "1") return result(415);
    const length = Number(h.get("content-length"));
    if (!Number.isInteger(length) || length < 1 || length > 2048) return result(413);
    try {
      action = await request.json();
    } catch {
      return result(400);
    }
    if (!action || typeof action !== "object" || Array.isArray(action)) return result(400);
  }
  const uid = process.getuid?.();
  if (!uid) return result(503);
  return new Promise<Response>((resolve) => {
    let raw = "";
    const sock = connect({ path: `/run/user/${uid}/nexolab-dooropen.sock` });
    const finish = (res: Response) => {
      sock.destroy();
      resolve(res);
    };
    sock.setTimeout(5000, () => finish(result(504)));
    sock.on("error", () => finish(result(503)));
    sock.on("connect", () => sock.write(JSON.stringify({ org, auth, action }) + "\n"));
    sock.setEncoding("utf8");
    sock.on("data", (s: string) => {
      raw += s;
      if (raw.length > 16384) finish(result(502));
    });
    sock.on("end", () => {
      try {
        const { code, body } = JSON.parse(raw);
        if (![200, 202, 400, 401, 403, 409, 422, 503].includes(code)) return finish(result(502));
        finish(result(code, body));
      } catch {
        finish(result(502));
      }
    });
  });
}
export function GET(request: Request) {
  return handle(request, false);
}
export function POST(request: Request) {
  return handle(request, true);
}
