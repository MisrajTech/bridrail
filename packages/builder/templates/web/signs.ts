// Every price on the page carries its currency’s own sign. This runs before the first one is drawn.
import { marks } from 'bridrail-fintech-checkout/marks';
import { addSigns } from 'bridrail-fintech-checkout/signs';

addSigns(marks);
