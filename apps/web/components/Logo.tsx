/**
 * Eclipse ticket logo (brief §9.3, supplied SVG — no generated imagery).
 * Animated variant: shadow sweeps across the sun, stub tears off, 5s loop.
 * Static variant: shadow at cx=72. Small sizes drop stub/perforation.
 */
export function LogoMark({
  size = 40,
  animated = false,
  title = "ShadowPass",
}: {
  size?: number;
  animated?: boolean;
  title?: string;
}) {
  const small = size < 40;
  const tiny = size < 24;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 160 160"
      role="img"
      aria-label={title}
      className={animated ? "sp-logo sp-logo-animated" : "sp-logo"}
    >
      <defs>
        <clipPath id={animated ? "sp-sun-anim" : "sp-sun"}>
          <circle cx={tiny ? 80 : 60} cy="80" r={tiny ? 35 : 25} />
        </clipPath>
      </defs>
      {!tiny && (
        <path
          d="M24 36H136A14 14 0 0 1 150 50V70A10 10 0 0 0 150 90V110A14 14 0 0 1 136 124H24A14 14 0 0 1 10 110V90A10 10 0 0 0 10 70V50A14 14 0 0 1 24 36Z"
          fill="none"
          stroke="#D4FF3A"
          strokeWidth="6"
          strokeLinejoin="round"
        />
      )}
      {!small && (
        <path
          d="M112 46V114"
          stroke="#D4FF3A"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray="1 9"
        />
      )}
      <circle cx={tiny ? 80 : 60} cy="80" r={tiny ? 34 : 24} fill="#D4FF3A" />
      <g clipPath={`url(#${animated ? "sp-sun-anim" : "sp-sun"})`}>
        {animated ? (
          <g className="sp-shadow">
            <circle cx="60" cy="74" r="23" fill="#09090F" />
            <circle cx="60" cy="74" r="23" fill="none" stroke="#7C5CFF" strokeWidth="3" />
          </g>
        ) : (
          <>
            <circle cx={tiny ? 92 : 72} cy="74" r={tiny ? 28 : 20} fill="#09090F" />
            <circle
              cx={tiny ? 92 : 72}
              cy="74"
              r={tiny ? 28 : 20}
              fill="none"
              stroke="#7C5CFF"
              strokeWidth="3"
            />
          </>
        )}
      </g>
      {!small && (
        <g className={animated ? "sp-stub" : undefined}>
          <circle cx="131" cy="80" r="7" fill="#D4FF3A" />
        </g>
      )}
    </svg>
  );
}

export function Wordmark({ size = 20 }: { size?: number }) {
  return (
    <span className="wordmark" style={{ fontSize: size }}>
      Shadow<span className="wordmark-pass">Pass</span>
    </span>
  );
}

export function LogoLockup({
  markSize = 38,
  textSize = 20,
  animated = false,
}: {
  markSize?: number;
  textSize?: number;
  animated?: boolean;
}) {
  return (
    <span className="logo-lockup">
      <LogoMark size={markSize} animated={animated} />
      <Wordmark size={textSize} />
    </span>
  );
}
