type Props = { size?: number; title?: string };

const INK = '#192a26';
const FUR = '#ead9b8';
const PATCH = '#145542';

export function SpotMascot({ size = 220, title = 'Spot, a flat deadpan dog holding a receipt in his mouth' }: Props) {
  return (
    <svg role="img" aria-label={title} width={size} height={size} viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">
      <title>{title}</title>
      <ellipse cx="120" cy="228" rx="82" ry="6" fill="#ddd8c8" />
      <path d="M60 70 C30 62 22 112 42 140 C58 124 62 100 60 70 Z" fill={PATCH} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M180 70 C210 62 218 112 198 140 C182 124 178 100 180 70 Z" fill={PATCH} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <rect x="60" y="44" width="120" height="116" rx="54" fill={FUR} stroke={INK} strokeWidth="4" />
      <ellipse cx="150" cy="82" rx="18" ry="20" fill="#d85c32" opacity="0.9" />
      <rect x="78" y="86" width="26" height="5" rx="2" fill={INK} />
      <rect x="136" y="86" width="26" height="5" rx="2" fill={INK} />
      <circle cx="91" cy="100" r="6" fill={INK} />
      <circle cx="149" cy="100" r="6" fill={INK} />
      <path d="M108 116 Q120 108 132 116 Q128 128 120 128 Q112 128 108 116 Z" fill={INK} />
      <path d="M100 142 H140" stroke={INK} strokeWidth="4" strokeLinecap="round" />
      <g transform="rotate(-3 120 190)">
        <path
          d="M88 146 H152 V226 L144 220 L136 226 L128 220 L120 226 L112 220 L104 226 L96 220 L88 226 Z"
          fill="#fffdf8"
          stroke={INK}
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <path d="M97 162 H143 M97 173 H131 M97 184 H143 M97 195 H125" stroke="#8c958f" strokeWidth="3" strokeLinecap="round" />
        <path d="M97 207 H143" stroke="#d85c32" strokeWidth="3.5" strokeLinecap="round" />
      </g>
      <rect x="82" y="140" width="76" height="9" rx="4.5" fill={FUR} stroke={INK} strokeWidth="3" />
    </svg>
  );
}

export function SpotMark({ size = 28 }: { size?: number }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="40 20 160 160" xmlns="http://www.w3.org/2000/svg">
      <path d="M60 70 C30 62 22 112 42 140 C58 124 62 100 60 70 Z" fill={PATCH} stroke={INK} strokeWidth="7" strokeLinejoin="round" />
      <path d="M180 70 C210 62 218 112 198 140 C182 124 178 100 180 70 Z" fill={PATCH} stroke={INK} strokeWidth="7" strokeLinejoin="round" />
      <rect x="60" y="44" width="120" height="116" rx="54" fill={FUR} stroke={INK} strokeWidth="8" />
      <ellipse cx="150" cy="82" rx="18" ry="20" fill="#c4501f" />
      <rect x="78" y="86" width="26" height="7" rx="3" fill={INK} />
      <rect x="136" y="86" width="26" height="7" rx="3" fill={INK} />
      <circle cx="91" cy="102" r="8" fill={INK} />
      <circle cx="149" cy="102" r="8" fill={INK} />
      <path d="M108 118 Q120 110 132 118 Q128 130 120 130 Q112 130 108 118 Z" fill={INK} />
    </svg>
  );
}
