import { fromDecimal, isPaymentError, toDecimal, type CreatePaymentRequest, type PaymentMethod, type RoutingConfig } from 'bridrail-fintech';
import type { Schema } from 'bridrail-fintech/agent';
import { checkConfig, checkPolicy, routingSchema } from './config.ts';
import { docsUrl, pageUrl, providerUrl, SITE, type Data, type Lang, type Page, type Provider } from './data.ts';
import { DECLINE_REASONS, GATEWAY_ERRORS, PAYMENT_ERRORS } from './errors-text.ts';
import { FRAMEWORKS, integrate, TASKS, type Framework, type Task } from './integrations.ts';
import { issuesOf } from './known-issues.ts';
import { Problem } from './problem.ts';
import { client, findProvider, MOCK, sampleRequest, usable } from './sdk.ts';
import { search } from './search.ts';
import { hasArabic } from './text.ts';

/** `default` is told to the model. The code below applies it. */
type Input = Schema & { default?: unknown; properties?: Record<string, Input>; examples?: unknown[] };
export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Input;
  outputSchema: Input;
  /** The page that explains it, for errors. */
  page: string;
  run: (input: any, data: Data) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

const METHODS: PaymentMethod[] = ['card', 'visa', 'mastercard', 'amex', 'mada', 'knet', 'benefit', 'omannet', 'naps', 'troy', 'meeza', 'apple_pay', 'google_pay', 'samsung_pay', 'stc_pay', 'urpay', 'wallet', 'tabby', 'tamara'];
const NOT_AFFILIATED = 'Bridrail is not affiliated with any provider named here. Experimental means tested against prepared answers, not yet in the provider\'s sandbox. Planned means there is no connector.';

const text = (description: string, extra: Input = {}): Input => ({ type: 'string', description, ...extra });
const flag = (description: string, extra: Input = {}): Input => ({ type: 'boolean', description, ...extra });
const strings = (description?: string): Input => ({ type: 'array', items: { type: 'string' }, ...(description ? { description } : {}) });
const list = (properties: Record<string, Input>, required = Object.keys(properties)): Input => ({ type: 'array', items: { type: 'object', properties, required } });
const input = (properties: Record<string, Input>, required: string[] = []): Input => ({ type: 'object', properties, required, additionalProperties: false });
const output = (properties: Record<string, Input>, required = Object.keys(properties)): Input => ({
  type: 'object', properties: { ...properties, sourceUrl: text('The page of the documentation that this rests on.'), sdkVersion: text('The version of bridrail-fintech that this describes.') }, required: [...required, 'sourceUrl', 'sdkVersion'],
});

const lang: Input = text('Language of the answer. Default: Arabic if the input has Arabic letters, otherwise English.', { enum: ['en', 'ar'] });
const country = text('ISO 3166-1 alpha-2 code in capitals, such as SA.', { pattern: '^[A-Z]{2}$' });
const currency = text('ISO 4217 code in capitals, such as SAR.', { pattern: '^[A-Z]{3}$' });
const providerId: Input = { type: 'string', pattern: '^[a-z0-9-]{1,40}$' };
const providerIds = (description: string): Input => ({ type: 'array', items: providerId, maxItems: 20, description });

const summary = ({ id, name, status, countries, currencies, paymentMethods, operations, checkout, requires }: Provider) => ({ id, name, status, countries, currencies, paymentMethods, operations, ...(checkout ? { checkout } : {}), requires, sourceUrl: providerUrl(id) });
const summarySchema: Record<string, Input> = {
  id: text('Use this as the provider id.'), name: { type: 'string' }, status: text('Experimental or Planned.', { enum: ['Available', 'Experimental', 'Planned'] }), countries: strings(), currencies: strings(), paymentMethods: strings(), operations: strings(),
  checkout: text('How the customer pays: redirect, form or widget.'), requires: strings('Request fields it insists on. "a|b" means either.'), sourceUrl: { type: 'string' },
};
const knownIssues: Input = { ...list({ id: { type: 'string' }, severity: { type: 'string', enum: ['high', 'medium', 'low'] }, summary: { type: 'string' }, workaround: { type: 'string' }, status: { type: 'string' }, sourceUrl: { type: 'string' } }), description: 'Open defects of this version of the SDK that matter here, and what to do about each.' };
const required = (schema: Record<string, Input>, ...optional: string[]) => Object.keys(schema).filter((name) => !optional.includes(name));

