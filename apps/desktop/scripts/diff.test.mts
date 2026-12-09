import assert from "node:assert/strict";

// Run: npm run test:sim (Node 22+, which can strip TypeScript types).
import { diffHunks, diffStats } from "../src/features/deploy/diff.ts";

const render = (before: string, after: string, context = 3) =>
  diffHunks(before, after, context)!.map((h) => h.lines.map((l) => (l.kind === "add" ? "+" : l.kind === "del" ? "-" : " ") + l.text).join("\n"));

// Same text: nothing to show.
assert.deepEqual(diffHunks("a\nb\n", "a\nb\n"), []);
// A changed value in the middle, with context.
assert.deepEqual(render("a\nb\nc\nd\ne\n", "a\nb\nX\nd\ne\n", 1), [" b\n-c\n+X\n d"]);
// Additions at the end and the start, CRLF on one side.
assert.deepEqual(render("a\r\nb\r\n", "a\nb\nc\n", 1), [" b\n+c"]);
assert.deepEqual(render("b\n", "a\nb\n", 1), ["+a\n b"]);
// From and to nothing.
assert.deepEqual(render("", "a\nb\n"), ["+a\n+b"]);
assert.deepEqual(render("a\n", ""), ["-a"]);
// Far-apart changes are separate hunks; close ones merge.
const long = Array.from({ length: 30 }, (_, i) => `line ${i}`);
const edited = long.map((l, i) => (i === 2 || i === 25 ? `${l}!` : l));
assert.equal(diffHunks(long.join("\n"), edited.join("\n"))!.length, 2);
const near = long.map((l, i) => (i === 10 || i === 14 ? `${l}!` : l));
assert.equal(diffHunks(long.join("\n"), near.join("\n"))!.length, 1);
assert.deepEqual(diffStats(diffHunks(long.join("\n"), edited.join("\n"))!), { added: 2, removed: 2 });
// Line numbers point into the right file.
const [hunk] = diffHunks("x\ny\nz\n", "x\nY\nz\n", 0)!;
assert.deepEqual(hunk.lines.map((l) => [l.kind, l.old ?? null, l.new ?? null]), [["del", 2, null], ["add", null, 2]]);
// Wildly different big files give up instead of freezing the window.
const a = Array.from({ length: 6000 }, (_, i) => `a${i}`).join("\n");
const b = Array.from({ length: 6000 }, (_, i) => `b${i}`).join("\n");
assert.equal(diffHunks(a, b), null);
console.log("diff: all ok");
