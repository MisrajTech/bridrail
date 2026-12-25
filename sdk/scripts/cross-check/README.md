# Do other libraries agree with our signatures?

`check.mjs` gives this library's genuine webhooks and signed requests to `iyzipay`, `@rawasi/payments`,
`@paykernel/gateway-myfatoorah` and `@paykernel/core`, and the same ones with one value changed. They must accept
the first and refuse the second. Every key is invented and nothing is sent anywhere.

It is not part of `npm test`: it runs other people's code. Read what you install first, then:

```sh
mkdir /tmp/cross-check && cd /tmp/cross-check && npm init -y
npm install --ignore-scripts iyzipay @rawasi/payments @paykernel/gateway-myfatoorah @paykernel/core
cp <repository>/scripts/cross-check/check.mjs .
node <repository>/scripts/cross-check/vectors.mjs vectors.json
env -i PATH="$PATH" HOME="$PWD" unshare -rn node check.mjs     # no network, no variables of yours
```

The result of the last run is in [docs/verification](../../docs/verification/signatures-2026-12-23.md).