const NO_PAGES = 'This build has no documentation pages. The other tools work. Use get_provider, explain_error, generate_integration and the resources with schemas.';

export const tools: Tool[] = [
  {
    name: 'search_docs', title: 'Search the documentation', page: docsUrl('introduction'),
    description: 'Search the Bridrail documentation and guides, in English or Arabic (ابحث في التوثيق). Use it first for any question about how the payment SDK (bridrail-fintech) works: routing, idempotency, webhooks, refunds, checkout, going live. Returns the best pages with a snippet; read one in full with get_doc. For one error code use explain_error, and for one provider use get_provider.',
    inputSchema: input({
      query: text('Words or a question, in English or Arabic.', { minLength: 2, maxLength: 200 }), lang: text('Search the English or the Arabic pages. Default: the language of the query.', { enum: ['en', 'ar'] }),
      section: text('Only reference documentation, or only step-by-step guides.', { enum: ['docs', 'guides'] }), limit: { type: 'integer', minimum: 1, maximum: 10, default: 5, description: 'How many pages. Default 5.' },
    }, ['query']),
    outputSchema: output({ lang: { type: 'string' }, results: list({ title: { type: 'string' }, heading: text('The part of the page that fits best. Empty for its beginning.'), snippet: { type: 'string' }, slug: text('For get_doc.'), section: text('For get_doc.'), status: { type: 'string' }, sourceUrl: { type: 'string' }, score: { type: 'number' } }), hint: text('What to do when nothing fits.') }, ['lang', 'results']),
    run({ query, lang: chosen, section, limit = 5 }, data) {
      const language: Lang = chosen ?? (hasArabic(query) ? 'ar' : 'en');
      const hits = search(data.index[language], data.pages, query, { limit, section });
      const results = hits.map(({ page, heading, snippet, score }) => ({ title: page.title, heading, snippet, slug: page.slug, section: page.section, status: page.status, sourceUrl: pageUrl(page), score }));
      const none = data.pages.length === 0 ? NO_PAGES : 'Nothing fits. Try fewer or other words, or the other language with `lang`. The resources list has every page.';
      return { lang: language, results, ...(results.length === 0 ? { hint: none } : {}), sourceUrl: results[0]?.sourceUrl ?? docsUrl('introduction', language) };
    },
  },
  {
    name: 'get_doc', title: 'Read a documentation page', page: docsUrl('introduction'),
    description: 'Read one page of the Bridrail documentation as Markdown, in English or Arabic. Give the slug from search_docs, or the address of the page. Long pages come in parts: pass nextOffset to go on.',
    inputSchema: input({
      slug: text('Such as "webhooks", "guides/first-payment", or the full address of the page.', { minLength: 1, maxLength: 200 }), section: text('Where the slug is. Default: docs, then guides.', { enum: ['docs', 'guides'] }), lang: text('Default en, or the language in the address.', { enum: ['en', 'ar'] }),
      offset: { type: 'integer', minimum: 0, default: 0, description: 'Character to start at. Default 0.' }, maxLength: { type: 'integer', minimum: 500, maximum: 40000, default: 20000, description: 'Characters to return at most. Default 20000.' },
    }, ['slug']),
    outputSchema: output({ title: { type: 'string' }, description: { type: 'string' }, lang: { type: 'string' }, section: { type: 'string' }, slug: { type: 'string' }, status: { type: 'string' }, updated: { type: 'string' }, sources: strings('Files of the SDK that the page rests on.'), markdown: { type: 'string' }, nextOffset: { type: 'integer', description: 'There is more: pass it as offset.' } }, ['title', 'description', 'lang', 'section', 'slug', 'status', 'updated', 'sources', 'markdown']),
    run({ slug, section, lang: chosen, offset = 0, maxLength = 20000 }, data) {
      const page = findPage(data, slug, section, chosen);
      const end = Math.min(page.body.length, offset + maxLength);
      const { title, description, status, updated, sources } = page;
      return { title, description, lang: page.lang, section: page.section, slug: page.slug, status, updated, sources, markdown: page.body.slice(offset, end), ...(end < page.body.length ? { nextOffset: end } : {}), sourceUrl: pageUrl(page) };
    },
  },
  {
    name: 'list_providers', title: 'Find payment providers', page: providerUrl(),
    description: 'Which payment providers the SDK knows in the GCC and Middle East, filtered by country, currency, payment method (mada, knet, apple_pay, tabby…) or operation. Use it to choose a provider or to answer "does it support X". Each one has a status: Experimental (connector exists, tested against prepared answers only) or Planned (no connector). For keys, limits and required fields of one of them, use get_provider.',
    inputSchema: input({
      country, currency, paymentMethod: text('Only providers that accept this method.', { enum: METHODS }), operation: text('Only providers whose connector can do this.', { enum: ['capture', 'void', 'refund', 'chargeSavedCard', 'findByReference', 'verifyWebhook'] }),
      status: text('Default: all.', { enum: ['Experimental', 'Planned'] }),
    }),
    outputSchema: output({ count: { type: 'integer' }, providers: list(summarySchema, required(summarySchema, 'checkout')), notice: { type: 'string' }, hint: { type: 'string' } }, ['count', 'providers', 'notice']),
    run({ country: place, currency: money, paymentMethod, operation, status }, data) {
      const found = data.providers.filter((provider) => (!status || provider.status === status) && (!place || provider.countries.includes(place)) && (!money || provider.currencies.includes(money)) && (!paymentMethod || provider.paymentMethods.includes(paymentMethod)) && (!operation || provider.operations.includes(operation)));
      const unknown = (money || paymentMethod || operation) && status !== 'Experimental' ? 'Planned providers are left out here: their currencies, methods and operations are not recorded.' : undefined;
      return { count: found.length, providers: found.map(summary), notice: NOT_AFFILIATED, ...(unknown ? { hint: unknown } : {}), sourceUrl: providerUrl() };
    },
  },
  {
    name: 'get_provider', title: 'Describe one provider', page: providerUrl(),
    description: 'Everything the SDK knows about one payment provider: status, environment variables it needs (names, never values), fields required with every payment, checkout type, partial refunds and captures, webhook proof, known limits, and knownIssues: open defects of the SDK with a workaround. Use it before writing code for a provider. "mock" is the offline practice provider.',
    inputSchema: input({ provider: text('Provider id from list_providers, such as moyasar, tap or tabby.', { pattern: '^[a-z0-9-]{1,40}$' }) }, ['provider']),
    outputSchema: output({
      provider: { type: 'object', properties: { ...summarySchema, authorize: flag('Can reserve now and capture later.'), needsCapture: flag('Always only reserves: capture takes the money.'), partialCapture: { type: 'boolean' }, partialRefund: { type: 'boolean' }, saveCard: { type: 'boolean' }, idempotent: strings('Operations where the provider itself ignores repeats.'), webhook: { type: 'object' }, environmentVariables: list({ name: { type: 'string' }, required: { type: 'boolean' }, secret: { type: 'boolean' }, description: { type: 'string' }, values: strings() }, ['name', 'required', 'secret', 'description']), limitations: strings(), sandbox: { type: 'object' }, documentation: text('The provider\'s own documentation.'), knownIssues }, required: [...required(summarySchema, 'checkout'), 'environmentVariables', 'limitations', 'knownIssues'] },
      notice: { type: 'string' },
    }),
    run({ provider: id }, data) {
      const provider = findProvider(data, id);
      const { authorize, needsCapture, partialCapture, partialRefund, saveCard, idempotent, webhook, limitations, sandbox, documentation, credentials } = provider;
      return {
        provider: {
          ...summary(provider), authorize, needsCapture, partialCapture, partialRefund, saveCard, idempotent, webhook, limitations, sandbox, documentation, knownIssues: issuesOf(id),
          environmentVariables: credentials.map(({ variable, required: needed, secret, description, values }) => ({ name: variable, required: needed, secret, description, ...(values ? { values } : {}) })),
        },
        notice: provider === MOCK ? 'For trying the SDK. It takes no money.' : NOT_AFFILIATED, sourceUrl: provider === MOCK ? docsUrl('testing') : providerUrl(id),
      };
    },
  },
  {
    name: 'generate_integration', title: 'Generate integration code', page: docsUrl('quickstart'),
    description: 'Working integration code for the bridrail-fintech SDK, as files to write to disk. Tasks: accept-payment (start a payment, return page, webhook), webhooks (only the webhook route), refund, authorize-capture (reserve now, take later), failover (several providers), checkout-ui (ready-made Arabic and English checkout). The files are run in the tests of this server against offline providers, also with restarts, repeats, lost answers and wrong amounts. Use it instead of writing SDK code from memory.',
    inputSchema: input({
      task: text('What to build.', { enum: TASKS }), framework: text('Default node. refund, authorize-capture and failover are plain modules: nextjs gives TypeScript, every other value JavaScript.', { enum: FRAMEWORKS, default: 'node' }),
      providers: { ...providerIds('Provider ids in order of preference. Decides the environment variables, and refuses what a provider cannot do. Default ["mock"]. failover needs two or more.'), default: ['mock'] }, lang: text('Language of the notes and steps. The code is the same. Default en.', { enum: ['en', 'ar'] }),
    }, ['task']),
    outputSchema: output({
      task: { type: 'string' }, framework: { type: 'string' }, install: strings('Commands.'), environment: list({ name: { type: 'string' }, required: { type: 'boolean' }, secret: { type: 'boolean' }, description: { type: 'string' }, example: { type: 'string' } }, ['name', 'required', 'secret', 'description']),
      files: list({ path: { type: 'string' }, language: { type: 'string' }, purpose: { type: 'string' }, content: { type: 'string' } }), requiredFields: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } }, description: 'By provider: request fields it insists on.' }, steps: strings(), safety: strings('Rules that the code keeps. Keep them when you change it.'), knownIssues: { type: 'object', additionalProperties: knownIssues, description: 'By provider, with a workaround for each.' }, docs: strings(),
    }),
    run({ task, framework = 'node', providers: ids = ['mock'], lang: chosen = 'en' }: { task: Task; framework?: Framework; providers?: string[]; lang?: Lang }, data) {
      if (ids.length === 0) throw new Problem('invalid_input', '`providers` is empty.', 'Leave it out to use the mock provider, or name one.');
      const providers = usable(data, ids);
      const made = integrate(task, framework, providers, chosen);
      return {
        task, framework, files: made.files, steps: made.steps, safety: made.notes, docs: made.docs.map((slug) => docsUrl(slug, chosen)),
        install: [`npm install ${made.packages.join(' ')}`],
        environment: [
          ...(task === 'failover' ? [] : [{ name: 'PAYMENT_PROVIDER', required: true, secret: false, description: 'Provider ids in order of preference, with commas between them.', example: ids.join(',') }]),
          { name: 'PAYMENT_ENVIRONMENT', required: false, secret: false, description: 'sandbox (default) or production.', example: 'sandbox' },
          ...(['accept-payment', 'checkout-ui'].includes(task) ? [{ name: 'PUBLIC_URL', required: true, secret: false, description: 'The address of your site as customers and providers see it, without a slash at the end.', example: 'https://shop.example' }] : []),
          ...providers.flatMap(({ credentials }) => credentials.map(({ variable, required: needed, secret, description, values }) => ({ name: variable, required: needed, secret, description: values ? `${description}. One of: ${values.join(', ')}` : description }))),
        ],
        requiredFields: Object.fromEntries(providers.map(({ id, requires }) => [id, requires])), knownIssues: Object.fromEntries(providers.map(({ id }) => [id, issuesOf(id, chosen)]).filter(([, issues]) => issues!.length > 0)), sourceUrl: docsUrl(made.docs[0]!, chosen),
      };
    },
  },
  {
    name: 'validate_config', title: 'Check a configuration', page: docsUrl('configuration'),
    description: 'Check a bridrail.config.json (kind "config") or an agent policy (kind "policy") with the real SDK, before it is used. Finds misspelt settings, unknown or Planned providers, rules that can never apply or leave no provider, and missing fees. Runs one made-up payment through each routing rule and contacts nobody. Leave every credential, keyHash and publicKey out: a call that has one is refused.',
    inputSchema: input({
      config: { type: 'object', additionalProperties: true, description: 'The content of the file as an object, without credentials. In kind "config", each provider is an empty object: {"providers":{"moyasar":{},"tap":{}}}.' }, kind: text('Default config.', { enum: ['config', 'policy'], default: 'config' }),
    }, ['config']),
    outputSchema: output({
      valid: flag('No errors. Warnings do not count.'), findings: list({ severity: { type: 'string', enum: ['error', 'warning'] }, path: { type: 'string' }, message: { type: 'string' }, fix: { type: 'string' } }),
      providers: list({ id: { type: 'string' }, name: { type: 'string' }, status: { type: 'string' }, environmentVariables: list({ name: { type: 'string' }, required: { type: 'boolean' }, secret: { type: 'boolean' } }), requires: strings() }),
      routes: list({ rule: { type: 'string' }, sample: { type: 'object' }, candidates: strings(), excluded: list({ provider: { type: 'string' }, reason: { type: 'string' } }) }), note: { type: 'string' },
    }),
    async run({ config, kind = 'config' }, data) {
      const checked = kind === 'policy' ? checkPolicy(config) : await checkConfig(data, config);
      return { ...checked, note: kind === 'policy' ? 'Checked by the SDK\'s own policy parser, with stand-ins for keys.' : 'Checked by the SDK with made-up credentials. Whether your own are set is something only `npx bridrail-fintech doctor` on your server can say.', sourceUrl: docsUrl(kind === 'policy' ? 'agents' : 'configuration') };
    },
  },
  {
    name: 'simulate_payment', title: 'Simulate a payment', page: docsUrl('routing'),
    description: 'What the SDK would do with a payment: which provider it would choose and why the others are ruled out, fees from rates you give, the request it would send, and what happens if the provider never answers. Runs the real SDK with a made-up customer and made-up keys. Nothing is sent and no money moves. Amounts are whole minor units: 15000 is SAR 150.00, and 15000 is KWD 15.000.',
    inputSchema: input({
      amount: { type: 'integer', minimum: 1, maximum: 1_000_000_000, description: 'Whole minor units: 15000 is SAR 150.00 and KWD 15.000.' }, currency, providers: providerIds('The providers you have, in order of preference. Default: every connector, to see which ones could take it.'),
      country: { ...country, description: 'Where the merchant account settles, such as SA. Leave out to route by currency alone.' }, paymentMethod: text('Only providers that accept this method.', { enum: METHODS }), capture: flag('false only reserves the money. Default true.', { default: true }),
      reference: text('A made-up order number. Weighted routing depends on it.', { pattern: '^[A-Za-z0-9_.-]{1,31}$', default: 'order_123' }), routing: routingSchema as Input, environment: text('Whose addresses the request would go to. Nothing is sent in either. Default sandbox.', { enum: ['sandbox', 'production'], default: 'sandbox' }),
      withCustomer: flag('false leaves the made-up customer, addresses and items out, to see which providers insist on them. Default true. Never send real customer details.', { default: true }),
    }, ['amount', 'currency']),
    outputSchema: output({
      simulated: flag('Always true.'), accepted: flag('Whether the payment would be sent.'), displayAmount: { type: 'string' }, environment: { type: 'string' }, provider: { type: 'string' }, checkout: { type: 'string' },
      route: { type: 'object', properties: { candidates: strings('In the order they would be tried.'), excluded: list({ provider: { type: 'string' }, reason: { type: 'string' } }), rule: { type: 'string' }, strategy: { type: 'string' } }, required: ['candidates', 'excluded', 'strategy'] },
      fees: list({ provider: { type: 'string' }, amount: { type: 'integer' }, currency: { type: 'string' } }), feesNote: { type: 'string' }, wouldSend: { type: 'object', description: 'Method, address and body, with made-up values and without headers.' }, afterCheckout: { type: 'string' }, ifNoAnswer: { type: 'string' }, problem: { type: 'object', description: 'Why it would be refused, and nextStep.' }, knownIssues, notice: { type: 'string' },
    }, ['simulated', 'accepted', 'displayAmount', 'environment', 'route', 'fees', 'feesNote', 'knownIssues', 'notice']),
    async run({ amount, currency: money, providers: ids, country: place, paymentMethod, capture, reference = 'order_123', routing, environment = 'sandbox', withCustomer = true }: { amount: number; currency: string; providers?: string[]; country?: string; paymentMethod?: PaymentMethod; capture?: boolean; reference?: string; routing?: RoutingConfig; environment?: 'sandbox' | 'production'; withCustomer?: boolean }, data) {
      if (ids?.length === 0) throw new Problem('invalid_input', '`providers` is empty.', 'Leave it out to try every connector, or name at least one.');
      if (environment === 'production' && ids?.includes('mock')) throw new Problem('invalid_input', 'The mock provider does not run in production.', 'Take it out of `providers`, or simulate the sandbox.');
      for (const [path, wrong] of routingProblems(routing)) throw new Problem('invalid_input', `${path} ${wrong}.`, 'Use one text or a list of texts, such as "SAR" or ["SAR", "AED"].');
      const chosen = ids ? usable(data, ids) : data.providers.filter(({ status }) => status !== 'Planned');
      const displayAmount = display(amount, money);
      const base = { amount, currency: money, country: place, reference };
      const { customer: _c, billing: _b, shipping: _s, items: _i, providerOptions: _p, ...bare } = sampleRequest(base);
      const request: CreatePaymentRequest = { ...(withCustomer ? sampleRequest(base) : bare), ...(place ? { country: place } : {}), ...(paymentMethod ? { paymentMethod } : {}), ...(capture === false ? { capture } : {}) };
      const { environment: where, ...result } = await client(chosen, { routing, environment }, { currency: money, country: place }).simulate(request);
      const { rule, ...route } = result.route;
      return {
        simulated: true, displayAmount, environment: where, ...result, route: { ...route, ...(rule === undefined ? {} : { rule }) },
        knownIssues: issuesOf(result.provider),
        notice: 'Simulation. Nothing was sent and no money moved. The customer, the addresses and the keys are made up. Connectors are Experimental: a real provider can answer differently.', sourceUrl: docsUrl('routing'),
      };
    },
  },
  {
    name: 'explain_error', title: 'Explain an error code', page: docsUrl('errors'),
    description: 'What a bridrail-fintech error code means, whether the money may have moved, whether sending it again is safe, and what to do next, in English or Arabic (اشرح رمز الخطأ). Use it for codes such as ambiguous_outcome, no_route or invalid_webhook, for decline reasons such as insufficient_funds, and before you write any retry.',
    inputSchema: input({
      code: text('The code, such as ambiguous_outcome. A short error message that has the code in it works too.', { minLength: 1, maxLength: 300 }), outcome: text('error.outcome, if you have it. It decides more than the code.', { enum: ['unknown', 'not_processed'] }), lang,
    }, ['code']),
    outputSchema: output({
      code: { type: 'string' }, kind: text('payment_error, decline_reason or gateway_error.'), meaning: { type: 'string' }, action: { type: 'string' }, moneyMayHaveMoved: { type: 'boolean' }, safeToRepeat: flag('Whether the same request can be sent again with the same idempotencyKey.'), mayTryAnotherProvider: { type: 'boolean' },
      outcome: { type: 'string' }, httpStatus: { type: 'integer', description: 'On the HTTP gateway.' }, nextStep: text('In the words of the SDK.'),
    }, ['code', 'kind', 'meaning', 'action', 'moneyMayHaveMoved', 'safeToRepeat', 'mayTryAnotherProvider']),
    run({ code: given, outcome, lang: chosen }, data) {
      const language: Lang = chosen ?? (hasArabic(given) ? 'ar' : 'en');
      const known = [...data.errors.map((error) => error.code), ...Object.keys(DECLINE_REASONS), ...GATEWAY_ERRORS];
      const code = known.find((name) => name === given.trim()) ?? known.filter((name) => name.includes('_') || name === 'declined').find((name) => given.toLowerCase().includes(name));
      if (!code) throw new Problem('unknown_code', 'The SDK has no such error code.', `Pass error.code as it is. Payment errors: ${data.errors.map((error) => error.code).join(', ')}. Decline reasons: ${Object.keys(DECLINE_REASONS).join(', ')}. A code of the provider itself is in error.providerCode, and only the provider can explain it.`);
      const sourceUrl = docsUrl('errors', language);
      if (Object.hasOwn(DECLINE_REASONS, code)) return { code, kind: 'decline_reason', ...DECLINE_REASONS[code]![language], moneyMayHaveMoved: false, safeToRepeat: false, mayTryAnotherProvider: false, sourceUrl };
      if ((GATEWAY_ERRORS as readonly string[]).includes(code)) {
        const lost = code === 'internal_error';
        return {
          code, kind: 'gateway_error', moneyMayHaveMoved: lost, safeToRepeat: false, mayTryAnotherProvider: false, sourceUrl: docsUrl('gateway', language),
          meaning: language === 'ar' ? 'ردّت بهذا بوابة HTTP نفسها، وليس المزوّد.' : 'The HTTP gateway itself answered with this, not a provider.',
          action: lost ? (language === 'ar' ? 'النتيجة مجهولة. ابحث عن العملية قبل أي محاولة أخرى.' : 'The outcome is unknown. Look for the payment before you do anything else.') : (language === 'ar' ? 'صحّح الطلب إلى البوابة كما تقول الرسالة. لم يصل شيء إلى أي مزوّد، إلا رمز webhook_forwarding_failed: الإشعار حقيقي وتطبيقك لم يقبله.' : 'Correct the request to the gateway as its message says. Nothing reached a provider, except with webhook_forwarding_failed: there the webhook is genuine and your application did not accept it.'),
        };
      }
      const error = data.errors.find((entry) => entry.code === code)!;
      const lost = (outcome ?? error.outcome) === 'unknown';
      // Without the outcome these two cannot be told apart from a payment that went through.
      const unsure = outcome === undefined && ['provider_error', 'idempotency_in_progress'].includes(code);
      return { code, kind: 'payment_error', ...PAYMENT_ERRORS[lost ? 'ambiguous_outcome' : code]![language], moneyMayHaveMoved: lost || unsure, safeToRepeat: !lost && error.retryable, mayTryAnotherProvider: !lost && error.retryable, outcome: outcome ?? error.outcome, httpStatus: error.httpStatus, nextStep: lost ? data.errors.find((entry) => entry.code === 'ambiguous_outcome')!.nextStep : error.nextStep, sourceUrl };
    },
  },
  {
    name: 'get_changelog', title: 'Read the changelog', page: `${SITE}/en/changelog`,
    description: 'What changed in the bridrail-fintech SDK, by version, from its own changelog. Use it for "what is new", for upgrades, and to see whether a version was released. Filter with `contains`.',
    inputSchema: input({ version: text('Such as 0.2.0. Default: all versions, newest first.', { maxLength: 30, pattern: '^[0-9A-Za-z.+-]+$' }), contains: text('Only entries with this text, such as "webhook".', { minLength: 2, maxLength: 60 }), limit: { type: 'integer', minimum: 1, maximum: 100, default: 40, description: 'Entries for each version. Default 40.' } }),
    outputSchema: output({ releases: list({ version: { type: 'string' }, note: { type: 'string' }, released: flag('False: a candidate that nobody has published.'), entries: strings('Markdown.'), more: { type: 'integer', description: 'Entries that were left out.' } }) }),
    run({ version, contains, limit = 40 }, data) {
      const releases = version ? data.releases.filter((release) => release.version === version) : data.releases;
      if (releases.length === 0) throw new Problem('not_found', 'The changelog has no such version.', `Versions: ${data.releases.map((release) => release.version).join(', ')}.`);
      return {
        releases: releases.map((release) => {
          const entries = release.body.split(/\n(?=- |\*\*|\n)/).map((entry) => entry.trim().replace(/\n\s*/g, ' ')).filter((entry) => entry && (!contains || entry.toLowerCase().includes(contains.toLowerCase())));
          return { version: release.version, note: release.note, released: release.released, entries: entries.slice(0, limit), more: Math.max(0, entries.length - limit) };
        }), sourceUrl: `${SITE}/en/changelog`,
      };
    },
  },
];

