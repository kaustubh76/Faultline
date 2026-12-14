/** Plain text from a Jira comment (Atlassian Document Format), for the public site's Activity list. */
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'panel']);

/** @param names accountId -> display name, for mentions Jira stored without their text */
export function adfText(node, names = new Map()) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'mention') {
    const label = node.attrs?.text || names.get(node.attrs?.id) || 'someone';
    return label.startsWith('@') ? label : `@${label}`;
  }
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'emoji') return node.attrs?.text ?? node.attrs?.shortName ?? '';
  const inner = (node.content ?? []).map((c) => adfText(c, names)).join('');
  return BLOCKS.has(node.type) ? `${inner}\n` : inner;
}

export function commentText(body, max = 600, names = new Map()) {
  const s = adfText(body, names).replace(/\n{3,}/g, '\n\n').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
