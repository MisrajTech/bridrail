// The `html` block takes markup that a person wrote, and a design can come from a link that anybody sent. So this lets
// through a short list of tags for text, one attribute (the address of a link), and turns everything else into text.
const TAGS = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'small', 'span', 'div', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'blockquote', 'code', 'hr', 'a']);
const VOID = new Set(['br', 'hr']);

export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Text of a person's own: entities they wrote stay as they are. */
const asText = (text: string): string => text.replace(/&(?!(?:#\d{1,6}|#x[0-9a-f]{1,6}|[a-z]{2,20});)/gi, '&amp;').replace(/[<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** An address that is safe in a link, a button or a picture, or undefined. */
export function safeAddress(address: string | undefined, picture = false): string | undefined {
  const text = address?.trim();
  if (!text || /[\s"'<>\\\u0000-\u001f]/.test(text)) return undefined;
  if (/^\/(?!\/)|^[#?]/.test(text)) return text;
  return (picture ? /^https:\/\/[\w.-]+/i : /^(?:https?:\/\/[\w.-]+|mailto:|tel:)/i).test(text) ? text : undefined;
}

export function safeHtml(source: string): string {
  const open: string[] = [];
  let out = '';
  let at = 0;
  for (const match of source.matchAll(/<(\/?)([a-z][a-z0-9]*)((?:\s+[^<>]*)?)\s*\/?>/gi)) {
    out += asText(source.slice(at, match.index));
    at = match.index + match[0].length;
    const tag = match[2]!.toLowerCase();
    if (!TAGS.has(tag)) { out += asText(match[0]); continue; }
    if (match[1]) {
      // Close what was opened inside it as well, so that a block can never close an element of the page around it.
      const depth = open.lastIndexOf(tag);
      if (depth >= 0) for (const name of open.splice(depth).reverse()) out += `</${name}>`;
      continue;
    }
    const href = tag === 'a' ? safeAddress(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(match[3]!)?.slice(1).find((part) => part !== undefined)) : undefined;
    if (VOID.has(tag)) { out += `<${tag} />`; continue; }
    out += `<${tag}${href ? ` href="${asText(href)}"` : ''}>`;
    open.push(tag);
  }
  out += asText(source.slice(at));
  return out + open.reverse().map((name) => `</${name}>`).join('');
}
/** Whether `safeHtml` had to change something that the person will miss. */
export const losesMarkup = (source: string): boolean => /<\/?(?!(?:p|br|b|strong|i|em|u|s|small|span|div|ul|ol|li|h[2-4]|blockquote|code|hr|a)\b)[a-z]|\son\w+\s*=|\s(?:style|class|id|src)\s*=|javascript:/i.test(source);
