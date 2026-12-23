// ChatOS identity (brand kit v1.0, brand/CHATOS-BRAND-GUIDELINES.md). The C monogram is a speech bubble
// with a tail and two conversation dots, drawn with currentColor so the same component works in dark and
// light mode. The downloadable files are built from the same shapes by scripts/brand-kit.mjs.

// The monogram. Visible artwork spans x 18-86, y 16.5-92, so its true centre is (52, 54.25).
function Monogram({ dot = 6 }: { dot?: number }) {
  return (
    <>
      <path d="M76 26 A31 31 0 1 0 76 82" stroke="currentColor" strokeWidth="13" strokeLinecap="round" fill="none" />
      <path d="M30 68 L18 92 L49 82" fill="currentColor" />
      <circle cx="60" cy="54" r={dot} fill="currentColor" />
      <circle cx="80" cy="54" r={dot} fill="currentColor" />
    </>
  );
}

// Symbol only: compact navigation, sidebar collapse, loaders. Minimum 24px.
export function Symbol({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden className={className}>
      <g transform="translate(50 50) scale(1.08) translate(-52 -54.25)">
        <Monogram />
      </g>
    </svg>
  );
}

// App icon tile (kit: app-icon-*). Dark tile in dark mode, light tile in light mode.
export function Logo({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="ChatOS" className={className}>
      <rect width="64" height="64" rx="14" fill="var(--logo-tile)" stroke="var(--logo-edge)" strokeWidth="1" />
      <g transform="translate(32 32) scale(0.51) translate(-52 -54.25)" style={{ color: "var(--logo-ink)" }}>
        <Monogram dot={5.2} />
      </g>
    </svg>
  );
}

// Outlined Inter Display wordmark from the kit: "Chat" in the primary colour, "OS" in the secondary.
const GLYPHS: { x: number; d: string; os?: boolean }[] = [
  { x: 0, d: "M774 -24C1110 -24 1366 184 1416 509H1148C1106 320 966 213 776 213C502 213 338 424 338 744C338 1066 503 1277 776 1277C967 1277 1107 1169 1147 979H1416C1366 1305 1110 1514 774 1514C363 1514 72 1212 72 744C72 279 363 -24 774 -24Z" },
  { x: 1452, d: "M364 597C364 777 463 856 595 856C730 856 808 775 808 620V0H1061V660C1061 931 905 1077 684 1077C542 1077 436 1016 364 901V1490H112V0H364Z" },
  { x: 2593, d: "M434 -17C606 -17 695 55 745 149H749V0H997V720C997 940 834 1077 559 1077C283 1077 111 938 99 728H342C349 817 431 881 554 881C675 881 747 817 747 727V719C747 647 680 644 484 622C266 599 69 540 69 300C69 89 224 -17 434 -17ZM496 170C386 170 315 219 315 302C315 398 407 437 515 453C619 469 717 485 748 505V391C748 268 661 170 496 170Z" },
  { x: 3669, d: "M669 1056H454V1344H201V1056H17V853H201V266C201 85 302 0 517 0H669V203H561C479 203 454 228 454 303V853H669Z" },
  { x: 4353, os: true, d: "M766 -24C1165 -24 1460 279 1460 744C1460 1211 1165 1514 766 1514C367 1514 72 1211 72 744C72 280 367 -24 766 -24ZM766 213C522 213 338 404 338 744C338 1085 522 1277 766 1277C1009 1277 1193 1085 1193 744C1193 404 1009 213 766 213Z" },
  { x: 5853, os: true, d: "M663 -24C1016 -24 1237 152 1237 430C1237 649 1098 778 789 847L638 882C444 927 367 983 367 1083C367 1205 484 1290 649 1290C823 1290 937 1195 948 1038H1199C1190 1334 983 1514 650 1514C321 1514 102 1336 102 1070C102 861 239 730 537 662L697 626C896 580 974 519 974 414C974 283 851 199 665 199C458 199 334 306 332 486H73C73 167 294 -24 663 -24Z" },
];

function Wordmark() {
  return (
    <g transform="translate(110 78) scale(0.033203125 -0.033203125)">
      {GLYPHS.map((g) => (
        <path key={g.x} transform={`translate(${g.x} 0)`} d={g.d} fill={g.os ? "var(--logo-os)" : "currentColor"} />
      ))}
    </g>
  );
}

// Horizontal lockup (kit: logo-*). Cropped to the artwork, so `height` is what you see.
export function Lockup({ height = 28, className }: { height?: number; className?: string }) {
  return (
    <svg height={height} width={(height * 326) / 71} viewBox="20 17 326 71" role="img" aria-label="ChatOS" className={className}>
      <g transform="translate(52 54) scale(0.94) translate(-52 -56)">
        <Monogram />
      </g>
      <Wordmark />
    </svg>
  );
}

export const BRAND = {
  name: "ChatOS",
  tagline: "Automate every conversation.",
  headline: "Less manual messaging. More meaningful conversations.",
};
