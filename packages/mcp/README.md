# Bridrail MCP

**You talk, and it builds your payment page and writes the code in your project.**

You use Codex, Cursor or another coding assistant. You tell it, in Arabic or English, what your checkout should look like and which ways to pay it has. It shows you the page. When you like it, it writes the files into your project, for the languages and frameworks you already use, and runs the tests. You write no code.

```text
You        Build me an Arabic checkout. My customers pay with mada and Apple Pay.
Assistant  Here it is. Arabic first, with mada, Apple Pay and cards.        [picture]
You        Make it green, with rounder corners.
Assistant  Done, and every text can still be read.                          [picture]
You        Good. My shop is in Laravel. Write the code.
Assistant  The files are in your project and the tests pass. Two keys are left for you to enter.
```

MCP is the plug between the assistant and a tool. This is the tool. Installing it means telling your assistant that it exists, once.

[العربية](README.ar.md)

## Set it up in two minutes

You need Node.js 22.13 or later.

**1. Install it.** From npm:

```sh
npm install --global bridrail-fintech-mcp
bridrail-mcp --version
```

**2. Tell your assistant.** Find yours below, in the directory of your project.

**3. Say:** "Build me a checkout."

### Any MCP client

Most assistants read this form from a settings file. The documentation of yours says which file that is:

```json
{ "mcpServers": { "bridrail": { "command": "bridrail-mcp" } } }
```

If the assistant does not start in your project, add `"args": ["--root", "/full/path/of/your/project"]`. The assistants below have a form or a place of their own.

### Codex

In `.codex/config.toml` of your project, which Codex reads once you trust the project:

```toml
[mcp_servers.bridrail]
command = "bridrail-mcp"
cwd = "/full/path/of/your/project"
```

### Cursor

In `.cursor/mcp.json` of your project:

```json
{
  "mcpServers": {
    "bridrail": { "type": "stdio", "command": "bridrail-mcp", "args": ["--root", "${workspaceFolder}"] }
  }
}
```

### Windsurf

Choose *Open MCP config file* in Cascade, add this with the full path of your project, and press refresh:

```json
{
  "mcpServers": {
    "bridrail": { "command": "bridrail-mcp", "args": ["--root", "/full/path/of/your/project"] }
  }
}
```

### VS Code

In `.vscode/mcp.json` of your project. *MCP: List Servers* starts it:

```json
{
  "servers": {
    "bridrail": { "type": "stdio", "command": "bridrail-mcp", "args": ["--root", "${workspaceFolder}"] }
  }
}
```

Newer Copilot setups read `~/.copilot/mcp-config.json` instead. There the list is called `mcpServers`, and `--root` needs the full path.

### Gemini CLI

```sh
gemini mcp add bridrail bridrail-mcp
```

It is kept for this project. `/mcp` shows whether it is connected.

### Zed

In your settings (*zed: open settings file*). A green dot under *Settings → AI → MCP Servers* means that it runs:

```json
{
  "context_servers": {
    "bridrail": { "command": "bridrail-mcp", "args": ["--root", "/full/path/of/your/project"], "env": {} }
  }
}
```

If an app does not find `bridrail-mcp`, write its full path: `which bridrail-mcp` prints it, and `where bridrail-mcp` on Windows. In JSON on Windows, write `\\` for each `\`.

These steps follow each maker's own documentation as it stood on 24 December 2026: [Codex](https://developers.openai.com/codex/mcp), [Cursor](https://cursor.com/docs/mcp), [Windsurf](https://docs.devin.ai/windsurf/plugins/cascade/mcp), [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration), [Gemini CLI](https://geminicli.com/docs/tools/mcp-server), [Zed](https://zed.dev/docs/ai/mcp). The general form is the one in the [MCP documentation](https://modelcontextprotocol.io/docs/develop/connect-local-servers). The server was tested with the official MCP client, not inside each of these apps.

## Five conversations

**From nothing to a page**

> **You:** Build me a checkout. I sell in Kuwait, in Arabic and English.
> **Assistant:** Which provider do you have an account with? In Kuwait there are Tap, MyFatoorah and others.
> **You:** Tap.
> **Assistant:** This is how it looks, in dinars with three decimals. Shall I change something, or write the code?

**In the look of your site**

> **You:** Make it look like the rest of our site.
> **Assistant:** I took the green, the background and the corners from your globals.css. The words on the button were hard to read on that green, so they are white now.

**Your own arrangement**

> **You:** Put the order on one side and the payment on the other. Above it, a picture of our shop.
> **Assistant:** Like this? On a phone the order comes first.
> **You:** Yes. And write "Almost yours" instead of "Your order".

**A second way to pay**

> **You:** Let people pay in 4 with Tabby.
> **Assistant:** Tabby is a second choice now, and the page shows the four amounts. You need an account with Tabby. The name of the key to enter is in .env.example.

**Your orders**

> **You:** Show me today's orders in a table, and this week's as a chart.
> **Assistant:** Both pages are there. They stay closed until we write down who may open them. How do your colleagues sign in?

## What it remembers

Every choice is in one file in your project, `bridrail.design.json`. Close the window, come back next week or change to another assistant, and it goes on from there. The file holds choices only: no key, no customer and no order. Commit it. The visual studio on the site uses the same file.

If you change a file by hand, it stays yours. The assistant is told that it changed, and replaces it only when you say so. A copy of everything that is replaced is in `.bridrail/backup`.

## What it can write

| Page | Next.js, React, Vue, Nuxt, Svelte, Angular, plain HTML |
| --- | --- |
| Server | Next.js, Express, Fastify, NestJS, Hono, Node.js, Laravel, Django, FastAPI, Go, Rails, Spring |

Any page goes with any server. With Laravel, Django, FastAPI, Go, Rails and Spring, the payment gateway of Bridrail runs beside your application. There, asking for an address and a card form inside the page are not available yet.

You also get tests that run without a network, a `.env.example` with the names of the keys, and a short README in your language.

## What it will not do

- **It never takes a key.** Do not paste one into the chat. You enter keys in `.env` yourself, and a call that contains one is refused.
- **It moves no money** and contacts no payment provider.
- **It writes in your project only,** never outside, and never `.env`.
- **It runs three things only:** `npm install`, the type check and the tests, and only when the assistant asks for them.

The provider connectors are Experimental: tested against prepared answers. Before you sell, make a payment, a refund and a webhook with your own test account. The assistant says what is left.

## For the curious: its tools

| Tool | What it does |
| --- | --- |
| `start_design`, `get_design`, `update_design`, `list_options` | Begin, read, change, and see what there is to choose |
| `set_theme`, `edit_layout`, `set_words`, `add_data_view` | Colours, arrangement, words, pages with orders |
| `preview_design` | One HTML file in `.bridrail/`, and a picture if Chrome or Chromium is on the computer |
| `detect_project` | Sees which framework, language and package manager you use |
| `generate_code`, `write_code`, `run_checks` | Shows the files, writes them, proves them |
| `search_docs`, `get_doc`, `list_providers`, `get_provider`, `validate_config`, `simulate_payment`, `explain_error`, `get_changelog` | Answers about the SDK, from documentation that is inside the package |

There are ready beginnings too: `build_checkout`, `restyle_checkout`, `add_provider` and `orders_dashboard`. In many assistants you find them by typing `/`.

Apache-2.0. Bridrail is not affiliated with the providers and products named here.
