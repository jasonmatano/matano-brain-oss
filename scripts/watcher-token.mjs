// Makes this machine's watcher token and keeps it in a file only you can read. The token itself is never printed.
//
//   node scripts/watcher-token.mjs https://brain.example.com <workspace> [file] [--new]
//
// It prints a link. An owner of the board opens it, checks the code and presses Allow; the watcher works from then on.
// The link holds the token's SHA-256, which is what the board stores and cannot be turned back into the token.
//
// Run again, it prints the same link for the token already in the file. --new makes a new token in its place: the old
// one still works for whoever has it until an owner revokes it under Members.
import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { homedir, hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { readTokenFile } from "./brain-watch.mjs";

export const DEFAULT_FILE = join(homedir(), ".config", "brain-watch", "token");

/** The link for the token in `file`, making the token first when there is none (or `fresh`). Never returns the token. */
export function watcherToken({ url, workspace, file = DEFAULT_FILE, fresh = false, machine = hostname() }) {
  let base;
  try { base = new URL(url); } catch { throw new Error("the first argument is your board's address, such as https://brain.example.com"); }
  if (base.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(base.hostname)) throw new Error("the board's address must start with https");
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspace || "")) throw new Error("the second argument is the board's workspace name, such as acme");
  let token = null, made = false;
  if (!fresh) { try { token = readTokenFile(file); } catch (e) { if (e.code !== "ENOENT") throw e; } }
  if (token && token.split(".")[1] !== workspace) throw new Error(`the token in ${file} is for another workspace; add --new to replace it`);
  if (!token) {
    token = `brain.${workspace}.${randomBytes(32).toString("base64url")}`;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    // Written whole beside it and moved into place, so a running watcher never reads half a token.
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, token + "\n", { mode: 0o600, flag: "wx" });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    made = true;
  }
  const hash = createHash("sha256").update(token.split(".")[2]).digest("hex");
  const name = machine.replace(/[^A-Za-z0-9 ._-]/g, "").replace(/^[^A-Za-z0-9]+/, "").slice(0, 60) || "this machine";
  return { made, file, code: `${hash.slice(0, 4)} ${hash.slice(4, 8)}`, link: `${base.origin}/watcher/allow?${new URLSearchParams({ hash, machine: name })}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), plain = args.filter((a) => !a.startsWith("--")), odd = args.filter((a) => a.startsWith("--") && a !== "--new");
  try {
    if (odd.length || plain.length < 2 || plain.length > 3) throw new Error("usage: node scripts/watcher-token.mjs https://brain.example.com <workspace> [file] [--new]");
    const r = watcherToken({ url: plain[0], workspace: plain[1], file: plain[2] ? resolve(plain[2]) : undefined, fresh: args.includes("--new") });
    console.log(`${r.made ? "A new token is in" : "Using the token already in"} ${r.file} (only you can read it).`);
    console.log(`An owner of the board opens this link and presses Allow:\n${r.link}\nCheck code: ${r.code}`);
    console.log(`In watch.json: "url": "${new URL(plain[0]).origin}", "token_file": "${r.file}"`);
  } catch (e) { console.error(e.message); process.exit(2); }
}
