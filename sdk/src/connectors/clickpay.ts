// ClickPay runs PayTabs' API on its own host, as its support pages and its PT2 packages show.
import { pt2 } from './paytabs.ts';

export default pt2({
  id: 'clickpay', name: 'ClickPay', hosts: 'https://secure.clickpay.com.sa',
  countries: ['SA'], currencies: ['SAR', 'AED', 'USD', 'EUR', 'GBP'], paymentMethods: ['card', 'visa', 'mastercard', 'mada', 'apple_pay'],
});
