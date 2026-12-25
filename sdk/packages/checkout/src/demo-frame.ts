// FOR SHOWING ONLY. It plays the part of a payment company: its card form, which runs in a frame of another origin. The
// lab puts it where a real company would put its own. What is typed stays in the frame and is never sent anywhere; the
// page around it hears names and states, as it would from a real one.
import type { CardField, CardNews, FieldState } from './card.ts';
import { checkCvv, checkExpiry, checkNumber, formatExpiry, formatNumber, latin } from './cards.ts';

const words = {
  en: { number: 'Card number', expiry: 'Expiry', cvv: 'Security code', month: 'MM/YY' },
  ar: { number: 'رقم البطاقة', expiry: 'تاريخ الانتهاء', cvv: 'رمز الأمان', month: 'MM/YY' },
};

export function run(): void {
  const say = words[document.documentElement.lang === 'ar' ? 'ar' : 'en'];
  const tell = (message: { card?: CardNews; high?: number; token?: string }) => { parent.postMessage(message, '*'); };
  const inputs = {} as Record<'number' | 'expiry' | 'cvv', HTMLInputElement>;
  let size: 3 | 4 | undefined; let typing: ReturnType<typeof setInterval> | undefined;
  const stateOf: Record<string, FieldState> = {};

  /** Writes the text in its form, and leaves the cursor after the digit it was after. */
  const write = (input: HTMLInputElement, text: string) => {
    if (input.value === text) return;
    const before = latin(input.value.slice(0, input.selectionStart ?? input.value.length)).replace(/\D/g, '').length;
    const atEnd = input.selectionStart === input.value.length;
    input.value = text;
    if (atEnd) return;
    let at = 0; for (let seen = 0; at < text.length && seen < before; at += 1) if (/\d/.test(text[at]!)) seen += 1;
    input.setSelectionRange(at, at);
  };
  const look = (field: 'number' | 'expiry' | 'cvv', deleting = false) => {
    const input = inputs[field]; let news: CardNews = {};
    if (field === 'number') {
      const { state, open, groups, networks, possible, cvv, lengths } = checkNumber(input.value);
      if (state !== 'invalid' || /^[\d\s]*$/.test(latin(input.value))) write(input, formatNumber(input.value, groups));
      input.maxLength = lengths.at(-1)! + 5;
      size = cvv; inputs.cvv.placeholder = cvv === 4 ? '••••' : '•••'; inputs.cvv.maxLength = cvv ?? 4;
      news = { state, open, networks, possible, ...(cvv ? { cvv } : {}) };
      if (stateOf['cvv'] && inputs.cvv.value) look('cvv');
    }
    if (field === 'expiry') { write(input, formatExpiry(input.value, deleting)); news = checkExpiry(input.value); }
    if (field === 'cvv') { write(input, latin(input.value)); news = checkCvv(input.value, size); }
    const now = news.state!; stateOf[field] = now;
    if (now === 'complete' || now === 'empty') input.removeAttribute('aria-invalid');
    tell({ card: { field, ...news, valid: ['number', 'expiry', 'cvv'].every((one) => stateOf[one] === 'complete' || (one === 'number' && stateOf[one] === 'possible')) } });
  };

  const form = document.createElement('form'); form.noValidate = true;
  for (const [field, complete, holds] of [['number', 'cc-number', '0000 0000 0000 0000'], ['expiry', 'cc-exp', say.month], ['cvv', 'cc-csc', '•••']] as const) {
    const label = document.createElement('label'); label.className = field; label.append(say[field]);
    const input = inputs[field] = Object.assign(document.createElement('input'), { name: field, inputMode: 'numeric', dir: 'ltr', placeholder: holds, required: true }); input.setAttribute('autocomplete', complete);
    input.addEventListener('input', (event) => look(field, (event as InputEvent).inputType?.startsWith('delete')));
    input.addEventListener('focus', () => tell({ card: { field, focused: true } }));
    input.addEventListener('blur', () => { if (['incomplete', 'invalid', 'too_long'].includes(stateOf[field] ?? '')) input.setAttribute('aria-invalid', 'true'); tell({ card: { field, focused: false } }); });
    // An empty field and the delete key: back to the one before.
    input.addEventListener('keydown', ({ key }) => { if (key === 'Backspace' && input.value === '' && field !== 'number') inputs[field === 'cvv' ? 'expiry' : 'number'].focus(); });
    label.append(input); form.append(label);
  }
  // What a payment company would hand out for the card. It is the same for every card, and stands for none.
  const send = () => { tell({ token: 'tok_practice_card' }); };
  form.addEventListener('submit', (event) => event.preventDefault());
  document.body.append(form);
  for (const field of ['number', 'expiry', 'cvv'] as const) tell({ card: { field, state: 'empty' } });
  addEventListener('message', ({ source, data }: MessageEvent<{ focus?: CardField; submit?: true; look?: Record<string, string>; type?: string; rest?: true }>) => {
    if (source !== parent) return;
    if (data.focus && data.focus !== 'holder') inputs[data.focus].focus();
    if (data.submit) send();
    // For the catalog: types a made-up card by itself, one digit after the other.
    if (typeof data.type === 'string') {
      clearInterval(typing); for (const field of ['number', 'expiry', 'cvv'] as const) { inputs[field].value = ''; look(field); }
      const keys = [...data.type]; typing = setInterval(() => { const key = keys.shift(); if (key === undefined) { clearInterval(typing); if (data.rest) { inputs.expiry.value = '12/30'; look('expiry'); inputs.cvv.value = '123'; look('cvv'); } return; } inputs.number.value += key; look('number'); }, 90);
    }
    for (const [name, value] of Object.entries(data.look ?? {})) document.documentElement.style.setProperty(`--${name}`, value);
  });
  new ResizeObserver(() => tell({ high: form.offsetHeight })).observe(form);
}
