import { serverGet } from '../../../components/api';
import { TurnView, type TurnPayload } from '../../../components/TurnView';

export const dynamic = 'force-dynamic';

export default async function TurnPage({ params }: { params: Promise<{ turnId: string }> }) {
  const { turnId } = await params;
  const res = await serverGet<TurnPayload>(`/api/turns/${encodeURIComponent(turnId)}`);
  const initial = res.ok && res.data?.turn ? {
    turn: res.data.turn,
    proposals: res.data.proposals ?? [],
    decisions: res.data.decisions ?? [],
    ledger: res.data.ledger ?? [],
  } : null;
  return <TurnView turnId={turnId} initial={initial} initialError={res.ok ? null : res.error} />;
}
