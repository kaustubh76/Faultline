/**
 * Log lines for `forge logs`. Error text can quote what Jira or the graph sent back, so it is
 * scrubbed of account ids, resource ids (ARIs) and email addresses and cut short. Never log
 * payloads, names or comment text.
 */
const SCRUB = [
  [/ari:cloud:[^\s"',)\]]+/g, 'ari:…'],
  [/\b\d{6}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<account>'],
  [/\b[0-9a-f]{24}\b/gi, '<account>'],
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>'],
];

export function scrub(value, max = 300) {
  let s = String(value ?? '');
  for (const [re, to] of SCRUB) s = s.replace(re, to);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** One line: TAG {"json":…}. Errors go to stderr so `forge logs` marks them ERROR. */
export function logLine(tag, fields, level = 'log') {
  console[level](`${tag} ${JSON.stringify(fields)}`);
}
