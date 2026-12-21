import { getLlmMode } from '@/lib/llm';
import HomeClient from '@/components/HomeClient';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  const llm = getLlmMode();
  return <HomeClient llmMode={llm} />;
}
