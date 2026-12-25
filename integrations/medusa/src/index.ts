import { ModuleProvider, Modules } from '@medusajs/framework/utils';
import { BridrailPaymentProvider } from './provider';

export { BridrailPaymentProvider, type BridrailOptions } from './provider';
export default ModuleProvider(Modules.PAYMENT, { services: [BridrailPaymentProvider] });
