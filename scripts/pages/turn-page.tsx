import { TurnView } from '../../../components/TurnView';

export const dynamicParams = false;

export function generateStaticParams() {
  return ['northwind', 'northpeak', 'coolbreeze', 'northwind-yes', 'northwind-no'].map((turnId) => ({ turnId }));
}

export default async function TurnPage({ params }: { params: Promise<{ turnId: string }> }) {
  const { turnId } = await params;
  return <TurnView turnId={turnId} />;
}
