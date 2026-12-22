/** Plain text from a Jira comment (Atlassian Document Format), for the public site's Activity list. */
const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'panel']);
const CARDS = new Set(['inlineCard', 'blockCard', 'embedCard']);
const ISSUE_URL = /\/browse\/([A-Z][A-Z0-9_]*-\d+)|[?&]selectedIssue=([A-Z][A-Z0-9_]*-\d+)/;

/** A smart link, as Rovo writes work item keys: the key when it points at one, else the URL. */
function cardText(node) {
  const url = String(node.attrs?.url ?? '');
  const m = url.match(ISSUE_URL);
  return m ? (m[1] ?? m[2]) : url;
}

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
  if (CARDS.has(node.type)) return node.type === 'inlineCard' ? cardText(node) : `${cardText(node)}\n`;
  if (node.type === 'status') return node.attrs?.text ?? '';
  const inner = (node.content ?? []).map((c) => adfText(c, names)).join('');
  return BLOCKS.has(node.type) ? `${inner}\n` : inner;
}

export function commentText(body, max = 600, names = new Map()) {
  const s = adfText(body, names).replace(/\n{3,}/g, '\n\n').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
