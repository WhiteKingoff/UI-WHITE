/** Line diff (Myers) for showing what a deploy changes in a server file. */

export type DiffLine = { kind: "same" | "add" | "del"; text: string; old?: number; new?: number };
export type Hunk = { lines: DiffLine[] };

/** The shortest edit script from `a` to `b`, or null when it would take too long. */
function editScript(a: string[], b: string[], limit: number): DiffLine[] | null {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    if (d > limit) return null;
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(a, b, trace, d, offset);
    }
  }
  return null;
}

function backtrack(a: string[], b: string[], trace: Int32Array[], last: number, offset: number): DiffLine[] {
  const out: DiffLine[] = [];
  let x = a.length;
  let y = b.length;
  for (let d = last; d >= 0; d--) {
    const v = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]);
    const prevK = down ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : v[offset + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      out.push({ kind: "same", text: a[x], old: x + 1, new: y + 1 });
    }
    if (d > 0) {
      if (down) {
        y--;
        out.push({ kind: "add", text: b[y], new: y + 1 });
      } else {
        x--;
        out.push({ kind: "del", text: a[x], old: x + 1 });
      }
    }
  }
  return out.reverse();
}

const lines = (s: string) => (s === "" ? [] : s.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n"));

/**
 * Changed places with `context` unchanged lines around them. Null when the
 * files differ too much to diff quickly (the UI then says so).
 */
export function diffHunks(before: string, after: string, context = 3): Hunk[] | null {
  const script = editScript(lines(before), lines(after), 4000);
  if (!script) return null;
  // Keep every line within `context` of a change; runs of kept lines are hunks.
  const keep = new Uint8Array(script.length);
  script.forEach((line, i) => {
    if (line.kind === "same") return;
    for (let j = Math.max(0, i - context); j <= Math.min(script.length - 1, i + context); j++) keep[j] = 1;
  });
  const hunks: Hunk[] = [];
  let current: DiffLine[] = [];
  script.forEach((line, i) => {
    if (keep[i]) current.push(line);
    else if (current.length > 0) {
      hunks.push({ lines: current });
      current = [];
    }
  });
  if (current.length > 0) hunks.push({ lines: current });
  return hunks;
}

export const diffStats = (hunks: Hunk[]) => ({
  added: hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === "add").length, 0),
  removed: hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === "del").length, 0),
});
