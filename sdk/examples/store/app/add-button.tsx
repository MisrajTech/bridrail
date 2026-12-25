'use client';
import { useOptimistic, useTransition } from 'react';
import { change } from './actions';

export function AddButton({ product, name, label, count }: { product: string; name: string; label: string; count: number }) {
  const [shown, add] = useOptimistic(count, (now, by: number) => now + by);
  const [, start] = useTransition();
  return (
    <button type="button" className="add" data-n={shown || undefined} aria-label={`${label}: ${name}${shown ? ` (${shown})` : ''}`} onClick={() => start(async () => { add(1); await change(product, 1); })}>
      {label}{shown > 0 && ` (${shown})`}
    </button>
  );
}
