import { useId } from "react";

interface SunlitCarafeProps {
  className?: string;
}

/**
 * The Sunlit Carafe motif: a crisp glass vessel, light beam, and caustic pool.
 * Purely decorative, with values from DESIGN.md's neutral glass tokens.
 */
export function SunlitCarafe({ className }: SunlitCarafeProps) {
  const id = useId().replaceAll(":", "");
  const bodyGradient = `carafe-body-${id}`;
  const waterGradient = `carafe-water-${id}`;
  const sunGradient = `carafe-sun-${id}`;
  const poolGradient = `carafe-pool-${id}`;

  return (
    <svg
      className={className}
      viewBox="0 0 240 220"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={bodyGradient} x1="72" y1="42" x2="172" y2="198">
          <stop offset="0" stopColor="var(--carafe-glass)" />
          <stop offset="0.56" stopColor="var(--carafe-glass-soft)" />
          <stop offset="1" stopColor="var(--carafe-tint)" />
        </linearGradient>
        <linearGradient id={waterGradient} x1="120" y1="136" x2="120" y2="192">
          <stop offset="0" stopColor="var(--carafe-water)" />
          <stop offset="1" stopColor="var(--carafe-tint)" />
        </linearGradient>
        <radialGradient id={sunGradient} cx="0" cy="0" r="1">
          <stop offset="0" stopColor="var(--caustic-glow)" />
          <stop offset="0.62" stopColor="var(--caustic-warm)" stopOpacity="0.55" />
          <stop offset="1" stopColor="var(--caustic-warm)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={poolGradient} cx="0" cy="0" r="1">
          <stop offset="0" stopColor="var(--caustic-pool)" />
          <stop offset="1" stopColor="var(--caustic-pool)" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Sunlight gathers behind the glass. */}
      <circle cx="172" cy="58" r="48" fill={`url(#${sunGradient})`} />

      {/* Caustic light rests on the stone counter. */}
      <ellipse cx="118" cy="196" rx="86" ry="14" fill={`url(#${poolGradient})`} />
      <path
        d="M34 190c30-15 67-15 103-3 26 9 47 9 63 1"
        stroke="var(--carafe-rim)"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.72"
      />
      <path
        d="M52 204c35-10 72-5 102 5 16 5 32 5 46 0"
        stroke="var(--carafe-outline)"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.42"
      />

      {/* Glass vessel. */}
      <path
        d="M100 42h40a3 3 0 0 1 3 3v13c0 8 4 14 11 21 13 12 20 26 20 43v38c0 18-13 30-31 30H93c-18 0-31-12-31-30v-38c0-17 7-31 20-43 7-7 11-13 11-21V45a3 3 0 0 1 3-3Z"
        fill={`url(#${bodyGradient})`}
        stroke="var(--carafe-outline)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M65 136c18-7 34 5 53 1 24-5 39-2 52 4v28c0 13-9 23-22 23H87c-13 0-22-10-22-23v-33Z"
        fill={`url(#${waterGradient})`}
      />
      <path
        d="M65 136c18-7 34 5 53 1 24-5 39-2 52 4"
        stroke="var(--carafe-rim)"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.85"
      />

      {/* Glass rim and highlights. */}
      <path d="M100 42h40" stroke="var(--carafe-rim)" strokeWidth="2.2" strokeLinecap="round" />
      <path
        d="M83 82c-11 13-16 27-16 43v26"
        stroke="var(--carafe-rim)"
        strokeWidth="4"
        strokeLinecap="round"
        opacity="0.82"
      />
      <path
        d="M158 87c7 10 10 21 10 33"
        stroke="var(--carafe-rim)"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.62"
      />

      {/* Light crossing the glass and landing on the counter. */}
      <path
        d="M188 74 126 142"
        stroke="var(--caustic-warm)"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.8"
      />
      <path
        d="M199 88 143 147"
        stroke="var(--caustic-warm)"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.56"
      />
    </svg>
  );
}
