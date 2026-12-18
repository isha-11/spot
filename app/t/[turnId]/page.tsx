import { TurnView } from '../../../components/TurnView';

export const dynamic = 'force-dynamic';

export default async function TurnPage({ params }: { params: Promise<{ turnId: string }> }) {
  const { turnId } = await params;
  return <TurnView turnId={turnId} />;
}
