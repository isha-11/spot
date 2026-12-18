type Props = { size?: number; title?: string };

export function SpotMascot({ size = 220, title = 'Spot, a flat deadpan dog holding a receipt in his mouth' }: Props) {
  return (
    <svg
      role="img"
      aria-label={title}
      width={size}
      height={size}
      viewBox="0 0 240 240"
      xmlns="http://www.w3.org/2000/svg"
    >
      <title>{title}</title>
      <ellipse cx="120" cy="222" rx="78" ry="8" fill="#e6e1d5" />
      <path d="M62 120 C34 118 24 158 44 176 C56 160 60 140 62 120 Z" fill="#6b4a2f" />
      <path d="M178 120 C206 118 216 158 196 176 C184 160 180 140 178 120 Z" fill="#6b4a2f" />
      <rect x="62" y="48" width="116" height="120" rx="52" fill="#f2e6cf" stroke="#1c1b18" strokeWidth="4" />
      <ellipse cx="92" cy="86" rx="20" ry="22" fill="#6b4a2f" />
      <circle cx="92" cy="96" r="8" fill="#1c1b18" />
      <circle cx="148" cy="96" r="8" fill="#1c1b18" />
      <rect x="82" y="84" width="20" height="4" fill="#f2e6cf" />
      <rect x="138" y="84" width="20" height="4" fill="#f2e6cf" />
      <ellipse cx="120" cy="124" rx="14" ry="10" fill="#1c1b18" />
      <path d="M96 146 H144" stroke="#1c1b18" strokeWidth="4" strokeLinecap="round" />
      <g transform="rotate(-4 120 176)">
        <path
          d="M92 150 H148 V222 L140 216 L132 222 L124 216 L116 222 L108 216 L100 222 L92 216 Z"
          fill="#ffffff"
          stroke="#1c1b18"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <path d="M100 164 H140 M100 175 H132 M100 186 H140 M100 197 H124" stroke="#8a867b" strokeWidth="3" strokeLinecap="round" />
      </g>
      <rect x="86" y="144" width="68" height="8" rx="4" fill="#f2e6cf" stroke="#1c1b18" strokeWidth="3" />
    </svg>
  );
}
