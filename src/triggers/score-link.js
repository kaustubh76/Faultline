/**
 * Pure: would Faultline comment on a newly created dependency? Shared by the issue-link
 * trigger and the sample playground, so both give the same answer. No Forge imports.
 */
export const RISK_TO_COMMENT = 70;
const STRONG = new Set(['blocks', 'depends']);

/**
 * @param result output of analyse() on a snapshot that already contains the new link
 * @param link {from, to, type}
 * @returns {{comment: boolean, reason: string, fault: object|null, requirement: object|null}}
 */
export function newLinkFault(result, link) {
  const requirement = result.requirements.find((r) => r.from === link.from && r.to === link.to) ?? null;
  const fault = result.faultLines.find((f) => f.from === link.from && f.to === link.to) ?? null;
  const no = (reason) => ({ comment: false, reason, fault, requirement });
  if (!requirement) return no('done');
  if (!STRONG.has(link.type ?? requirement.link?.type)) return no('weak-link');
  if (!fault) return no('covered');
  if (!fault.crossTeam) return no('same-team');
  if (fault.risk < RISK_TO_COMMENT) return no('low-risk');
  return { comment: true, reason: 'risky', fault, requirement };
}
