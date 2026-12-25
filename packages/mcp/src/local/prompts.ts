// What a person can pick in their agent instead of typing it. Each is a request in plain words.
import { Problem } from '../problem.ts';

interface Argument { name: string; description: string; required: boolean }
interface Prompt { name: string; title: string; description: string; arguments: Argument[]; text: (given: Record<string, string>) => string }
const wish: Argument = { name: 'wish', description: 'What you want, in your own words, in any language.', required: false };
const RULES = `Talk with me in my language, in short sentences, and never about JSON, patches or tool names. Show me a preview after each visible change. Never ask me for a key, a password or a card number, and never write one into a file: tell me the names of the variables, and I enter the values in .env myself. If I paste one, do not use or repeat it, and tell me to replace it at the provider. Say plainly that the provider connectors are experimental, and what I still have to do before I sell.`;
const said = ({ wish: own }: Record<string, string>) => (own ? `\n\nWhat I want: ${own}` : '');

export const localPrompts: Prompt[] = [
  {
    name: 'build_checkout', title: 'Build my checkout', description: 'From nothing to a tested payment page in this project, by talking. ابنِ لي صفحة دفع', arguments: [wish],
    text: (given) => `Build a checkout in this project with me.${said(given)}

1. Call start_design with what I said. Ask me the questions it returns, all in one short message, with the options.
2. Put my answers into the design, call preview_design, look at the picture yourself, and tell me which file to open.
3. Change what I ask for until I am happy.
4. Call generate_code. Tell me in a sentence what will be written, and ask before you replace a file of mine.
5. Call write_code, then run_checks with install, types and tests. Mend what fails.
6. Tell me what is left for me.

${RULES}`,
  },
  {
    name: 'restyle_checkout', title: 'Change how it looks', description: 'New colours, another layout or other words for the checkout of this project. غيّر شكل صفحة الدفع', arguments: [wish],
    text: (given) => `Change how my checkout looks.${said(given)}

1. Call get_design to see what there is.
2. If I want the look of my own site, call set_theme with fromProject. Otherwise use set_theme, edit_layout and set_words.
3. Call preview_design and look at the picture: is every text easy to read, and does it work in Arabic and English?
4. When I am happy, call generate_code, then write_code, then run_checks.

${RULES}`,
  },
  {
    name: 'add_provider', title: 'Add a payment provider', description: 'Another provider, or another way to pay, in the checkout of this project. أضف مزوّد دفع', arguments: [{ name: 'provider', description: 'Such as tabby, tap or moyasar.', required: false }, wish],
    text: (given) => `Add a way to pay to my checkout${given['provider'] ? `: ${given['provider']}` : ''}.${said(given)}

1. Call get_design, and list_options about providers for my country and currency.
2. Call get_provider for the one I want. Tell me what it needs with every order, its limits, and whether I have to enter a webhook address in its dashboard.
3. Add it with update_design. The first in the list is asked first. For instalments set methods.split, with the number from my contract: ask me for it.
4. Call simulate_payment with a made-up order to see which provider would be chosen and why.
5. preview_design, generate_code, write_code, run_checks. Then tell me the names of the new variables.

${RULES}`,
  },
  {
    name: 'orders_dashboard', title: 'Show my orders', description: 'Pages for the shop’s own people: tables, cards, a chart, a timeline. اعرض طلباتي في صفحة', arguments: [wish],
    text: (given) => `Add pages that show the orders of my shop.${said(given)}

1. Ask me what I want to see first: today’s orders, the ones that need a look, or what was taken each day.
2. Call add_data_view for each page.
3. Call preview_design. The orders in it are made up: say so.
4. generate_code, write_code, run_checks.
5. The pages are closed until isStaff is written. Find out how people sign in to this project, propose the check, and write it only after I agreed. Show me that somebody who is not signed in is refused.

${RULES}`,
  },
];
export const listedLocalPrompts = localPrompts.map(({ text: _, ...listed }) => listed);
export function localPrompt(name: string, given: Record<string, string>) {
  const prompt = localPrompts.find((one) => one.name === name);
  if (!prompt) throw new Problem('unknown_prompt', 'There is no prompt with this name.', `Prompts: ${localPrompts.map((one) => one.name).join(', ')}.`);
  const own = Object.fromEntries(Object.entries(given).filter(([key]) => prompt.arguments.some((one) => one.name === key)).map(([key, value]) => [key, String(value).slice(0, 2000)]));
  return { description: prompt.description, messages: [{ role: 'user' as const, content: { type: 'text' as const, text: prompt.text(own) } }] };
}
