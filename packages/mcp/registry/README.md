# Registry metadata

`server.json` is ready for the [official MCP registry](https://modelcontextprotocol.io/registry/remote-servers.md). **Nothing has been submitted.** Only the owner submits it.

Before anybody submits it:

1. `https://rails.brdgpay.com/mcp` has to answer from the public internet, which the registry requires of a remote server. It has answered since 2026-12-24.
2. The name `com.brdgpay/bridrail` needs proof that the owner controls `brdgpay.com`, by [DNS](https://modelcontextprotocol.io/registry/authentication.md#dns-authentication). The key for that proof belongs to the owner.
3. `version` has to be the version that runs. A published version cannot be changed.

There is no `packages` entry yet. `bridrail-fintech-mcp` is on npm since 0.2.0, and its `mcpName` is `com.brdgpay/bridrail`, as the registry asks, so the owner can add the entry before submitting. That package is the server that builds a page on the person's own computer. The `remotes` entry here is the read-only documentation server, `@bridrail/mcp`, which is not on npm.

The registry is in preview, and may reset its data. The rules above were read on 2026-12-24.
