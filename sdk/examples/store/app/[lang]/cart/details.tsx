'use client';
import { useActionState } from 'react';
import { placeOrder } from '../../actions';
import { words, type Lang } from '@/lib/products';

const FIELDS = [['firstName', 'first', 'given-name', 'text'], ['lastName', 'last', 'family-name', 'text'], ['phone', 'phone', 'tel', 'tel'], ['email', 'email', 'email', 'email'], ['line1', 'line1', 'address-line1', 'text'], ['city', 'city', 'address-level2', 'text'], ['postalCode', 'postal', 'postal-code', 'text']] as const;

export function Details({ lang }: { lang: Lang }) {
  const t = words[lang];
  const [state, act, waiting] = useActionState(placeOrder.bind(null, lang), { wrong: [], values: {} });
  return (
    <form className="who" action={act} noValidate>
      <h2>{t.where}</h2>
      {state.wrong.length > 0 && <p role="alert">{t.check} {FIELDS.filter(([name]) => state.wrong.includes(name)).map(([, label]) => t[label]).join(lang === 'ar' ? '، ' : ', ')}</p>}
      {FIELDS.map(([name, label, auto, type]) => (
        <label key={name} className={name === 'line1' || name === 'email' ? 'wide' : undefined}>{t[label]}
          <input key={state.values[name]} name={name} type={type} autoComplete={auto} defaultValue={state.values[name]} required aria-invalid={state.wrong.includes(name)} {...(['tel', 'email'].includes(type) || name === 'postalCode' ? { dir: 'ltr' } : {})} {...(name === 'postalCode' ? { inputMode: 'numeric' as const } : {})} />
          {name === 'phone' && <small>{t.phoneHint}</small>}
        </label>
      ))}
      <button className="button" disabled={waiting}>{t.go}</button>
    </form>
  );
}
