#!/usr/bin/env node
/**
 * openclaw-msteams-jwt-fix — patcher
 *
 * Repairs the JWT validation regression in the OpenClaw msteams plugin
 * bundled with openclaw@2026.4.26 (which ships @openclaw/msteams@2026.4.25).
 *
 * The compiled bundle destructures `jsonwebtoken`'s dynamic ESM import as
 * `[jwt, ...]`, but jsonwebtoken is CommonJS — `jwt.verify` is only on
 * `.default` in that namespace shape. The fix wraps it with `.default ?? jwt`.
 *
 * See: https://github.com/openclaw/openclaw/issues/73754
 *      https://github.com/mroboff/openclaw-msteams-jwt-fix
 */

const fs = require("node:fs");
const path = require("node:path");

const BROKEN_PATTERN =
  /botFrameworkJwtDepsPromise \?\?= Promise\.all\(\[import\("jsonwebtoken"\), import\("jwks-rsa"\)\]\)\.then\(\(\[jwt, \{ JwksClient \}\]\) => \(\{[\s\n]*jwt,[\s\n]*JwksClient[\s\n]*\}\)\);/;

const FIXED_REPLACEMENT =
  'botFrameworkJwtDepsPromise ??= Promise.all([import("jsonwebtoken"), import("jwks-rsa")]).then(([jwtMod, { JwksClient }]) => ({\n\t\t// Patched by openclaw-msteams-jwt-fix: unwrap CJS default export so jwt.verify is callable.\n\t\t// See https://github.com/mroboff/openclaw-msteams-jwt-fix\n\t\tjwt: jwtMod.default ?? jwtMod,\n\t\tJwksClient\n\t}));';

const ALREADY_FIXED_MARKER = /jwtMod\.default \?\? jwtMod/;

function die(msg, code = 1) {
  console.error(`[patch] ${msg}`);
  process.exit(code);
}

function info(msg) {
  console.log(`[patch] ${msg}`);
}

function findTargetFile(arg) {
  if (!arg) {
    die(
      "Usage: node patch.js <path>\n" +
        "  <path> can be:\n" +
        "    • the openclaw install dir (e.g. ~/.npm-global/lib/node_modules/openclaw)\n" +
        "    • the bundled msteams dir (e.g. .../dist/extensions/msteams)\n" +
        "    • the file itself (graph-users-*.js)\n",
    );
  }
  const resolved = path.resolve(arg);
  if (!fs.existsSync(resolved)) die(`Path does not exist: ${resolved}`);

  // Direct file?
  if (fs.statSync(resolved).isFile()) return resolved;

  // msteams plugin dir?
  const msteamsDirCandidates = [
    resolved,
    path.join(resolved, "dist", "extensions", "msteams"),
    path.join(resolved, "extensions", "msteams"),
  ];

  for (const dir of msteamsDirCandidates) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    const matches = fs
      .readdirSync(dir)
      .filter((f) => /^graph-users-.*\.js$/.test(f));
    if (matches.length === 1) return path.join(dir, matches[0]);
    if (matches.length > 1) {
      die(
        `Multiple graph-users-*.js candidates in ${dir}; specify the file directly: ${matches.join(", ")}`,
      );
    }
  }

  die(
    `Could not find graph-users-*.js under ${resolved}.\n` +
      `Looked in:\n  - ${resolved}\n  - ${path.join(resolved, "dist/extensions/msteams")}\n  - ${path.join(resolved, "extensions/msteams")}`,
  );
}

function backup(file) {
  const ts = Date.now();
  const dest = `${file}.bak-${ts}`;
  fs.copyFileSync(file, dest);
  return dest;
}

function main() {
  const target = findTargetFile(process.argv[2]);
  info(`target: ${target}`);

  const original = fs.readFileSync(target, "utf8");

  if (ALREADY_FIXED_MARKER.test(original)) {
    info("already patched (found `jwtMod.default ?? jwtMod` marker). No changes made.");
    process.exit(0);
  }

  if (!BROKEN_PATTERN.test(original)) {
    die(
      "Could not find the broken pattern in this file.\n" +
        "Either this isn't an affected version, or the bundle layout changed.\n" +
        "If you believe this is a bug in the patcher, please open an issue at\n" +
        "https://github.com/mroboff/openclaw-msteams-jwt-fix/issues",
      2,
    );
  }

  const patched = original.replace(BROKEN_PATTERN, FIXED_REPLACEMENT);

  if (patched === original) {
    die("Pattern matched but replacement produced no change. Aborting (please report).");
  }

  // Sanity: replacement should still contain the marker
  if (!ALREADY_FIXED_MARKER.test(patched)) {
    die("Internal error: patched text is missing the fix marker. Aborting without writing.");
  }

  const backupPath = backup(target);
  info(`backup written: ${backupPath}`);

  fs.writeFileSync(target, patched, "utf8");
  info(`patched: ${target}`);
  info("Done. Restart the OpenClaw gateway for the change to take effect:");
  info("  systemctl --user restart openclaw-gateway");
  info("");
  info("If your install runs gateway differently, restart it however you normally would.");
}

main();
