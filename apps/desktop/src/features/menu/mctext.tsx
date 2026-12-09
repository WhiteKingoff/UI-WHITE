/** Preview of Minecraft legacy formatting: `&a`, `&l`, `&#RRGGBB` (also with `§`). */

const COLORS: Record<string, string> = {
  "0": "#000000", "1": "#0000AA", "2": "#00AA00", "3": "#00AAAA", "4": "#AA0000", "5": "#AA00AA", "6": "#FFAA00", "7": "#AAAAAA",
  "8": "#555555", "9": "#5555FF", a: "#55FF55", b: "#55FFFF", c: "#FF5555", d: "#FF55FF", e: "#FFFF55", f: "#FFFFFF",
};

interface Span {
  text: string;
  color: string | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

export function parseLegacy(text: string): Span[] {
  const spans: Span[] = [];
  let style = { color: null as string | null, bold: false, italic: false, underline: false, strike: false };
  let buffer = "";
  const flush = () => {
    if (buffer) spans.push({ text: buffer, ...style });
    buffer = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ((ch === "&" || ch === "§") && i + 1 < text.length) {
      const hex = text.slice(i + 1, i + 8);
      if (/^#[0-9a-f]{6}$/i.test(hex)) {
        flush();
        style = { color: hex.toUpperCase(), bold: false, italic: false, underline: false, strike: false };
        i += 7;
        continue;
      }
      const code = text[i + 1].toLowerCase();
      if (code in COLORS || "klmnor".includes(code)) {
        flush();
        // As in the game, a colour code also clears every style.
        if (code in COLORS) style = { color: COLORS[code], bold: false, italic: false, underline: false, strike: false };
        else if (code === "r") style = { color: null, bold: false, italic: false, underline: false, strike: false };
        else if (code === "l") style = { ...style, bold: true };
        else if (code === "o") style = { ...style, italic: true };
        else if (code === "n") style = { ...style, underline: true };
        else if (code === "m") style = { ...style, strike: true };
        i++;
        continue;
      }
    }
    buffer += ch;
  }
  flush();
  return spans;
}

/** Text without any formatting codes. */
export const stripLegacy = (text: string) => parseLegacy(text).map((s) => s.text).join("");

export function McText({ text, fallback }: { text: string; fallback: string }) {
  return (
    <>
      {parseLegacy(text).map((s, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: spans are positional
          key={i}
          style={{
            color: s.color ?? fallback,
            fontWeight: s.bold ? 700 : undefined,
            fontStyle: s.italic ? "italic" : undefined,
            textDecoration: [s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ") || undefined,
          }}
        >
          {s.text}
        </span>
      ))}
    </>
  );
}

/** The in-game item tooltip: name on top, lore below. */
export function ItemTooltip({ name, lore, fallbackName }: { name: string; lore: string[]; fallbackName: string }) {
  return (
    <div className="rounded-[3px] border-2 border-[#2a0b5e] bg-[#100010]/95 px-2 py-1.5 font-mono text-[13px] leading-[1.35] [text-shadow:1px_1px_0_rgb(0_0_0/0.6)]">
      <div className="whitespace-pre-wrap break-words">
        {name ? <McText text={name} fallback="#FFFFFF" /> : <span className="text-white">{fallbackName}</span>}
      </div>
      {lore.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lore lines are positional
        <div key={i} className="min-h-[1.35em] whitespace-pre-wrap break-words italic">
          <McText text={line} fallback="#AA00AA" />
        </div>
      ))}
    </div>
  );
}
