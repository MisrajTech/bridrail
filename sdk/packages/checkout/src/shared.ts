import type { TemplateId } from './catalog.ts';
import type { Theme } from './theme.ts';

export type MethodId = 'card' | 'visa' | 'mastercard' | 'amex' | 'mada' | 'knet' | 'benefit' | 'naps' | 'omannet' | 'troy' | 'meeza' | 'apple_pay' | 'google_pay' | 'samsung_pay' | 'stc_pay' | 'urpay' | 'wallet' | 'tabby' | 'tamara' | (string & {});
/**
 * `open`: not paid yet. `failed`: a try did not work, and another may. `unresolved`: it is not known whether
 * money moved, or a different amount than the order's did, so nobody may try again until a person has looked.
 */
export type CheckoutStatus = 'open' | 'processing' | 'paid' | 'failed' | 'unresolved' | 'refunded';
export type Action = 'pay' | 'order' | 'book' | 'donate' | 'top_up' | 'reserve';
export type Layout = 'rows' | 'tiles' | 'wallet';

/** How the checkout looks and what it offers. Plain JSON: the studio writes it, and nothing here is secret. */
export interface CheckoutConfig {
  /** Which way to pay comes first. What is not named follows in the usual order. */
  methods?: MethodId[];
  hide?: MethodId[];
  /** Shows the amount in this many equal parts for a way to pay, such as `{ "tabby": 4 }`. Take it from your contract. */
  split?: Partial<Record<MethodId, number>>;
  layout?: Layout;
  /**
   * Where the card is typed. `page`: on the provider's own page, as always. `here`: in the provider's own fields inside your
   * page, where the provider has them and its public key is set. The card goes from those fields to the provider.
   */
  card?: 'page' | 'here';
  /** `payment` asks for nothing but the payment, whatever else the order has: no address, no delivery. */
  only?: 'payment';
  /** Which of the ready-made templates `<fr-template>` shows, so that a shop can change it without touching a page. */
  template?: TemplateId;
  /** What paying means here. It changes the words on the templates' button, not what happens. */
  action?: Action;
  theme?: Theme;
}

export interface Method {
  id: MethodId; includes: MethodId[]; split?: number;
  /** The provider's own fields, to be shown before paying. The settings are public: a public key, and what goes with it. */
  fields?: { form: string; settings: Record<string, string> };
}
export interface DeliveryOption { id: string; name: string; amount: number; note?: string }
/** Choose one for the customer where you can, and include it in the amount: then there is one thing less to ask. */
export interface Delivery { chosen?: string; options: DeliveryOption[] }
export type AddressField = 'firstName' | 'lastName' | 'phone' | 'email' | 'line1' | 'city' | 'postalCode';
export type AddressDetails = Partial<Record<AddressField, string>>;
/** A saved address as the customer knows it: "Home", "Olaya Street, Riyadh". */
export interface AddressOption { id: string; name: string; note?: string }
/** `fields`: what to ask for a new address. Leave it out where the customer may only choose. */
export interface Addresses { chosen?: string; options: AddressOption[]; fields?: AddressField[] }
export interface Line { name: string; quantity: number; unitAmount: number }

/** What the browser is told. No provider names or keys, and of the customer only the names of saved addresses. */
export interface Session {
  order: { id: string; amount: number; currency: string; items?: Line[]; shippingAmount?: number; taxAmount?: number };
  delivery?: Delivery;
  addresses?: Addresses;
  /** A payment was started, so the delivery and the address can only be read. */
  fixed?: true;
  /** What this customer used last time. */
  preferred?: MethodId;
  status: CheckoutStatus;
  declined?: string;
  methods: Method[];
  theme?: Theme;
  layout?: Layout;
  template?: TemplateId;
  action?: Action;
  only?: 'payment';
  testMode: boolean;
}
