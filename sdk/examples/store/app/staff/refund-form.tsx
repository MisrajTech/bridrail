'use client';
import { useActionState } from 'react';
import { refund } from './actions';

export function RefundForm({ id, paymentId, left, label }: { id: string; paymentId: string; left: number; label: string }) {
  const [said, act, waiting] = useActionState(refund.bind(null, id, paymentId), '');
  return <form action={act}><input name="amount" defaultValue={(left / 100).toFixed(2)} key={left} inputMode="decimal" aria-label={`Amount to give back for ${id}`} /><button className="add" disabled={waiting}>{label}</button><span role="status">{said}</span></form>;
}
