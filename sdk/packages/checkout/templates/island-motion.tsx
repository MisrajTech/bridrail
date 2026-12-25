'use client';
// A pill that becomes the whole checkout, with React and Motion: copy this file and its CSS into your project and
// make it yours. Needs `npm install motion`. Want the liquid drop, and no dependency? That is `Island` from
// 'bridrail-fintech-checkout/react'.
//
// The money is left to the checkout: the shop's server sets the amount, and "paid" is only shown once it says so.
import { useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { speak } from 'bridrail-fintech-checkout/headless';
import { Price, useCheckout } from 'bridrail-fintech-checkout/react';
import './island-motion.css';

const move = { type: 'spring', stiffness: 320, damping: 30 } as const;

export function IslandCheckout({ order, endpoint, locale = 'en' }: { order: string; endpoint?: string; locale?: string }) {
  const { state, select, pay, deliver, load } = useCheckout({ order, locale, ...(endpoint ? { endpoint } : {}) });
  const { say, name, parts, dir } = speak(locale);
  const [step, setStep] = useState<'closed' | 'delivery' | 'ways'>('closed');
  const { phase, session, methods, selected, problem } = state;

  const deliveries = session?.fixed ? undefined : session?.delivery;

  // A step is the customer's to choose, until something has really happened.
  const working = ['starting', 'leaving', 'checking'].includes(phase);
  const over = ['processing', 'paid', 'refunded', 'unresolved', 'unavailable'].includes(phase);
  const view = phase === 'loading' ? 'loading' : working ? 'working' : over ? 'over' : problem ? (problem === 'delivery' ? 'delivery' : 'ways') : step === 'delivery' && !deliveries ? 'ways' : step;
  const words = {
    paid: say('paid'), refunded: say('refunded'), processing: `${say('processing')} ${say('processingMore')}`, unresolved: `${say('unresolved')} ${say('unresolvedMore', { order })}`,
    declined: say('declined'), expired: say('expired'), failed: say('failedMore'), open: `${say('open')} ${say('openMore')}`, unavailable: `${say('unavailable')} ${say('unavailableMore')}`,
    gone: say('gone'), none: say('none'), busy: say('busy'), method_unavailable: say('method_unavailable'), delivery: say('delivery'), address: say('address'), incomplete: say('incomplete'), changed: say('changed'),
    card: say('card'), insufficient_funds: say('insufficient_funds'), expired_card: say('expired_card'), wrong_details: say('wrong_details'), limit: say('limit'), not_allowed: say('not_allowed'), authentication: say('authentication'),
  };
  // The same element in every view, so it travels instead of being drawn again.
  const total = session && <motion.span layoutId={`total-${order}`} className="total" transition={move}><Price amount={session.order.amount} currency={session.order.currency} locale={locale} /></motion.span>;
  const wrong = problem && !over && <p className="wrong">{words[problem]}</p>;

  return (
    <MotionConfig reducedMotion="user">
      <motion.section layout dir={dir} aria-label={say('checkout')} className={`island ${view === 'delivery' || view === 'ways' ? 'open' : ''}`} style={{ borderRadius: 32 }} transition={move}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div layout="position" key={view} className="view" transition={{ duration: 0.2, layout: move }}
            initial={{ opacity: 0, scale: 0.94, filter: 'blur(6px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, scale: 0.94, filter: 'blur(6px)' }}>
            {view === 'loading' && <span className="words">{say('loading')}</span>}
            {view === 'closed' && <button type="button" onClick={() => setStep(deliveries ? 'delivery' : 'ways')}>{say('checkout')} {total}</button>}
            {view === 'delivery' && deliveries && <>
              <header><small>{say('shipping')}</small>{total}</header>{wrong}
              {deliveries.options.map((option) => (
                <button type="button" key={option.id} aria-pressed={option.id === deliveries.chosen} aria-disabled={phase === 'updating'} onClick={() => { void deliver(option.id).then(() => setStep('ways')); }}>
                  <span>{option.name}{option.note && <i>{option.note}</i>}</span>{option.amount > 0 ? <Price amount={option.amount} currency={session!.order.currency} locale={locale} /> : say('free')}
                </button>))}
              <button type="button" className="back" onClick={() => setStep('closed')}>{say('back')}</button>
            </>}
            {view === 'ways' && <>
              <header><small>{say('payWith')}</small>{total}</header>{wrong}
              {methods.map(({ id, split }) => (
                <button type="button" key={id} onClick={() => { select(id); void pay(); }}>
                  <span><motion.span layoutId={`${order}-${id}`} className="way" transition={move}>{name(id)}</motion.span>{split && <i>{parts(split, id)}</i>}</span>
                </button>))}
              <p className="fine">{say(session?.testMode ? 'test' : 'safe')}</p>
              <button type="button" className="back" onClick={() => setStep(deliveries ? 'delivery' : 'closed')}>{say('back')}</button>
            </>}
            {view === 'working' && <span className="words" role="status">{phase !== 'checking' && selected && <motion.span layoutId={`${order}-${selected}`} className="way" transition={move}>{name(selected)}</motion.span>} {say(phase === 'checking' ? 'confirming' : 'opens')} {total}</span>}
            {view === 'over' && <div className="words" role="status">{phase === 'paid' && <span aria-hidden="true">✓ </span>}{words[phase === 'unavailable' ? problem ?? 'unavailable' : phase as 'paid']}
              {problem === 'unavailable' && <button type="button" onClick={() => { void load(); }}>{say('again')}</button>}</div>}
          </motion.div>
        </AnimatePresence>
      </motion.section>
    </MotionConfig>
  );
}