function* routingProblems(routing: RoutingConfig | undefined): Generator<[string, string]> {
  for (const [index, rule] of (routing?.rules ?? []).entries()) {
    for (const name of ['currency', 'country', 'paymentMethod'] as const) {
      const value: unknown = rule.when?.[name];
      if (value !== undefined && typeof value !== 'string' && !(Array.isArray(value) && value.every((item) => typeof item === 'string'))) yield [`routing.rules[${index}].when.${name}`, 'must be text or a list of texts'];
    }
  }
}

function display(amount: number, money: string): string {
  try {
    const decimal = toDecimal(amount, money);
    // Both ways, so that a wrong number of decimals could not go unnoticed.
    if (fromDecimal(decimal, money) !== amount) throw new Error('The amount did not survive the round trip');
    return `${money} ${decimal}`;
  } catch (error) {
    if (!isPaymentError(error)) throw error;
    throw new Problem('unknown_currency', error.message, 'Use a currency from list_providers, such as SAR, AED, KWD, BHD, QAR, OMR, JOD or EGP.');
  }
}

export function findPage(data: Data, slug: string, section?: string, lang?: Lang): Page {
  const path = slug.trim().replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '').replace(/\.(?:mdx?|html)$/, '').split('/').filter(Boolean);
  const language: Lang = lang ?? (path[0] === 'ar' ? 'ar' : 'en');
  if (path[0] === 'ar' || path[0] === 'en') path.shift();
  const place = path[0] === 'docs' || path[0] === 'guides' ? path.shift() : section;
  const name = path.join('/');
  const inLanguage = data.pages.filter((page) => page.lang === language);
  const page = inLanguage.find((candidate) => candidate.slug === name && (!place || candidate.section === place));
  if (page) return page;
  if (data.pages.length === 0) throw new Problem('no_pages', 'There are no documentation pages in this build.', NO_PAGES);
  const other = data.pages.some((candidate) => candidate.slug === name) ? ` The page exists in the other language: pass lang "${language === 'ar' ? 'en' : 'ar'}".` : '';
  const near = search(data.index[language], data.pages, name.replace(/[-/]/g, ' '), { limit: 5 }).map((hit) => `${hit.page.section}/${hit.page.slug}`);
  throw new Problem('not_found', 'There is no such page.', `${near.length > 0 ? `Close to it: ${near.join(', ')}.` : 'Find the slug with search_docs.'}${other}`);
}
