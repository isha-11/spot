import type { StoryId } from '../../app/stories/stories';

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export function StoryIcon({ id, size = 48 }: { id: StoryId; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      {id === 'northwind' ? (
        <g {...stroke}>
          <path d="M9 18h26v10a10 10 0 0 1-10 10h-6A10 10 0 0 1 9 28z" />
          <path d="M35 21h3a5 5 0 0 1 0 10h-4" />
          <path d="M17 6c-2 3 2 4 0 7M24 6c-2 3 2 4 0 7" />
        </g>
      ) : null}
      {id === 'northpeak' ? (
        <g {...stroke}>
          <path d="M14 15a10 10 0 0 1 20 0v22a4 4 0 0 1-4 4H18a4 4 0 0 1-4-4z" />
          <path d="M19 29h10v7H19zM19 15h10" />
          <path d="M14 24h-3M34 24h3" />
        </g>
      ) : null}
      {id === 'coolbreeze' ? (
        <g {...stroke}>
          <rect x="6" y="9" width="36" height="14" rx="3" />
          <path d="M12 16h14" />
          <path d="M14 29v5M24 29v10M34 29v5" />
        </g>
      ) : null}
    </svg>
  );
}
