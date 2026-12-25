/** The uneven edge of poured wax. */
const WAX_PATH =
  Array.from({ length: 40 }, (_, index) => {
    const angle = (index / 40) * Math.PI * 2;
    const radius =
      45 + Math.sin(index * 2.4) * 2 + Math.sin(index * 1.1 + 1) * 2.4;
    const x = (50 + Math.cos(angle) * radius).toFixed(1);
    const y = (50 + Math.sin(angle) * radius).toFixed(1);
    return `${index === 0 ? "M" : "L"}${x} ${y}`;
  }).join("") + "Z";

/** The green seal for a found word, with a tick or the points it brought. */
export function FoundSeal({ points }: { points?: number }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <path className="rm-wax" d={WAX_PATH} />
      <circle className="rm-wax-rim" cx="50" cy="50" r="34" />
      {points === undefined ? (
        <path className="rm-wax-tick" d="M34 52 L46 64 L68 37" />
      ) : (
        <text x="50" y="62" textAnchor="middle">
          +{points}
        </text>
      )}
    </svg>
  );
}
