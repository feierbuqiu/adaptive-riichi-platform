import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { errorBody, cookie, adminCookie, clearCookie } = require("../src/http.js");
const { clientIp } = require("../src/net.js");

test("error envelope carries error, code, and requestId, and allows extra fields", () => {
  assert.deepEqual(
    errorBody({ id: "req_abc" }, "UNAUTHENTICATED", "会话已失效"),
    { error: "会话已失效", code: "UNAUTHENTICATED", requestId: "req_abc" },
  );
  const withExtra = errorBody({ id: "req_x" }, "RATE_LIMITED", "慢一点", { retryAfterSeconds: 5 });
  assert.equal(withExtra.retryAfterSeconds, 5);
  assert.equal(errorBody(null, "C", "m").requestId, undefined);
});

test("cookie helpers set HttpOnly, SameSite, and Secure on request", () => {
  assert.match(cookie("identity", "v", { secure: true, maxAge: 60 }), /^identity=v; Path=\/; HttpOnly; SameSite=Lax; Secure; Max-Age=60$/);
  assert.match(adminCookie("s", "v", { secure: true }), /; HttpOnly; SameSite=Strict; Secure$/);
  assert.match(clearCookie("x", true), /^x=; Path=\/; HttpOnly; SameSite=Strict; Max-Age=0/);
});

test("the proxy example never lets a visitor say where he is: the address headers the app believes are replaced", () => {
  const read = (name) => fs.readFileSync(new URL(`../../deploy/${name}`, import.meta.url), "utf8"), proxy = /reverse_proxy app:3000 \{([^}]*\{[^}]*\})*[^}]*\}/.exec(read("Caddyfile.example"))[0].replace(/^\s*#.*$/gm, "");
  assert.match(proxy, /header_up -CF-Connecting-IP\s/); assert.match(proxy, /header_up X-Real-IP \{client_ip\}\s/);
  assert.doesNotMatch(read("docker-compose.example.yml"), /^\s+- "3000:/m); // and there is no way around it
  // what the app makes of a request once the proxy is through with it, whatever the visitor had sent
  const through = (sent, seen) => { const { "cf-connecting-ip": _, "x-real-ip": __, "x-forwarded-for": ___, ...rest } = sent; return clientIp({ headers: { ...rest, "x-real-ip": seen, "x-forwarded-for": seen }, socket: {} }); };
  assert.deepEqual(["cf-connecting-ip", "x-real-ip", "x-forwarded-for"].map((name) => through({ [name]: "10.9.9.9" }, "192.0.2.7")), ["192.0.2.7", "192.0.2.7", "192.0.2.7"]);
});
