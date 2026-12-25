// Practice providers on this computer. Their payment page takes a practice card, or an end that you choose: paid, declined,
// the bank's question, a lost connection. No real card is taken and no money moves:  npm run practice
import { startSimulator } from 'bridrail-fintech/testing';

const { url } = await startSimulator(4700);
console.log(`Practice providers on ${url}. In .env: PAYMENT_SIMULATOR=${url}`);
