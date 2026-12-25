# Publishing

Three packages on npm, always with the same version and in this order, because each one needs the one before it:

| Package | Folder |
| --- | --- |
| `bridrail-fintech` | `sdk` |
| `bridrail-fintech-checkout` | `sdk/packages/checkout` |
| `bridrail-fintech-mcp` | `packages/mcp/npm`, which `pnpm --filter @bridrail/mcp pack:local` writes |

All three are on npm since 0.2.0. What is published is the three files in `vendor/`.

One package for PyPI: `bridrail-fintech`, from `sdk/clients/python`. It is on PyPI since 0.2.0. It needs a new version only when the client itself changes, and then after npm, because it needs the gateway.
The number in the source follows the SDK all the same, so PyPI may skip numbers. Projects that the code generator makes ask for `>=0.2.0,<0.3`.

You need Node.js 22.18 or later, pnpm, Python 3.11 or later, and accounts on npm and PyPI with two-factor authentication.
Run everything here from the root of the repository.

## Once, before the first release

**1. Look at the address of the source.** `repository` and `bugs` in all `package.json` files name
<https://github.com/MisrajTech/bridrail>. The links and pictures of the READMEs on npmjs.com need it, and so does `--provenance`.

**2. See that the names are ours.** The three on npm are, since 0.2.0:

```sh
npm view bridrail-fintech maintainers
npm view bridrail-fintech-checkout maintainers
npm view bridrail-fintech-mcp maintainers
```

On PyPI the name is ours too: <https://pypi.org/project/bridrail-fintech/>.

## Every release

**1. Check.** All of it has to pass:

```sh
pnpm install
(cd sdk && npm ci && npm run check && npm run checkout)   # types, tests, a clean install, budgets, the checkout
(cd sdk && npm run test:clients)                          # the six clients, for the languages you have
pnpm --filter @bridrail/mcp test
node scripts/npm-release.mjs --dry-run
node scripts/pypi-release.mjs --dry-run
```

Read the lists of files. There must be no `.env`, no key and no `node_modules` in them.

**2. Log in,** and look who you are:

```sh
npm login                # opens the browser
npm whoami
```

**3. Publish.** Each script tests again, shows what it would publish and waits until you type `publish`. npm asks for your second
factor, and PyPI for a token, in the terminal:

```sh
node scripts/npm-release.mjs
node scripts/pypi-release.mjs --test     # only when the Python client changed; test.pypi.org first
node scripts/pypi-release.mjs
```

**4. Look at it as a stranger:**

```sh
npm view bridrail-fintech dist-tags
cd "$(mktemp -d)" && npm init -y && npm install bridrail-fintech bridrail-fintech-checkout bridrail-fintech-mcp
PAYMENT_PROVIDER=mock npx --no-install bridrail-fintech pay
npx --no-install bridrail-mcp --version
python3 -m venv .venv && .venv/bin/pip install bridrail-fintech && .venv/bin/python -c "import bridrail"
```

**5. Tag** the commit that you published:

```sh
git tag -a v0.2.1 -m "Bridrail 0.2.1"
git push origin v0.2.1
```

**6. Compare** the files in `vendor/` with the ones on npm: `node scripts/downloads.mjs`.

GitHub runs only the workflows in `.github/workflows` at the root of a repository. `release.yml` in `sdk/.github/workflows` therefore does
nothing until somebody moves it there and adapts its paths. To publish that way later, set up
[trusted publishing](https://docs.npmjs.com/trusted-publishers) for all three packages on npmjs.com, with this repository, the workflow
`release.yml` and the environment `npm`. Then step 5 is the whole release, with provenance and without a token.

## A new version

Set `version` in `sdk/package.json`, `sdk/packages/checkout/package.json`, the six manifests in `sdk/clients/` and
`SERVER_VERSION` of `packages/mcp`, write the changelog, then in `sdk`:

```sh
npm install --package-lock-only && npm install --package-lock-only --prefix packages/checkout
npm run generate && npm run sbom && npm run budgets -- --write
npm run checkout
```

Move the files of the last version from `vendor/` to `vendor/earlier/`, and see with `node scripts/downloads.mjs` that they are the ones on npm. Then pack the
new ones, the SDK and the checkout first, and take their names over in the `package.json` files that have `vendor/` in them:

```sh
(cd sdk && npm pack --pack-destination ../vendor)
(cd sdk/packages/checkout && npm pack --pack-destination ../../../vendor)
pnpm install
```

Run the generators that [AGENTS.md](../AGENTS.md) lists under "Fix the SDK", change the version in the pages and in `badge-status.svg` (`.github/scripts/build-assets.py` draws it), and pack the MCP package last, because it carries the pages:

```sh
pnpm --filter @bridrail/mcp build && pnpm --filter @bridrail/mcp pack:local --tarball ../../vendor
```

`npm-release.mjs` publishes these files, and refuses when they are older than the sources.

## When a name is taken

If `npm view` shows somebody else's package, or `npm publish` answers `E403` with a message about the name, **do not publish under a name that only
looks similar**, and tell your users nothing until it is settled. A scope is yours alone:

1. Make the organization `brdgpay` on npmjs.com, or use your own user name as the scope.
2. Name the packages `@brdgpay/bridrail`, `@brdgpay/bridrail-checkout` and `@brdgpay/bridrail-mcp`. `publishConfig` already makes them public.
3. Change the name in: all three `package.json` files (the one of the MCP package is written by `packages/mcp/scripts/pack.ts`), `peerDependencies` and `devDependencies` of the checkout, every import and `npx`
   in this repository (`grep -rl bridrail-fintech . --exclude-dir=node_modules --exclude-dir=dist`), then `npm run generate`. The
   command `bridrail`, the elements `fr-…` and the variables `BRIDRAIL_…` stay.
4. Run every check again.

If the other package takes your users for a ride, or uses your trademark, npm has a [dispute process](https://docs.npmjs.com/policies/disputes).

## When something went wrong

- **A version number can never be used twice,** not even after it was removed. Publish the fix as the next one.
- Within 72 hours, and while nobody depends on it, `npm unpublish bridrail-fintech@0.2.1` removes a version. Later, or better
  anyway: `npm deprecate bridrail-fintech@0.2.1 "Use 0.2.2: <reason>"`.
- A key that was published is lost. Revoke it at the provider first, then remove the version.

## The other languages

Only the Python client has a release script. The others are used from their source. The names in their manifests are `bridrail`
(crates.io, RubyGems), `bridrail/client` (Packagist), `com.brdgpay.bridrail:bridrail` (Maven Central, which asks you to prove that `brdgpay.com` is
yours) and `rails.brdgpay.com/go` (Go, which needs a page at that address that names the repository). Whether these names are free was not checked.
