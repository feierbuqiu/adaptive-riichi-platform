// The whole site on this computer, with the sample questions: npm run demo, then open http://localhost:3000
// Only this computer can reach it. Everything it writes is in app/data/demo; delete that folder to begin again.

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "./build-arena-bank.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url)), data = path.join(root, "app", "data", "demo"), port = process.env.PORT || "3000";
build(path.join(root, "examples", "arena-sample"), path.join(data, "bank"));
Object.assign(process.env, {
  PORT: port, HOST: "127.0.0.1", DB_PATH: path.join(data, "app.sqlite"), SOURCE_ROOT: root,
  PRACTICE_BANK_ROOT: path.join(root, "examples", "practice-bank"), ARENA_BANK_ROOT: path.join(data, "bank"),
  ADMIN_PASSWORD_LOGIN: "true",
});
createRequire(import.meta.url)("../src/server.js");
console.log(`\n  Site:  http://localhost:${port}\n  Admin: http://localhost:${port}/admin (the development account in app/README.md)\n`);
