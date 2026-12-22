/**
 * The Faultline Broker on the public site: Gemini (Google AI Studio) with Faultline's read tools.
 *
 * The same three read actions that back the Rovo agent and the MCP tools in Jira
 * (find-fault-lines, check-coordination, who-to-talk-to) are offered as functions. Gemini decides
 * which to call; Faultline's engine answers; Gemini explains. It can't open bridges: that stays a
 * button with a passcode. Every answer is grounded in tool output, never invented.
 */
const API = 'https://generativelanguage.googleapis.com/v1beta/models';
export const MAX_ROUNDS = 4;      // tool rounds before Gemini must answer in words
export const DEADLINE_MS = 26000; // the server function stops at 30 s
const CALL_MS = 11000;            // one slow model must leave time to fall back to the next
export const COOL_MS = 120000;    // a model that was overloaded or gone is tried last for 2 minutes

const str = (description) => ({ type: 'STRING', description });
const DATASET = str('Leave empty for the live demo Jira site. Use "sample" only when the person asks about the fictional sample org (Northwind Pay).');

export const DECLARATIONS = [
  {
    name: 'find_fault_lines',
    description: 'Lists the dependencies in one Jira space whose owners have little recent contact in Jira (comment threads and @mentions, last 90 days): the congruence score and each open fault line with a 0-100 risk, an explanation and a bridge person. With sprint or epic it covers only that sprint, the backlog or that epic, says when the sprint or epic ends, and flags work waited on that lands too late.',
    parameters: {
      type: 'OBJECT',
      properties: {
        projectKey: str('Jira space key, for example NWPAY. Leave empty for the space the person is looking at.'),
        sprint: str('Only for a sprint or backlog question: "current" (this sprint), "next" (the next sprint) or "backlog" (work not planned into a sprint). Leave empty otherwise.'),
        epic: str('Only for a question about one epic: its work item key, for example MOBL-2. Covers the epic and the work under it.'),
        dataset: DATASET,
      },
    },
  },
  {
    name: 'check_coordination',
    description: 'For one work item: every dependency it has, who owns the other side, whether the two owners are in recent contact in Jira, the risk, and who can bridge them.',
    parameters: { type: 'OBJECT', properties: { issueKey: str('Jira work item key, for example NWPAY-3.'), dataset: DATASET }, required: ['issueKey'] },
  },
  {
    name: 'who_to_talk_to',
    description: 'Before someone starts work on a work item: the people to consult first, riskiest first, with a one-line verdict.',
    parameters: { type: 'OBJECT', properties: { issueKey: str('Jira work item key the work relates to.'), dataset: DATASET }, required: ['issueKey'] },
  },
];

export function sitePrompt(base, { space, spaces }) {
  return `${base.trim()}

On this page you are answering on Faultline's public website, not inside Jira:
- The live data is Faultline's demo Jira site, read through one demo account. Spaces you may read: ${spaces.join(', ')}. The person is looking at space ${space}; use it when they don't name a space. Dependencies often cross into other spaces: when a question names two work items, call the tools with the one in a space you may read.
- There is no "my work" here: every visitor reads as the same demo account, and the tools have no scope "mine". If someone asks about their own work or dependencies, say that in one sentence (inside their own Jira, Faultline answers for them), then answer for the space they're looking at.
- Call the tools for every fact. If a tool returns an error, say what went wrong in one sentence.
- You can't open bridges here. If the person wants one, tell them to press "Open a bridge" on that fault line on this page; it asks for the demo passcode.
- Answer in under 130 words, as plain text. Short lines starting with "- " are fine. Use **bold** only for work item keys and people's names.`;
}

const textOf = (parts) => parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
const brief = (args = {}) => Object.values(args).filter((v) => typeof v === 'string' && v).join(', ').slice(0, 40);
/** A tool call's arguments as the page shows them: string values only, each at most 80 characters. */
const shown = (args) => Object.fromEntries(Object.entries(args && typeof args === 'object' ? args : {})
  .filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v.slice(0, 80)]));

class ChatError extends Error {
  constructor(message, status = 502, retriable = false) { super(message); this.status = status; this.retriable = retriable; }
}

async function generate({ key, model, body, fetchImpl, ms }) {
  let res;
  try {
    res = await fetchImpl(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    });
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new ChatError('The Broker took too long to answer. Try a narrower question, for example about one work item.', 504, true);
    throw new ChatError("The Broker couldn't reach the AI service. Try again in a moment.", 502, true);
  }
  if (res.ok) return res.json();
  const detail = await res.text().catch(() => '');
  console.error(`FAULTLINE_CHAT ${JSON.stringify({ model, gemini: res.status, detail: detail.slice(0, 160) })}`);
  // Overloaded (503), rate-limited (429), failing (5xx) or retired (404): another model may answer.
  if (res.status === 429) throw new ChatError('The Broker is busy right now (the AI service asked it to slow down). Try again in a minute.', 429, true);
  if (res.status === 404) throw new ChatError('The Broker is misconfigured on this site (the AI model was refused).', 502, true);
  if (res.status >= 500) throw new ChatError("The AI service didn't answer. Try again in a moment.", 502, true);
  throw new ChatError('The Broker is misconfigured on this site (the AI model was refused).');
}

