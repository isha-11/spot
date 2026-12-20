import type { Metadata } from 'next';
import { TurnView } from '../../../components/TurnView';
import { socialMetadata } from '../../../lib/seo';
import { storyForTurnId } from '../../stories/stories';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ turnId: string }> }): Promise<Metadata> {
  const { turnId } = await params;
  const story = storyForTurnId(turnId);
  if (!story) return {};
  return socialMetadata({
    title: `Search review: ${story.name} · Spot`,
    description: story.hook,
    path: `/t/${turnId}`,
  });
}

export default async function TurnPage({ params }: { params: Promise<{ turnId: string }> }) {
  const { turnId } = await params;
  return <TurnView turnId={turnId} />;
}
