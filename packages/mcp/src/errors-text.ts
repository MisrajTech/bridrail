// What each code means, in words of ours. The next step comes from the SDK itself.
import type { Lang } from './data.ts';

type Text = Record<Lang, { meaning: string; action: string }>;
const t = (en: [string, string], ar: [string, string]): Text => ({ en: { meaning: en[0], action: en[1] }, ar: { meaning: ar[0], action: ar[1] } });

export const PAYMENT_ERRORS: Record<string, Text> = {
  ambiguous_outcome: t(
    ['The provider was asked to change something and no readable answer came back. The money may have moved.', 'Do not send it again and do not try another provider. Mark the order as unresolved. Ask with `payments.retrieve(id)` if you have an id, or `payments.findByReference({ provider, reference })` where the provider supports it. Finding nothing proves nothing: the request can still be on its way. Then wait for the webhook or look in the provider\'s dashboard, and only after that start again with a new idempotencyKey.'],
    ['طُلب من المزوّد تنفيذ تغيير ولم يصل ردّ يمكن قراءته. قد يكون المبلغ خُصم فعلًا.', 'لا تُعِد الإرسال ولا تجرّب مزوّدًا آخر. علّم الطلب بأنه غير محسوم. اسأل المزوّد عبر `payments.retrieve(id)` إن كان لديك المعرّف، أو `payments.findByReference({ provider, reference })` إن كان المزوّد يدعمها. عدم العثور على شيء لا يثبت شيئًا، فقد يكون الطلب ما زال في الطريق. انتظر إشعار webhook أو راجع لوحة المزوّد، وبعدها فقط ابدأ محاولة جديدة بمفتاح idempotencyKey جديد.']),
  provider_unavailable: t(
    ['The provider could not be reached, or did not answer a question that changes nothing. Nothing was processed.', 'Sending the same request again is safe. The SDK already retried, and tried the next provider if routing allows it. Keep the same idempotencyKey.'],
    ['تعذّر الوصول إلى المزوّد، أو لم يُجب عن سؤال لا يغيّر شيئًا. لم يُنفَّذ أي شيء.', 'إعادة الطلب نفسه آمنة. أعادت حزمة SDK المحاولة بالفعل، وجرّبت المزوّد التالي إن كان التوجيه يسمح. أبقِ idempotencyKey كما هو.']),
  rate_limited: t(
    ['The provider answered 429. Nothing was processed.', 'Wait for `error.retryAfterMs` if it is set, then send the same request with the same idempotencyKey.'],
    ['ردّ المزوّد بالرمز 429. لم يُنفَّذ أي شيء.', 'انتظر المدة في `error.retryAfterMs` إن وُجدت، ثم أرسل الطلب نفسه بمفتاح idempotencyKey نفسه.']),
  declined: t(
    ['The bank or the provider refused the payment. This is a final answer, so no other provider is tried.', 'Show the customer the reason in `payment.failure.reason` and let them use another card or method. That is a new attempt with a new idempotencyKey.'],
    ['رفض البنك أو المزوّد العملية. هذا ردّ نهائي، لذلك لا يُجرَّب مزوّد آخر.', 'اعرض على العميل السبب من `payment.failure.reason` ودَعه يستخدم بطاقة أو وسيلة أخرى. هذه محاولة جديدة بمفتاح idempotencyKey جديد.']),
  invalid_request: t(
    ['The request was refused before any money moved: a field is missing or wrong.', 'Correct what the message names. `error.missing` lists missing fields. Amounts are whole minor units: 15000 is SAR 150.00 and KWD 15.000.'],
    ['رُفض الطلب قبل أن يتحرّك أي مبلغ: حقل ناقص أو قيمة غير صحيحة.', 'صحّح ما تذكره الرسالة. يسرد `error.missing` الحقول الناقصة. المبالغ أعداد صحيحة بأصغر وحدة في العملة: 15000 تعني 150.00 ريالًا سعوديًا أو 15.000 دينارًا كويتيًا.']),
  no_route: t(
    ['No configured provider takes this payment. Nothing was sent.', 'Read `error.attempts`: it has the reason for each provider. Check the currency, country, method and required customer fields, or the routing rule: a rule that matches and has no usable provider does not fall through to the next one.'],
    ['لا يوجد مزوّد مُعَدّ يقبل هذه العملية. لم يُرسل شيء.', 'اقرأ `error.attempts` ففيه سبب استبعاد كل مزوّد. راجع العملة والدولة ووسيلة الدفع وبيانات العميل المطلوبة، أو قاعدة التوجيه: القاعدة التي تنطبق ولا تجد مزوّدًا صالحًا لا تنتقل إلى القاعدة التالية.']),
  configuration_error: t(
    ['The SDK is not set up correctly. Nothing was sent.', 'Set the variable that the message names, on the server. `npx bridrail-fintech doctor` checks presence and shape and contacts nobody.'],
    ['إعداد حزمة SDK غير صحيح. لم يُرسل شيء.', 'اضبط المتغيّر الذي تذكره الرسالة على الخادم. الأمر `npx bridrail-fintech doctor` يفحص وجود القيم وشكلها ولا يتصل بأحد.']),
  authentication_error: t(
    ['The provider refused the credentials.', 'A person has to correct them. Check that the key belongs to this environment: a test key does not work in production. Retrying does not help.'],
    ['رفض المزوّد بيانات الاعتماد.', 'يجب أن يصحّحها شخص مسؤول. تأكّد أن المفتاح يخص البيئة نفسها، فمفتاح الاختبار لا يعمل في الإنتاج. إعادة المحاولة لا تفيد.']),
  provider_error: t(
    ['The provider gave an answer that the SDK cannot read safely.', 'Read `error.outcome`. If it is `unknown`, treat it like ambiguous_outcome. Otherwise ask for the payment with `payments.retrieve(id)` before you do anything else.'],
    ['ردّ المزوّد بإجابة لا تستطيع حزمة SDK قراءتها بأمان.', 'اقرأ `error.outcome`. إن كانت قيمته `unknown` فتعامل معه مثل ambiguous_outcome. وإلا فاسأل عن العملية عبر `payments.retrieve(id)` قبل أي خطوة أخرى.']),
  invalid_webhook: t(
    ['The webhook could not be proven genuine.', 'Do not act on its content. Most often the body was parsed before it was verified: pass the raw bytes, and mount the route before any JSON parser. Then check the webhook secret, and pass `url`, because Paymob signs in the query string.'],
    ['تعذّر إثبات أن إشعار webhook حقيقي.', 'لا تعتمد على محتواه. السبب الأكثر شيوعًا أن الجسم حُلّل قبل التحقق: مرّر البايتات الخام، وضع المسار قبل أي محلّل JSON. ثم راجع سرّ webhook، ومرّر `url` لأن Paymob تضع التوقيع في رابط الطلب.']),
  not_found: t(
    ['The provider has no payment or refund with this id.', 'Pass `payment.id` exactly as it was returned, with the provider in front, such as `tap:chg_…`. Check that the environment is the one the payment was made in.'],
    ['لا يوجد لدى المزوّد عملية دفع أو استرداد بهذا المعرّف.', 'مرّر `payment.id` كما أُعيد تمامًا مع اسم المزوّد في أوله، مثل `tap:chg_…`. وتأكّد من أن البيئة هي التي أُنشئت فيها العملية.']),
  unsupported_operation: t(
    ['This connector does not have that operation, or only for the full amount.', 'Call get_provider and read `operations`, `partialCapture` and `partialRefund`.'],
    ['هذه الوصلة لا تدعم العملية المطلوبة، أو تدعمها للمبلغ الكامل فقط.', 'استدعِ get_provider واقرأ `operations` و`partialCapture` و`partialRefund`.']),
  idempotency_conflict: t(
    ['This idempotencyKey was used before with a different request.', 'If this is a new attempt, for example after the basket changed, use a new key. If it is not, find out why the content differs.'],
    ['استُخدم مفتاح idempotencyKey هذا من قبل مع طلب مختلف.', 'إن كانت محاولة جديدة، بعد تغيّر السلة مثلًا، فاستخدم مفتاحًا جديدًا. وإن لم تكن كذلك فابحث عن سبب اختلاف المحتوى.']),
  idempotency_in_progress: t(
    ['The same request is still running.', 'Wait, then send it again unchanged. If it never ends, the first one was cut off midway: treat it like ambiguous_outcome.'],
    ['الطلب نفسه ما زال قيد التنفيذ.', 'انتظر ثم أرسله كما هو. وإن لم ينتهِ أبدًا فقد انقطع الطلب الأول في منتصفه: تعامل معه مثل ambiguous_outcome.']),
  permission_denied: t(
    ['The grant that this caller acts under does not allow the operation.', 'Stop and tell the person you work for. They can change the policy on the gateway. Do not look for another way.'],
    ['الإذن الممنوح لهذا المستدعي لا يسمح بالعملية.', 'توقّف وأخبر الشخص الذي تعمل لحسابه. يمكنه تعديل السياسة في البوابة. لا تبحث عن طريق آخر.']),
  limit_exceeded: t(
    ['The amount is over the limit of this grant.', 'Stop and tell the person you work for. Do not split the payment into smaller ones.'],
    ['المبلغ يتجاوز حدّ هذا الإذن.', 'توقّف وأخبر الشخص الذي تعمل لحسابه. لا تقسّم العملية إلى مبالغ أصغر.']),
  approval_required: t(
    ['A person has to approve this amount first.', 'Give them `error.approvalRequest`. They run `npx bridrail-fintech approve` at a terminal and return a token that is valid for 15 minutes. Send the same request with `approval` set to it.'],
    ['يجب أن يوافق شخص على هذا المبلغ أولًا.', 'أعطه `error.approvalRequest`. يشغّل الأمر `npx bridrail-fintech approve` في الطرفية ويعيد إليك رمزًا صالحًا مدة 15 دقيقة. أرسل الطلب نفسه مع `approval` بهذه القيمة.']),
};

