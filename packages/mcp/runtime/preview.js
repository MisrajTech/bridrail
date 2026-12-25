// The browser part of a preview: every element of the checkout, and the pretend shop.
import 'bridrail-fintech-checkout';
import 'bridrail-fintech-checkout/templates';
import 'bridrail-fintech-checkout/panel';
import 'bridrail-fintech-checkout/logos';
import { demoCheckout } from 'bridrail-fintech-checkout/lab';
import { marks } from 'bridrail-fintech-checkout/marks';
import { addSigns } from 'bridrail-fintech-checkout/signs';

globalThis.Bridrail = { demoCheckout, addSigns, marks };
