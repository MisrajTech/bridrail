# Bridrail in the software you already use

[العربية](README.ar.md)

**Experimental**: built, and tested inside the real product with practice payment providers. Not yet used in a live shop. **Recipe**: steps and code, tried as far as that is possible without an account there. **Planned**: not built, with the reason.

| | Kind | Status | How |
| --- | --- | --- | --- |
| [WooCommerce](./woocommerce) | Online stores | Experimental | A WordPress plugin: Bridrail appears as a way to pay, and talks to your gateway from the server. |
| [OpenCart](./opencart) | Online stores | Experimental | An extension you upload in the OpenCart admin. It adds a way to pay and a payment tab on every order. |
| [Medusa](./medusa) | Online stores | Experimental | A payment provider for Medusa v2. The SDK runs inside your Medusa server, so no gateway is needed. |
| [Odoo](./odoo) | ERP | Experimental | A payment provider module: customers pay invoices, orders and payment links in Odoo through your gateway. |
| [ERPNext](./erpnext) | ERP | Experimental | A Frappe app: a Payment Request leads to your own payment page, and a paid one becomes a Payment Entry. |
| [Postman](./generic/postman) | Automation | Experimental | A collection made from the gateway's OpenAPI document. Import it, set the address and the key, and send. |
| [Any website](./generic/embed) | Any page | Experimental | One script tag puts your payment page into any site, in a frame that grows with it. |
| [Next.js](../sdk/examples/nextjs) | Frameworks | Experimental | The SDK runs in your route handlers, and one route serves the whole checkout. |
| [NestJS](../sdk/examples) | Frameworks | Experimental | The SDK runs in a provider of your module, and the webhook handler is mounted before the body parser. |
| [FastAPI](../sdk/clients/python) | Frameworks | Experimental | The Python client talks to the gateway, and the webhook is one dependency of your route. |
| [Shopify](./generic/hosted) | Online stores | Recipe | A manual payment method sends the customer to your own payment page, and your server marks the order as paid. |
| [SAP S/4HANA](./generic) | ERP | Recipe | The relay sends each journal entry as JSON to your integration platform, which posts it to SAP. |
| [Oracle NetSuite](./generic) | ERP | Recipe | The relay sends each journal entry as JSON to a script or middleware of yours, which creates a journalentry record. |
| [Microsoft Dynamics 365 Business Central](./generic) | ERP | Recipe | The relay sends each journal entry as JSON to a flow of yours, which writes the lines into a general journal. |
| [Zoho Books](./generic) | Accounting | Recipe | The relay creates a draft journal in Zoho Books for every payment and refund. |
| [Xero](./generic) | Accounting | Recipe | The relay creates a draft manual journal in Xero for every payment and refund. |
| [QuickBooks Online](./generic) | Accounting | Recipe | The relay creates a journal entry in QuickBooks Online for every payment and refund. |
| [Wafeq](./generic) | Accounting | Recipe | The relay sends each entry as JSON to a script of yours, which creates a manual journal in Wafeq. |
| [Qoyod](./generic) | Accounting | Recipe | The relay writes the entries as CSV or JSON. Your accountant or a script of yours enters them in Qoyod. |
| [Daftra](./generic) | Accounting | Recipe | The relay writes the entries as CSV or JSON. Your accountant or a script of yours enters them in Daftra. |
| [n8n](./generic/n8n) | Automation | Recipe | Import a workflow that checks the webhook, asks the gateway, and passes on what was really paid. |
| [Zapier](./generic) | Automation | Recipe | Let the relay check the webhook first, and send Zapier the finished entry. |
| [Make](./generic) | Automation | Recipe | Let the relay check the webhook first, and send your Make scenario the finished entry. |
| [Mobile app, WebView](./generic/embed) | Any page | Recipe | Your payment page inside an Expo or React Native app, with the provider's page in the system browser. |
| [Laravel](../sdk/clients/php) | Frameworks | Recipe | The PHP client talks to the gateway. A service provider and a webhook middleware come with it. |
| [Adobe Commerce, Magento](https://developer.adobe.com/commerce/php/development/payments-integrations/payment-gateway) | Online stores | Planned | Not built yet. Until then, a module of your own can call the gateway with our PHP client. |
| [PrestaShop](https://devdocs.prestashop-project.org/9/modules/payment/) | Online stores | Planned | Not built yet. Until then, a module of your own can call the gateway with our PHP client. |
| [Salla](https://docs.salla.dev/payments/available-methods) | Online stores | Planned | Salla's public documentation shows no way for an outside app to add a payment method to its checkout. |
| [Zid](https://docs.zid.sa/overview-2536861m0) | Online stores | Planned | Zid describes an interface for payment companies. The payment company has to agree it with Zid. |
| [Wix](https://dev.wix.com/docs/develop-websites/articles/code-tutorials/wix-pay/tutorial-payment-provider-service-plugin) | Online stores | Planned | For your own site, Wix lets you write a payment provider plugin that calls your gateway. |
| [BigCommerce](https://support.bigcommerce.com/articles/en_US/Knowledge/Available-Payment-Gateways) | Online stores | Planned | BigCommerce offers a fixed list of gateways, and Checkout.com on it names Saudi Arabia, the UAE, Egypt and Kuwait. |
| [Squarespace](https://support.squarespace.com/hc/en-us/articles/205811248-Supported-countries-and-currencies-for-Squarespace-Commerce) | Online stores | Planned | Squarespace names Stripe, PayPal and its own payments, and no way to connect another provider. |
| [ExpandCart](https://weaccept.readme.io/docs/expandcart) | Online stores | Planned | ExpandCart's merchants switch on providers from a list. We found no public interface for adding one. |

## One set of money rules

The amount is read from the order on the server. Every attempt has its own key and is written down before anybody is asked. A lost answer never leads to another payment. A webhook is checked on its raw bytes, handled once, and is only a reason to ask the provider. Paid and ready to ship is one step. Every refund has a record and a key of its own. No secret reaches a browser. For PHP these rules are in one place, [`shared/php`](shared/php/src/Till.php).

## Hosted platforms

We looked for a way in on 24 December 2026. **Shopify**: a payment app needs an invitation as Payments Partner, and Shopify says that applications are paused until 1 March 2027. **Wix**: a payment company agrees it with Wix, or you write a plugin for your own site. **Zid**: an interface for payment companies that Zid accepts. **Salla, BigCommerce, Squarespace, ExpandCart**: we found no public way for an outside gateway. For **Zammit** we found no public documentation at all.

## Test

```sh
cd sdk && npm ci && npm run build && cd ../integrations && npm test
```

`testing/gateway.mjs` starts the real gateway with practice providers and can lose answers on purpose. The live tests need a throwaway copy of each product: see each folder.

After a change to the SDK's PHP or Python client run `npm run sync`: shops install one folder, so each carries its own copy.

Names belong to their owners. Bridrail is not affiliated with, or endorsed by, any product named here.
