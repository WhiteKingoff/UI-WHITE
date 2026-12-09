/** 16×16 pixel mark: a framed menu panel with a slot grid. Mirrors the app icon. */
export function Logo({ size = 32 }: { size?: number }) {
  const slots = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => [3 + c * 3.5, 5 + r * 3] as const));
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="1" y="1" width="14" height="14" fill="#0b0c0f" />
      <rect x="2" y="2" width="12" height="12" fill="#bfe4fb" />
      <rect x="2" y="2" width="12" height="2" fill="#2f6fed" />
      <rect x="3" y="2" width="4" height="1" fill="#fff" />
      {slots.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="3" height="2.5" fill={x === 6.5 && y === 8 ? "#ffb020" : "#1d3f7a"} />
      ))}
    </svg>
  );
}
