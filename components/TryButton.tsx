'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { clientPost } from './api';

export function TryButton({
  label = 'Open a sandbox audit',
  story = 'northwind',
}: {
  label?: string;
  story?: 'northwind' | 'northpeak' | 'coolbreeze';
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    const res = await clientPost<{ accountId: string; turnId: string }>('/api/demo/sandbox', { story });
    if (!res.ok) {
      setBusy(false);
      setError(res.error);
      return;
    }
    if (!res.data?.turnId) {
      setBusy(false);
      setError('The sandbox was created but no turn id came back.');
      return;
    }
    router.push(`/t/${res.data.turnId}`);
  }

  return (
    <div>
      <button type="button" className="big" onClick={go} disabled={busy}>
        {busy ? 'Setting up a sandbox' : label}
      </button>
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
