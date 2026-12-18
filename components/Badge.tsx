import { stateLabel, stateTone, type Tone } from './format';

export function Badge({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: Tone }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function StateBadge({ state }: { state: string }) {
  return <Badge tone={stateTone(state)}>{stateLabel(state)}</Badge>;
}
