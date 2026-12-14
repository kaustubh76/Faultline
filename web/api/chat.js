// /api/chat: see web/core.js and web/gemini.js. Bundled by demo/build.mjs into demo/dist/api/chat.js;
// the Broker's instructions are the same file the Rovo agent uses, inlined at build time.
import PROMPT from '../../assets/agent-prompt.md';
import { vercelRoute } from '../vercel.js';

export default vercelRoute('chat', { prompt: PROMPT });