/**
 * @param models   Gemini models in order of preference; an overloaded, rate-limited or retired one
 *                 hands over to the next (and is tried last for the next 2 minutes, via `health`)
 * @param history  [{ role: 'user'|'model', text }] with the newest user message last
 * @param tools    { find_fault_lines(args), check_coordination(args), who_to_talk_to(args) }
 * @returns {{ reply: string, used: [{name, target, args, ms, ok}], model: string }}
 *          used: each tool call, with its string arguments (80 characters each), how long the
 *          tool took, and ok: false when it threw or answered { error }
 */
export async function runChat({ key, models, system, history, tools, fetchImpl = fetch, now = () => Date.now(), deadlineMs = DEADLINE_MS, health = new Map() }) {
  const started = now();
  const fresh = (m) => now() - (health.get(m) ?? -Infinity) > COOL_MS;
  const order = [...models.filter(fresh), ...models.filter((m) => !fresh(m))];
  // A retry with the next model reuses what the tools already read: Jira is asked once.
  const memo = new Map();
  const cached = Object.fromEntries(Object.entries(tools).map(([name, fn]) => [name, (args) => {
    const k = JSON.stringify([name, args]);
    if (!memo.has(k)) memo.set(k, fn(args));
    return memo.get(k);
  }]));
  let lastError = null;
  for (const model of order) {
    if (lastError && deadlineMs - (now() - started) < 6000) break;
    try {
      return { ...(await answerWith({ key, model, system, history, tools: cached, fetchImpl, now, started, deadlineMs })), model };
    } catch (e) {
      if (!(e instanceof ChatError) || !e.retriable) throw e;
      health.set(model, now());
      lastError = e;
    }
  }
  throw lastError ?? new ChatError('The Broker ran out of time. Try a narrower question, for example about one work item.', 504);
}

async function answerWith({ key, model, system, history, tools, fetchImpl, now, started, deadlineMs }) {
  const contents = history.map((m) => ({ role: m.role === 'model' ? 'model' : 'user', parts: [{ text: m.text }] }));
  const used = [];
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    const left = deadlineMs - (now() - started);
    if (left < 2500) throw new ChatError('The Broker ran out of time. Try a narrower question, for example about one work item.', 504);
    if (round > 0 && left < 4000) throw new ChatError('The Broker ran out of time. Try a narrower question, for example about one work item.', 504);
    const last = round === MAX_ROUNDS;
    const data = await generate({
      key, model, fetchImpl, ms: Math.min(CALL_MS, left),
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents,
        tools: [{ functionDeclarations: DECLARATIONS }],
        toolConfig: { functionCallingConfig: { mode: last ? 'NONE' : 'AUTO' } },
        generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
      },
    });
    if (data.promptFeedback?.blockReason) return { reply: "I can't help with that one. Ask me about fault lines, dependencies or who to talk to.", used };
    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length || last) {
      const reply = textOf(parts);
      if (reply) return { reply, used };
      if (candidate?.finishReason === 'SAFETY') return { reply: "I can't help with that one. Ask me about fault lines, dependencies or who to talk to.", used };
      throw new ChatError("The Broker didn't come up with an answer. Try asking another way.");
    }
    // Keep Gemini's own turn exactly as sent (it may carry thought signatures it needs back).
    contents.push(candidate.content);
    const responses = [];
    for (const { functionCall: fc } of calls.slice(0, 3)) {
      const fn = Object.hasOwn(tools, fc.name) ? tools[fc.name] : null;
      let result;
      const t0 = now();
      try {
        result = fn ? await fn(fc.args ?? {}) : { error: `There is no tool called ${fc.name}.` };
      } catch (e) {
        result = { error: String(e?.message ?? e) };
      }
      const ok = !result?.error;
      used.push({ name: fc.name, target: brief(fc.args), args: shown(fc.args), ms: now() - t0, ok });
      responses.push({ functionResponse: { name: fc.name, ...(fc.id ? { id: fc.id } : {}), response: { result } } });
    }
    contents.push({ role: 'user', parts: responses });
  }
  throw new ChatError("The Broker didn't come up with an answer. Try asking another way.");
}

export { ChatError };
