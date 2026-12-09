/**
 * Blocky landscapes to stand behind a menu in the play window. Drawn here, at a
 * low resolution and scaled up, so no game assets are needed.
 */

export const WORLDS = ["day", "night", "nether"] as const;
export type World = (typeof WORLDS)[number];

const W = 320;
const H = 180;
const TILE = 4;

/** Small deterministic random numbers, so a scene looks the same every time. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Palette {
  sky: [string, string];
  top: string;
  topDark: string;
  under: string[];
  deep: string[];
  /** Liquid filling the low ground, if any. */
  pool?: string;
}

const PALETTES: Record<World, Palette> = {
  day: { sky: ["#6f9cf0", "#bcd4ff"], top: "#5da83a", topDark: "#4c8f2e", under: ["#866043", "#79553a", "#966c4a"], deep: ["#7d7d7d", "#6b6b6b", "#8a8a8a"], pool: "#3f76e4" },
  night: { sky: ["#05070f", "#17203f"], top: "#2b5220", topDark: "#21411a", under: ["#3d2c1f", "#34261b", "#46331f"], deep: ["#383838", "#2f2f2f", "#414141"], pool: "#1a2f6b" },
  nether: { sky: ["#2a0606", "#5c160f"], top: "#7b2a2a", topDark: "#6a2222", under: ["#6f2b2b", "#5f2323", "#803131"], deep: ["#4a1717", "#3f1313", "#561b1b"], pool: "#d8661a" },
};

export function drawWorld(world: World): string {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d");
  if (!g) return "";
  const p = PALETTES[world];
  const rand = rng(world.length * 7919 + 17);

  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, p.sky[0]);
  sky.addColorStop(1, p.sky[1]);
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  if (world === "day") {
    g.fillStyle = "#fff6c2";
    g.fillRect(250, 22, 18, 18);
    g.fillStyle = "#ffffffd0";
    for (let i = 0; i < 6; i++) {
      const x = Math.floor(rand() * W);
      const y = 12 + Math.floor(rand() * 40);
      g.fillRect(x, y, 24 + Math.floor(rand() * 30), 6);
      g.fillRect(x + 6, y - 4, 14, 4);
    }
  } else if (world === "night") {
    g.fillStyle = "#ffffff";
    for (let i = 0; i < 90; i++) g.fillRect(Math.floor(rand() * W), Math.floor(rand() * 110), 1, 1);
    g.fillStyle = "#e6e8f0";
    g.fillRect(60, 24, 14, 14);
    g.fillStyle = "#c4c8d6";
    g.fillRect(64, 28, 3, 3);
  } else {
    // Hanging netherrack and a haze in the distance.
    g.fillStyle = "#3a0c0c";
    for (let x = 0; x < W; x += TILE) {
      const h = 6 + Math.floor((Math.sin(x / 23) + 1) * 8 + rand() * 6);
      g.fillRect(x, 0, TILE, h);
    }
  }

  // Ground: a sum of slow waves, stepped to whole blocks.
  const ground: number[] = [];
  for (let x = 0; x < W; x += TILE) {
    const h = 112 + Math.sin(x / 41) * 14 + Math.sin(x / 17 + 1.3) * 6 + Math.sin(x / 7) * 2;
    ground.push(Math.round(h / TILE) * TILE);
  }
  const water = 132;
  ground.forEach((top, i) => {
    const x = i * TILE;
    for (let y = top; y < H; y += TILE) {
      const depth = (y - top) / TILE;
      let color: string;
      if (depth === 0) color = rand() < 0.3 ? p.topDark : p.top;
      else if (depth < 4) color = p.under[Math.floor(rand() * p.under.length)];
      else color = p.deep[Math.floor(rand() * p.deep.length)];
      g.fillStyle = color;
      g.fillRect(x, y, TILE, TILE);
    }
    if (p.pool && top > water) {
      g.fillStyle = p.pool;
      g.globalAlpha = world === "nether" ? 1 : 0.85;
      g.fillRect(x, water, TILE, top - water);
      g.globalAlpha = 1;
    }
  });

  // A few trees on dry land.
  if (world !== "nether") {
    for (let i = 4; i < ground.length - 4; i += 9 + Math.floor(rand() * 8)) {
      const top = ground[i];
      if (top > water - TILE) continue;
      const x = i * TILE;
      g.fillStyle = world === "day" ? "#6b4f2a" : "#3a2b17";
      g.fillRect(x, top - TILE * 4, TILE, TILE * 4);
      g.fillStyle = world === "day" ? "#3f8f2a" : "#1f4417";
      g.fillRect(x - TILE * 2, top - TILE * 6, TILE * 5, TILE * 2);
      g.fillRect(x - TILE, top - TILE * 7, TILE * 3, TILE);
    }
  }
  return canvas.toDataURL("image/png");
}