/** Why a card was refused: `payment.failure.reason`. Not errors, and the same for every provider. */
export const DECLINE_REASONS: Record<string, Text> = {
  insufficient_funds: t(['The account does not have enough money.', 'Suggest another card or method.'], ['الرصيد غير كافٍ.', 'اقترح بطاقة أو وسيلة أخرى.']),
  expired_card: t(['The card has expired.', 'Ask for another card.'], ['انتهت صلاحية البطاقة.', 'اطلب بطاقة أخرى.']),
  wrong_details: t(['The number, date or security code is wrong.', 'Let the customer type the card again in the provider\'s fields.'], ['رقم البطاقة أو تاريخها أو رمز الأمان غير صحيح.', 'دع العميل يُدخل بيانات البطاقة من جديد في حقول المزوّد.']),
  limit: t(['The payment is over a limit of the card.', 'Suggest another card, or that the customer raises the limit at their bank.'], ['العملية تتجاوز حدًّا على البطاقة.', 'اقترح بطاقة أخرى، أو أن يرفع العميل الحدّ لدى بنكه.']),
  not_allowed: t(['The card may not be used for this kind of payment.', 'Suggest another card or method.'], ['لا يُسمح باستخدام البطاقة لهذا النوع من العمليات.', 'اقترح بطاقة أو وسيلة أخرى.']),
  authentication: t(['The bank\'s check of the customer (3-D Secure) was not passed.', 'Let the customer try again as a new attempt and finish the bank\'s step.'], ['لم يكتمل تحقّق البنك من العميل (3-D Secure).', 'دع العميل يحاول من جديد كمحاولة جديدة ويُكمل خطوة البنك.']),
  refused: t(['The bank refused and nothing more is known, or nothing more should be said.', 'Suggest another card. Do not tell the customer a guess about the reason.'], ['رفض البنك العملية ولا يُعرف أكثر من ذلك، أو لا ينبغي قول المزيد.', 'اقترح بطاقة أخرى. لا تُخبر العميل بسبب مبني على التخمين.']),
};

/** Only the HTTP gateway answers with these, beside the codes above. */
export const GATEWAY_ERRORS = ['unauthorized', 'origin_not_allowed', 'invalid_json', 'invalid_path', 'body_too_large', 'too_many_requests', 'webhook_forwarding_not_configured', 'webhook_forwarding_failed', 'internal_error'] as const;
