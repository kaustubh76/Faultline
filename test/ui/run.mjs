// Clicks through the space page (real, sample, empty and failure modes) and the demo site in
// headless Chrome, fails on any unexpected console error, and saves screenshots to test/ui/out/.
// Run with: npm run test:ui
// Against the deployed public site only (read-only): node test/ui/run.mjs --demo-url https://… [--chat]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './cdp.mjs';
import { startLiveSite, PASSCODE } from './live-server.mjs';
import { startServer } from '../../web/dev-server.mjs';
import { createApi } from '../../web/core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'out');
const SITE = pathToFileURL(path.join(out, 'site', 'index.html')).href;
const DEMO = path.resolve(here, '../../demo/dist/index.html');
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const DEMO_URL = arg('--demo-url');

const b = await launch({ ignore: [/fonts\.(googleapis|gstatic)\.com/] });
const shots = [];
let failed = 0;
const q = JSON.stringify;
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const text = (sel) => b.evaluate(`document.querySelector(${q(sel)})?.textContent ?? ''`);
const count = (sel) => b.evaluate(`document.querySelectorAll(${q(sel)}).length`);
const every = (sel, fn) => b.evaluate(`(() => { const els = [...document.querySelectorAll(${q(sel)})]; return els.length > 0 && els.every(${fn}); })()`);
const setValue = (sel, v, ev = 'change') => b.evaluate(`(() => { const el = document.querySelector(${q(sel)}); if ('checked' in el && typeof ${q(v)} === 'boolean') el.checked = ${q(v)}; else el.value = ${q(v)}; el.dispatchEvent(new Event(${q(ev)}, { bubbles: true })); return true; })()`);
const noOverflow = async (w) => ok(await b.evaluate('document.documentElement.scrollWidth') <= w, `page is wider than ${w}px`);
const shot = async (name) => shots.push(await b.screenshot(path.join(out, name)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const callsOf = (name) => b.evaluate(`window.__calls.filter((c) => c[0] === ${q(name)}).length`);
/**
 * Runs fn; the page's own "Faultline …" error logs since `from` are expected, and so are the HTTP
 * statuses in `allow` (Chrome logs every 4xx/5xx answer, for example a wrong passcode's 401).
 */
async function expectErrors(from, fn, allow = []) {
  const n = from;
  await fn();
  await sleep(400); // Chrome reports a failed request's console line a moment later
  const extra = b.errors.splice(n);
  ok(extra.every((e) => /^Faultline /.test(e) || allow.some((re) => re.test(e))), `unexpected console errors: ${extra.join(' | ')}`);
}

async function step(name, fn) {
  try { await fn(); console.log(`✔ ${name}`); } catch (e) { failed++; console.log(`✖ ${name}\n    ${e.message.split('\n')[0]}`); }
}
async function goto(url, opts) {
  await b.open('about:blank');
  await b.open(url, opts);
}

try {
  if (!DEMO_URL) {
  // ---------------- This space (real data through the stand-in bridge) ----------------
  await goto(SITE);
  await step('real mode: score, map with arrows, fault lines', async () => {
    await b.waitFor('document.querySelector("#faults .fl")');
    ok(/%$/.test(await text('#cong')), 'congruence is shown');
    ok(await count('#map g.team') === 5, 'five teams on the map');
    ok(await count('#map path.dep[marker-end], #map path.dep[marker-start]') > 0, 'dependency lines have arrows');
    ok(/^Build [0-9a-f]{7}$/.test(await text('#build')), `footer build stamp: ${await text('#build')}`);
  });
  await step('a bridge that worked shows green, first, even when its dependency is a hair under full coverage', async () => {
    ok(await count('#faults .fl.healed[data-key="PLAT-25>MOB-40"]') === 1, 'the healed row');
    ok(await b.evaluate('document.querySelector("#faults .fl").dataset.key === "PLAT-25>MOB-40"'), 'healed rows come first');
    ok((await text('#nloops')).includes('1 loop closed'), await text('#nloops'));
    await b.click('[data-select="PLAT-25>MOB-40"]');
    await b.waitFor('document.querySelector(\'#case [data-case="PLAT-25>MOB-40"]\')');
    ok((await text('#case')).includes('The bridge worked') && (await text('#case')).includes('To settle: Agree the rate-limit headers'), (await text('#case')).slice(0, 200));
    await b.click('[data-select="IDN-77>PAY-142"]');
  });
  await step('the five-week trend sits beside the score, with a readable label', async () => {
    ok(await b.evaluate('(() => { const s = document.getElementById("spark"); const r = s.getBoundingClientRect(); return getComputedStyle(s).display !== "none" && r.width > 0 && r.height > 0 && !!s.querySelector("polyline"); })()'), 'sparkline on screen (computed, not the property)');
    ok(/over the last 5 weeks/.test(await b.evaluate('document.getElementById("spark").getAttribute("aria-label")')), 'aria-label');
    ok((await text('#status')).includes('read 17 work items and 31 comment threads'), await text('#status'));
  });
  await step('clicking a team shows only its fault lines and fades the rest of the map', async () => {
    await b.click('#map g[data-team="idn"]');
    await b.waitFor('document.querySelector("#focus-chip .fchip")');
    ok(await every('#faults .fl .meta', 'm => m.textContent.includes("Identity")'), 'every row involves Identity');
    ok(await count('#map g.team.dim') >= 1, 'unrelated teams fade');
  });
  await step('Esc shows everything again', async () => {
    await b.key('Escape');
    await b.waitFor('!document.querySelector("#focus-chip .fchip")');
    ok(await count('#map .dim') === 0, 'nothing faded');
  });
  await step('hovering a line shows its tooltip', async () => {
    await b.hoverPath('#map path.hit[data-pair="idn|pay"]');
    await b.waitFor('!document.getElementById("tip").hidden');
    ok((await text('#tip')).includes('Identity and Payments'), `tooltip: ${await text('#tip')}`);
  });
  await step('clicking a line shows only that team pair', async () => {
    await b.click('#map path.hit[data-pair="idn|pay"]');
    await b.waitFor('document.querySelectorAll("#faults .fl").length === 1');
    ok(await count('#faults .fl[data-key="IDN-77>PAY-142"]') === 1, 'the headline fault line');
    ok(await count('#pairs tr.sel') === 1, 'its row in the pairs table is selected');
    await b.click('#focus-chip .fchip');
    await b.waitFor('!document.querySelector("#focus-chip .fchip")');
  });
  await step('keyboard: Enter on a team focuses it and keeps keyboard focus', async () => {
    await b.key('Enter', '#map g[data-team="pay"]');
    await b.waitFor('document.querySelector("#focus-chip .fchip")');
    ok((await text('#focus-chip')).includes('Payments'), 'Payments is focused');
    ok(await b.evaluate('document.activeElement?.dataset?.team === "pay"'), 'focus stays on the team');
    await b.key('Escape');
  });
  await step('the case file opens on the riskiest fault line: anatomy, evidence, risk breakdown, bridge person', async () => {
    await b.click('[data-select="IDN-77>PAY-142"]');
    await b.waitFor('document.querySelector(\'#case [data-case="IDN-77>PAY-142"]\')');
    const d = await text('#case');
    ok(d.includes('Why risk') && d.includes('shared comment threads') && d.includes('Priya Nair'), d.slice(0, 120));
    ok(await count('#case .fx') === 5, 'five risk factors');
    ok(await count('#case .anat.fault .crack') === 2, 'the owners\' talk line is drawn as a crack');
    ok((await text('#case .anat-ev')).includes('no contact in 90 days'), await text('#case .anat-ev'));
    ok(await b.evaluate('document.querySelector(\'[data-select="IDN-77>PAY-142"]\').getAttribute("aria-pressed") === "true"'), 'aria-pressed on the selected row');
    ok(await count('#faults .fl.sel') === 1, 'one selected row');
  });
  await step('keyboard: j and k move through the queue, and the case file follows', async () => {
    const first = await b.evaluate('document.querySelector("#faults .fl.sel").dataset.key');
    await b.key('j', 'body');
    await b.waitFor(`document.querySelector("#faults .fl.sel")?.dataset.key !== ${q(first)}`);
    const second = await b.evaluate('document.querySelector("#faults .fl.sel").dataset.key');
    ok(await count(`#case [data-case="${second}"]`) === 1, 'the case file follows');
    await b.key('k', 'body');
    await b.waitFor(`document.querySelector("#faults .fl.sel")?.dataset.key === ${q(first)}`);
  });
  await step('the deadline says where it comes from, and started work is tagged', async () => {
    const fx = await text('#case .fxs');
    ok(fx.includes('Release Identity 3.2 on 2026-12-16 (IDN-77)'), fx.slice(0, 160));
    ok((await text('.fl[data-key="IDN-77>PAY-142"] .meta')).includes('release Identity 3.2 on 2026-12-16'), 'the meta line too');
    ok(await count('.fl[data-key="IDN-77>PAY-142"] .chip.started') === 1, 'Work started');
    ok((await text('#case')).includes('Work on PAY-142 has started while IDN-77 is still open'), 'and the explanation says so');
  });
  await step('Open a bridge shows what will be posted, takes a "To settle" line, calls the app and shows "Bridge open"', async () => {
    await b.click('[data-bridge="IDN-77>PAY-142"]');
    await b.waitFor('document.querySelector(\'[data-composer="IDN-77>PAY-142"]\')');
    const lede = await text('[data-composer="IDN-77>PAY-142"] .composer-lede');
    ok(lede.includes('one comment on IDN-77') && lede.includes('Priya Nair') && lede.includes('15-minute sync'), lede);
    ok(!(await b.evaluate('window.__calls.some((c) => c[0] === "openBridge")')), 'nothing is posted before you confirm');
    await setValue('[data-composer="IDN-77>PAY-142"] input[name=agenda]', 'Agree the token format before the release', 'input');
    await b.click('[data-post="IDN-77>PAY-142"]');
    await b.waitFor('document.querySelector(\'.fl[data-key="IDN-77>PAY-142"] .chip.open\')');
    const call = await b.evaluate('window.__calls.find((c) => c[0] === "openBridge")?.[1]');
    ok(call?.from === 'IDN-77' && call?.to === 'PAY-142' && call?.agenda === 'Agree the token format before the release', JSON.stringify(call));
    ok((await text('#case .tl')).includes('Bridge opened'), 'the timeline shows it');
    ok((await text('#case')).includes('To settle: Agree the token format'), 'and what is to be settled');
    ok(await count('.fl[data-key="IDN-80>MOB-35"] .chip.nudged') === 1, 'a stored bridge shows its state');
  });
  await step('tabs: Ship window reads the current sprint and puts late dependencies first', async () => {
    await b.click('[data-tab="ship"]');
    ok(!(await b.evaluate('document.getElementById("view-ship").hidden')) && await b.evaluate('document.getElementById("view-triage").hidden'), 'one view at a time');
    await b.waitFor('document.querySelector("#runway .lane")');
    ok(await b.evaluate('window.__calls.some((c) => c[0] === "projectFaults" && c[1]?.sprint === "current")'), 'asked for the current sprint');
    ok((await text('#runway .rw-sum')).includes('Payments sprint 14'), await text('#runway .rw-sum'));
    ok(await count('#runway .lane.late') >= 1 && await b.evaluate('document.querySelector("#runway .lane").classList.contains("late")'), 'late lanes first');
    ok(await count('#runway .lane.tight') >= 1, 'a blocker due on the last day is tight, not fine');
    ok(await count('#runway .lane.healed') === 1, 'the bridge that worked has a green lane');
    ok((await text('#runway .rw-sprint')).includes('Payments sprint 14') && (await text('#runway .rw-sum')).includes('still open on the last day'), await text('#runway .rw-sum'));
    await b.click('[data-sprint="next"]');
    await b.waitFor('window.__calls.some((c) => c[0] === "projectFaults" && c[1]?.sprint === "next")');
    await b.click('[data-sprint="current"]');
  });
  await step('tabs: Teams shows the seams; Agents draws the agent surface from the manifest', async () => {
    await b.click('[data-tab="teams"]');
    ok(await count('#seams .seam') >= 1, 'team seams');
    ok((await text('#seams')).includes('Identity ↔ Payments') || (await text('#seams')).includes('Payments ↔ Identity'), await text('#seams'));
    await b.click('[data-tab="agents"]');
    ok(await count('#caps .cap-node') === 12, `nodes: ${await count('#caps .cap-node')}`);
    ok((await text('#agent-hero .elig')).replace(/\s+/g, ' ').includes('rovo:skill ×3'), await text('#agent-hero .elig'));
    ok(await count('#agent-hero .elig li.ok') === 4, 'every module ticked from the manifest');
    await b.waitFor('document.querySelectorAll("#caps .cap-wires path").length > 0');
    ok(await count('#caps .cap-wires path.lit') >= 4, `lit wires: ${await count('#caps .cap-wires path.lit')}`);
    ok(await count('#loop .lrow') >= 3, `bridges in the loop: ${await count('#loop .lrow')}`);
    ok(await b.evaluate('document.querySelector("#loop .lrow").dataset.key === "PLAT-25>MOB-40"'), 'the closed loop first');
    ok((await text('#loop')).includes('closed in 4 h'), await text('#loop .lrows'));
    ok(await count('#skills .skill') === 3, 'three skill cards');
    await b.click('[data-skill-try="review-sprint-coordination"]');
    ok(await b.evaluate('window.__calls.some((c) => c[0] === "rovo.open" && /derail the current sprint/.test(c[1]?.prompt))'), 'a skill asks the Broker in Rovo');
    await b.click('[data-cap="action:open-bridge"]');
    ok((await text('#caps .cap-detail')).includes('CREATE') && (await text('#caps .cap-detail')).includes('confirms'), await text('#caps .cap-detail'));
    ok(await count('#caps .cap-node.dim') > 0 && await count('#caps .cap-node:not(.dim)') >= 4, 'it lights up what calls it');
    ok(await count('#caps [data-try]') === 0, 'no live console inside Jira');
    ok((await b.evaluate('document.getElementById("manifest-excerpt").textContent')).includes('faultline-broker'), 'the manifest excerpt');
    await b.key('ArrowLeft', '#tab-agents');
    ok(await b.evaluate('document.getElementById("tab-teams").getAttribute("aria-selected") === "true"'), 'arrow keys move between tabs');
    await b.click('[data-tab="triage"]');
  });
  await step('layer toggles redraw the map', async () => {
    await b.click('[data-layer="talk"]');
    ok(await count('#map path.dep') === 0 && await count('#map path.talk') > 0, 'talk only');
    await b.click('[data-layer="deps"]');
    ok(await count('#map path.talk') === 0 && await count('#map path.dep') > 0, 'dependencies only');
    await b.click('[data-layer="both"]');
  });
  await step('filters: high risk only, and covered dependencies', async () => {
    await b.click('[data-filter="high"]');
    ok(await every('#faults .fl .ring-num', 'r => Number(r.textContent) >= 70'), 'only risk 70+');
    ok(await count('#faults .fl') < await b.evaluate('document.getElementById("tabn-triage").textContent * 1 + 1'), 'fewer rows than open fault lines');
    await b.click('[data-tile="soon"]');
    ok(await b.evaluate('document.querySelector(\'[data-filter="soon"]\').getAttribute("aria-pressed") === "true"'), 'a header tile filters the queue');
    await b.click('[data-filter="all"]');
    await setValue('#show-covered', true);
    ok(await count('#faults .fl.covered') > 0, 'covered rows appear');
    await setValue('#show-covered', false);
  });
  await step('the coding-agent card: MCP command for this app, and the skill copies or shows', async () => {
    ok(/^claude mcp add --transport http faultline https:\/\/mcp\.atlassian\.com\/forge\/[0-9a-f-]{36}$/.test(await text('#mcp-cmd')), await text('#mcp-cmd'));
    await b.click('#skill-copy');
    await b.waitFor('window.__calls.some((c) => c[0] === "flag" && /SKILL.md copied|Text selected/.test(c[1]))');
    const shown = await b.evaluate('!document.getElementById("skill-text").hidden');
    if (shown) ok((await b.evaluate('document.getElementById("skill-text").value')).startsWith('---\nname: faultline'), 'the skill text is there to copy');
    const skill = await b.evaluate('document.getElementById("skill-text").value');
    ok(skill.includes('https://mcp.atlassian.com/forge/') && !/<[\w-]*uuid[\w-]*>/.test(skill), 'the copied skill carries the real MCP URL, no placeholder');
  });
  await step('screenshot: real mode, 1280 px', async () => { await shot('real-1280.png'); });
  await step('real mode at 400 px fits the screen', async () => {
    await b.resize(400);
    await noOverflow(400);
    await shot('real-400.png');
    await b.resize(1280);
  });

  await step('Copy summary: the list as plain text, ready for a standup', async () => {
    await b.click('#copy-summary');
    await b.waitFor('window.__calls.some((c) => c[0] === "flag" && /Summary copied|Text selected/.test(c[1]))');
    const s = await b.evaluate('document.getElementById("summary-text").value');
    ok(s.startsWith('Faultline: this space, '), s.slice(0, 60));
    ok(s.includes('IDN-77 blocks PAY-142: risk 93, not talking') && s.includes('Bridge: Priya Nair'), s);
    ok(s.includes('Release Identity 3.2 on 2026-12-16 (IDN-77). Work started.'), 'deadline and started work');
    ok(!/<|comment thread/.test(s), 'plain text, no counts');
  });
  await step('My work: your own work items and their dependencies, with Refresh', async () => {
    await b.click('[data-mode="mine"]');
    await b.waitFor('window.__calls.some((c) => c[0] === "myFaults") && document.querySelector("#faults .fl") && document.getElementById("status").textContent.includes("Your open work items")');
    ok(await b.evaluate('document.querySelector(\'[data-mode="mine"]\').getAttribute("aria-pressed") === "true"'), 'pressed');
    ok((await text('#headline')).includes('IDN-77 blocks PAY-142 across Identity and Payments'), await text('#headline'));
    ok(await every('#faults .fl', 'el => el.dataset.key.includes("PAY-142")'), 'only dependencies of your work item');
    ok(await b.evaluate('getComputedStyle(document.getElementById("refresh")).display !== "none"'), 'Refresh on screen');
    await b.click('#refresh');
    await b.waitFor('window.__calls.some((c) => c[0] === "myFaults" && c[1]?.force === true)');
    await b.waitFor('document.querySelector("#faults .fl")');
    await b.click('#copy-summary');
    await b.waitFor('document.getElementById("summary-text").value.startsWith("Faultline: my work, ")');
    await b.click('[data-mode="real"]');
    await b.waitFor('document.querySelector("#faults .fl") && !document.getElementById("status").textContent.includes("Your open work items")');
    ok(await b.evaluate('document.getElementById("summary-text").hidden'), 'switching mode puts the summary away');
  });

  // ---------------- Sample org and the playground ----------------
  let startCong = '';
  await step('low-risk fault lines are hidden until "Show covered and low-risk"', async () => {
    await b.click('[data-mode="sample"]');
    await b.waitFor('!document.getElementById("playground").hidden');
    ok(await count('#faults .fl[data-key="PLAT-25>MOB-40"]') === 0, 'risk 18 hidden by default');
    await setValue('#show-covered', true);
    ok(await count('#faults .fl[data-key="PLAT-25>MOB-40"]') === 1, 'shown with the toggle');
    await setValue('#show-covered', false);
    await b.click('[data-mode="real"]');
    await b.waitFor('document.querySelector("#faults .fl") && document.getElementById("playground").hidden');
  });
  await step('Sample org: banner, playground and the sample map', async () => {
    await b.click('[data-mode="sample"]');
    await b.waitFor('!document.getElementById("playground").hidden && !document.getElementById("sample-banner").hidden');
    startCong = await text('#cong');
    ok(await b.evaluate('getComputedStyle(document.getElementById("refresh")).display === "none"'), 'Refresh is not shown for sample data');
    ok(await count('#map g.team') === 5, 'five sample teams');
    ok((await text('#pg-term')).includes('Mei Chen'), 'the agent view names Mei Chen for PAY-142');
    ok(await b.evaluate('(() => { const s = document.getElementById("spark"); return getComputedStyle(s).display !== "none" && s.getBoundingClientRect().width > 0; })()'), 'the trend shows for the sample too');
  });
  await step('a sample bridge: comment, reply, the line heals and congruence rises', async () => {
    await b.click('[data-bridge="IDN-77>PAY-142"]');
    await b.waitFor('document.querySelector(\'#case .cmt.app\')');
    ok((await text('#case .cmt.app')).includes("haven't been in touch"), 'the real bridge comment text');
    await b.waitFor('document.querySelector(\'.fl.healed[data-key="IDN-77>PAY-142"]\')', 4000);
    ok(await count('#case .cmt') === 2, 'the reply is in the thread');
    ok(await count('#case .anat.healed .talkline') === 1, 'the crack is a solid line now');
    const after = await text('#cong');
    ok(parseInt(after, 10) > parseInt(startCong, 10), `congruence ${startCong} → ${after}`);
    ok(await b.evaluate('[...document.querySelectorAll("#pairs tr")].some((r) => r.textContent.includes("Identity ↔ Payments") && r.textContent.includes("Covered"))'), 'the pair is covered in the table');
  });
  await step('an agent-owned bridge loops in the accountable human', async () => {
    await b.click('[data-select="PLAT-12>MOB-31"]');
    await b.waitFor('document.querySelector(\'[data-bridge="PLAT-12>MOB-31"]\')');
    ok((await text('#case .anat-person')).includes('Zoe Laurent') && (await text('#case .anat-person')).includes('accountable'), 'the anatomy names the accountable human');
    await b.click('[data-bridge="PLAT-12>MOB-31"]');
    await b.waitFor('document.querySelector(\'.fl[data-key="PLAT-12>MOB-31"] .chip.looped-in\')', 4000);
    ok((await text('#case .thread')).includes('Zoe Laurent'), 'Zoe replies');
  });
  await step('adding a risky dependency shows the trigger verdict and a new row', async () => {
    await setValue('#pg-from', 'PLAT-12');
    await setValue('#pg-to', 'IDN-77');
    await b.evaluate('document.getElementById("add-link").requestSubmit()');
    await b.waitFor('!document.getElementById("pg-out").hidden');
    ok(await count('#pg-out.verdict.bad') === 1, 'a "would comment" verdict');
    ok((await text('#pg-out')).includes('would comment on IDN-77'), await text('#pg-out'));
    ok(await count('#faults .fl[data-key="PLAT-12>IDN-77"]') === 1, 'the new row');
    await b.evaluate('document.getElementById("add-link").requestSubmit()');
    ok((await text('#pg-out')).includes('already exists'), 'duplicates are refused');
  });
  await step('the coding-agent view follows the picked work item', async () => {
    await setValue('#pg-agent', 'PLAT-12');
    ok((await text('#pg-term')).includes("Zoe Laurent, accountable for the agent's MOB-31"), await text('#pg-term'));
  });
  await step('screenshot: sample org after bridges, 1280 px', async () => { await shot('sample-1280.png'); });
  await step('Reset puts the sample back', async () => {
    await b.click('#pg-reset');
    ok(await count('#faults .fl.healed') === 0, 'no healed rows');
    ok(await text('#cong') === startCong, `congruence back to ${startCong}`);
    ok(await b.evaluate('document.getElementById("pg-out").hidden'), 'verdict cleared');
  });
  await step('sample org at 400 px fits the screen', async () => {
    await b.resize(400);
    await b.click('[data-select="IDN-77>PAY-142"]');
    await noOverflow(400);
    await shot('sample-400.png');
    await b.resize(1280);
  });

  // ---------------- Empty space ----------------
  await goto(`${SITE}#empty`);
  await step('an empty space explains itself and offers the sample org', async () => {
    await b.waitFor('document.querySelector("#faults .empty")');
    ok((await text('#faults')).includes('Nothing to coordinate yet'), 'empty message');
    await b.click('#try-sample');
    await b.waitFor('!document.getElementById("sample-banner").hidden');
  });

  await goto(`${SITE}#mine-empty`);
  await step('My work with nothing to coordinate says so', async () => {
    await b.waitFor('document.querySelector("#faults .fl")');
    await b.click('[data-mode="mine"]');
    await b.waitFor('(document.getElementById("faults").textContent || "").includes("Nothing to coordinate on your work")');
    ok((await text('#headline')).includes('None of your open work items has a dependency'), await text('#headline'));
  });

  // ---------------- Slow loads, failures and odd data ----------------
  await goto(`${SITE}#slow`);
  await step('switching to Sample org while "This space" loads: the late answer is dropped', async () => {
    await b.waitFor('document.getElementById("status").textContent.startsWith("Reading")');
    await b.click('[data-mode="sample"]');
    await b.waitFor('!document.getElementById("playground").hidden');
    await sleep(3500);
    ok(!(await b.evaluate('document.getElementById("sample-banner").hidden')), 'still the sample org');
    ok((await text('#status')).startsWith('Sample data'), `status: ${await text('#status')}`);
    ok(await count('#faults .empty') === 0, 'no error card');
  });
  await step('switching back to "This space" clears the sample map while it loads', async () => {
    await b.click('[data-mode="real"]');
    ok(await count('#map g.team') === 0, 'no sample map left on screen');
    ok(await b.evaluate('document.getElementById("playground").hidden'), 'no playground');
    await b.waitFor('document.querySelector("#faults .fl")', 6000);
    ok(await count('#map g.team') === 5, 'the real map arrives');
  });

  await goto(`${SITE}#error`);
  await step('a resolver error: plain message, Try again, and the sample org', async () => {
    await b.waitFor('document.querySelector("#faults .empty.err")');
    ok((await text('#faults')).includes("didn't let Faultline read"), await text('#faults'));
    ok(await count('#map g.team') === 0 && await text('#cong') === '–', 'nothing stale on screen');
    const n = await callsOf('projectFaults');
    await b.click('#retry');
    await b.waitFor(`window.__calls.filter((c) => c[0] === "projectFaults").length === ${n + 1}`);
    await b.waitFor('document.querySelector("#faults .empty.err")');
    ok(await callsOf('clientError') === 0, 'the backend already logged it; the page does not report it twice');
    await shot('error-1280.png');
    await b.click('#try-sample');
    await b.waitFor('!document.getElementById("sample-banner").hidden');
  });

  let from = b.errors.length;
  await goto(`${SITE}#reject`);
  await step('a failed call is reported to the app logs, with the build', () => expectErrors(from, async () => {
    await b.waitFor('document.querySelector("#faults .empty.err")');
    await b.waitFor('window.__calls.some((c) => c[0] === "clientError")');
    const c = await b.evaluate('window.__calls.find((c) => c[0] === "clientError")[1]');
    ok(c.where === 'load' && c.mode === 'real' && /^[0-9a-f]{7}$/.test(c.build), JSON.stringify(c));
    ok(await count('#retry') === 1, 'Try again');
  }));

  from = b.errors.length;
  await goto(`${SITE}#boom`);
  await step('data that breaks the drawing shows the error card, not half a page', () => expectErrors(from, async () => {
    await b.waitFor('document.querySelector("#faults .empty.err")');
    await b.waitFor('window.__calls.some((c) => c[0] === "clientError" && c[1].where === "render")');
    ok(await count('#map g.team') === 0, 'no half-drawn map');
  }));

  await goto(`${SITE}#messy`);
  await step('messy real data: 12 spaces, unassigned work, missing dates, HTML in names', async () => {
    await b.waitFor('document.querySelector("#faults .fl")');
    ok(await count('#map g.team') <= 10, `${await count('#map g.team')} teams on the map`);
    await setValue('#show-covered', true);
    await b.evaluate('[...document.querySelectorAll("[data-select]")].map((x) => x.dataset.select).forEach((k) => document.querySelector(`[data-select="${CSS.escape(k)}"]`)?.click())');
    ok(await count('#case .case-in') === 1, 'a case file for the last one selected');
    await b.click('[data-tab="ship"]');
    await b.waitFor('document.querySelector("#runway .lane")');
    await b.click('[data-tab="triage"]');
    ok(!(await b.evaluate('window.__pwned === 1 || !!document.querySelector("#main img")')), 'names are escaped');
    ok(await count('#faults .empty.err') === 0 && await callsOf('clientError') === 0, 'no error');
    await shot('messy-1280.png');
  });
  }

  // ---------------- The public site, live (demo/dist + /api on the mock Jira) ----------------
  if (DEMO_URL) {
    // The deployed site: read-only checks. Nothing is posted; one real Broker question with --chat.
    await goto(DEMO_URL);
    await step('deployed site: the live page reads the demo Jira site', async () => {
      await b.waitFor('document.querySelector("#faults .fl, #faults .empty")', 40000);
      ok(await count('#faults .empty.err') === 0, `error card: ${await text('#faults')}`);
      ok((await text('#status')).includes('from the demo Jira site'), await text('#status'));
      ok(await count('#space-pick option') >= 1, 'the space picker is filled');
      console.log(`    ${await text('#status')}`);
    });
    await step('deployed site: a real work item with its comments', async () => {
      await b.waitFor('document.getElementById("issue-crumb").textContent.includes("Live from Jira")', 30000);
      ok((await text('#issue-panel')).length > 0, 'the panel is drawn');
    });
    if (process.argv.includes('--chat')) {
      await step('deployed site: the Broker answers through Faultline\'s tools (real Gemini)', async () => {
        await b.click('#starters [data-starter]');
        await b.waitFor('document.querySelector("#chat .used, #chat .bubble.err")', 40000);
        ok(await count('#chat .bubble.err') === 0, `Broker error: ${await text('#chat')}`);
        console.log(`    ${(await text('#chat .bubble.b:last-child')).slice(0, 160)}`);
      });
    }
    await step('deployed site: noindex and a build stamp', async () => {
      ok(await count('meta[name="robots"][content="noindex"]') === 1, 'noindex');
      ok(/^Build [0-9a-f]{7}$/.test(await text('#build')), `build: ${await text('#build')}`);
      console.log(`    site ${await text('#build')}`);
    });
    // The video's backup shot for the bridge moment: it must work on the live URL, and post nothing.
    await step('deployed site: a Sample org bridge on PAY-142 opens, Mei replies, the line heals, nothing is posted', async () => {
      const key = 'IDN-77>PAY-142';
      await b.click('[data-mode="sample"]');
      await b.waitFor(`document.querySelectorAll("#map g.team").length === 5 && !!document.querySelector('[data-bridge="${key}"]')`, 15000);
      ok(!(await b.evaluate('document.getElementById("sample-banner").hidden')), 'the sample banner says so');
      ok((await text(`[data-bridge="${key}"]`)).includes('Priya Nair'), `the button names the bridge person: ${await text(`[data-bridge="${key}"]`)}`);
      const before = await text('#cong');
      await b.click(`[data-bridge="${key}"]`);
      await b.waitFor(`document.querySelector('#case .cmt.app')`, 4000);
      ok((await text('#case .cmt.app')).includes("haven't been in touch"), 'the bridge comment text');
      await b.waitFor(`document.querySelector('.fl.healed[data-key="${key}"]')`, 6000);
      ok(await count('#case .cmt') === 2, 'the reply is in the thread');
      ok((await text('#case')).includes('Mei Chen'), 'Mei Chen is in the thread');
      const after = await text('#cong');
      ok(parseInt(after, 10) > parseInt(before, 10), `congruence ${before} → ${after}`);
      const calls = await b.evaluate('performance.getEntriesByType("resource").map((e) => new URL(e.name).pathname).filter((p) => p.startsWith("/api/")).join(" ")');
      ok(calls.includes('/api/space'), `the page's own calls are visible to this check: ${calls}`);
      ok(!calls.includes('/api/bridge'), `nothing was posted: no call to /api/bridge (${calls})`);
      console.log(`    sample bridge: congruence ${before} → ${after}`);
      await b.click('[data-mode="real"]');
      await b.waitFor('document.getElementById("status").textContent.includes("from the demo Jira site")', 30000);
    });
    await step('screenshot: site-live, 1280 px and 400 px', async () => {
      await shot('site-live-1280.png');
      await b.resize(400);
      await noOverflow(400);
      await shot('site-live-400.png');
    });
  } else if (fs.existsSync(DEMO)) {
    const live = await startLiveSite();
    try {
      const ledger = live.keyOf('Move ledger writes');
      const replicas = live.keyOf('Ledger read replicas');
      await goto(live.url);
      await step('site: the real space page reads the demo Jira through the site\'s server', async () => {
        await b.waitFor('document.querySelector("#faults .fl")', 15000);
        ok((await text('#status')).includes('from the demo Jira site'), await text('#status'));
        ok(await b.evaluate('document.getElementById("space-pick").value') === 'NWPAY', 'the space picker shows NWPAY');
        ok(await count('#space-pick option') === 3, 'three spaces to pick');
        ok(await b.evaluate('getComputedStyle(document.querySelector("[data-mode]").closest(".seg")).display !== "none"'), 'This space / Sample org switch on screen');
        ok(await b.evaluate('getComputedStyle(document.getElementById("refresh")).display !== "none"'), 'Refresh on screen');
        ok((await text('#case')).includes('priya'), 'the bridge person from the real cast');
        ok(await b.evaluate('getComputedStyle(document.querySelector("#main .brand")).display === "none"'), 'one brand: the instrument bar');
      });
      await step('site: the first screen says what this is, with live proof and three ways in', async () => {
        await b.waitFor('document.querySelectorAll("#proof button").length >= 1');
        ok((await text('#proof')).includes('fault line'), await text('#proof'));
        await b.click('[data-band="agent"]');
        await b.waitFor('document.getElementById("tab-agents").getAttribute("aria-selected") === "true" && location.hash === "#/agents"');
        await b.evaluate('location.hash = "#/ship"');
        await b.waitFor('document.getElementById("tab-ship").getAttribute("aria-selected") === "true"');
        await b.click('[data-band="riskiest"]');
        await b.waitFor('document.getElementById("tab-triage").getAttribute("aria-selected") === "true"');
        ok(await count('#faults .fl.sel') === 1, 'the riskiest is selected');
      });
      await step('site: the work item is real, with its fields and its comments from Jira', async () => {
        await b.waitFor(`document.getElementById("issue-title").textContent === "Move ledger writes to idempotency keys"`, 10000);
        ok((await text('#issue-crumb')).includes('Live from Jira'), 'labelled live');
        ok((await text('#issue-fields')).includes('Is blocked by'), 'the blocker');
        ok((await text('#issue-panel')).includes('Risk'), 'the panel shows the fault line');
        await setValue('#item-pick', replicas);
        await b.waitFor('document.querySelectorAll("#activity .cmt").length === 3', 10000);
        ok((await text('#activity')).includes('replica lag numbers'), 'the real thread');
        ok((await text('#issue-panel')).includes('Covered'), 'that one is covered');
        await setValue('#item-pick', ledger);
        await b.waitFor(`document.getElementById("issue-title").textContent.startsWith("Move ledger")`, 10000);
      });
      await step('site: the Broker answers through Faultline\'s tools', async () => {
        await b.click('#starters [data-starter]');
        await b.waitFor('document.querySelector("#chat .used")', 10000);
        ok((await text('#chat .used')).includes('find-fault-lines'), await text('#chat .used'));
        ok((await text('#chat')).includes('Congruence'), 'an answer from the tool output');
        ok((await text('#chat .trace')).includes('find-fault-lines') && /\d+ ms/.test(await text('#chat .trace')), `the trace: ${await text('#chat .trace')}`);
        ok(!(await b.evaluate('document.getElementById("broker").hidden')), 'the Broker drawer opened');
        ok(await count('#chat .bubble.b b') > 0, '**bold** is rendered, safely');
      });
      await step('site: your own question, and "Ask the Broker" on a fault line', async () => {
        await setValue('#q', `Who should I talk to before I start ${ledger}?`, 'input');
        await b.evaluate('document.getElementById("ask").requestSubmit()');
        await b.waitFor('document.querySelectorAll("#chat .used").length === 2', 10000);
        ok((await text('#chat')).includes('who-to-talk-to'), 'the consult tool');
        await b.click('#case [data-ask]');
        await b.waitFor('document.querySelectorAll("#chat .used").length === 3', 10000);
        ok(await b.evaluate('document.getElementById("q").value === ""'), 'the box is cleared');
      });
      await step('site: a bridge asks for the passcode; a wrong one posts nothing; the right one posts two real comments', () => expectErrors(b.errors.length, async () => {
        const before = live.comments();
        await b.click('#issue [data-panel-bridge]');
        await b.waitFor('document.getElementById("pass-dlg").open');
        await b.evaluate('(() => { const d = document.getElementById("pass-dlg"); d.querySelector("input").value = "wrong"; d.querySelector("button[value=ok]").click(); })()');
        await b.waitFor('document.getElementById("pass-dlg").open && document.querySelector("[data-pass-msg]").textContent.includes("not right")');
        ok(live.comments() === before, 'a wrong passcode posts nothing');
        await b.evaluate(`(() => { const d = document.getElementById("pass-dlg"); d.querySelector("input").value = ${q(PASSCODE)}; d.querySelector("button[value=ok]").click(); })()`);
        await b.waitFor('document.getElementById("issue-panel").textContent.includes("Bridge open")', 10000);
        ok(live.comments() === before + 2, `comments: ${live.comments() - before}`);
        ok((await text('#activity')).includes('through Faultline'), 'the bridge comment shows in Activity');
        await b.waitFor('document.querySelector("#faults .fl") && document.getElementById("faults").textContent.includes("Bridge open")', 15000);
        await sleep(1500); // the page's re-read after the bridge redraws the panel: it must keep the bridge
        ok((await text('#issue-panel')).includes('Bridge open'), `panel after the page re-read: ${await text('#issue-panel')}`);
      }, [/status of 401 .*\/api\/bridge/]));
      await step('screenshot: site, 1280 px', async () => { await shot('site-1280.png'); });
      await step('site: when the other owner replies, the dependency turns covered', async () => {
        await live.cast('reply', '--both');
        await setValue('#item-pick', replicas);
        await b.waitFor('document.querySelectorAll("#activity .cmt").length === 3', 10000);
        await setValue('#item-pick', ledger);
        await b.waitFor('document.getElementById("issue-panel").textContent.includes("Connected")', 10000);
        ok((await text('#issue-panel')).includes('Every dependency is covered'), await text('#issue-panel'));
        ok((await text('#activity')).includes('happy to sync'), "Mei's real reply");
      });
      await step('site: the Agents console runs a read action exactly as an agent would', () => expectErrors(b.errors.length, async () => {
        await b.click('#close-broker');
        await b.click('[data-tab="agents"]');
        await b.click('[data-cap="action:who-to-talk-to"]');
        await b.click('[data-try="who-to-talk-to"]');
        await b.waitFor('document.getElementById("c-meta").textContent.startsWith("200")', 10000);
        ok((await text('#c-out')).includes('"consult"'), (await text('#c-out')).slice(0, 120));
        await setValue('#c-in-issueKey', 'NWPAY-999', 'input');
        await b.evaluate('document.getElementById("console-form").requestSubmit()');
        await b.waitFor('document.getElementById("c-meta").textContent.startsWith("Not found")', 10000);
        ok((await text('#c-out')).includes("doesn't exist"), await text('#c-out'));
        ok(await b.evaluate('location.hash === "#/agents"'), 'the view is in the URL');
        const before = await count('#chat .used');
        await b.click('[data-skill-try="check-dependencies-before-work"]');
        await b.waitFor(`document.querySelectorAll("#chat .used").length === ${before + 1}`, 10000);
        ok((await text('#chat')).includes('who-to-talk-to'), 'a skill card asks the Broker its question');
        await b.click('#close-broker');
      }, [/status of 404 .*\/api\/tool/]));
      await step('site: ⌘K jumps to a view', async () => {
        await b.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }))');
        await b.waitFor('document.getElementById("palette").open');
        await setValue('#palette-q', 'ship window', 'input');
        await b.key('Enter', '#palette-q');
        await b.waitFor('!document.getElementById("palette").open && document.getElementById("tab-ship").getAttribute("aria-selected") === "true"');
        await b.waitFor('document.querySelector("#runway .lane, #runway .rw-sum")', 10000);
        await b.click('[data-tab="triage"]');
      });
      await step('site: the Sample org still works on the live site', async () => {
        await b.click('[data-mode="sample"]');
        await b.waitFor('document.querySelectorAll("#map g.team").length === 5');
        ok(!(await b.evaluate('document.getElementById("sample-banner").hidden')), 'the sample banner says so');
        await b.click('[data-mode="real"]');
        await b.waitFor('document.getElementById("status").textContent.includes("from the demo Jira site")', 15000);
        ok(await b.evaluate('getComputedStyle(document.querySelector(\'[data-mode="mine"]\')).display === "none"'), 'no "My work" on the public site: "you" would be its shared account');
      });
      await step('site: no PR, meeting or shared-page claims; noindex; a build stamp', async () => {
        const body = await b.evaluate('document.body.innerText');
        ok(!/PR review|meetings?\b|co-edited|shared pages?/i.test(body), 'claim found');
        ok(/shows you only what you can see/i.test(body), 'the privacy promise, for Faultline in your own Jira');
        ok(await count('meta[name="robots"][content="noindex"]') === 1, 'noindex');
        ok(/^Build [0-9a-f]{7}$/.test(await text('#build')), `build: ${await text('#build')}`);
        console.log(`    site ${await text('#build')}`);
      });
      await step('screenshot: site, 400 px', async () => {
        await b.resize(400);
        await noOverflow(400);
        await shot('site-400.png');
        await b.resize(1280);
      });
    } finally {
      live.close();
    }

    // The same site before its server is connected to Jira: it says so and offers the sample.
    const bare = await startServer({ api: createApi({ env: {} }) });
    try {
      await goto(bare.url);
      await step('site, not connected yet: says so, and the Sample org works', async () => {
        await expectErrors(b.errors.length, async () => {
          await b.waitFor('document.querySelector("#faults .empty.err")', 10000);
          ok(!(await b.evaluate('document.getElementById("live-note").hidden')), 'the not-connected note');
          ok((await text('#faults')).includes("isn't connected to Jira yet"), await text('#faults'));
          await b.click('#try-sample');
          await b.waitFor('document.querySelectorAll("#map g.team").length === 5');
        }, [/status of 503 .*\/api\/space/]);
      });
    } finally {
      bare.server.close();
    }

    // Reads on, writes off (no passcode set on the server): the page never asks for one.
    const readOnly = await startLiveSite({ passcode: '' });
    try {
      await goto(`${readOnly.url}/?space=NWPAY`);
      // The not-connected page retries its read; a late 503 from that server can log after its step.
      await sleep(400);
      for (let i = b.errors.length - 1; i >= 0; i--) if (b.errors[i].includes(`${bare.url}/api/space`) && /status of 503/.test(b.errors[i])) b.errors.splice(i, 1);
      await step('site, writes off: "Open a bridge" says so without asking for a passcode, and posts nothing', async () => {
        await b.waitFor('document.querySelector("#issue [data-panel-bridge]")', 15000);
        const before = readOnly.comments();
        await b.click('#issue [data-panel-bridge]');
        await b.waitFor('[...document.querySelectorAll("body *")].some((e) => e.children.length === 0 && e.textContent.includes("switched off on this site"))', 5000);
        ok(!(await b.evaluate('document.getElementById("pass-dlg").open')), 'no passcode dialog');
        ok(readOnly.comments() === before, 'nothing posted');
      });
    } finally {
      readOnly.close();
    }
  } else {
    console.log('- site skipped: run "npm run demo" first');
  }
} finally {
  await b.close();
}

if (b.errors.length) { failed++; console.log(`✖ console errors:\n    ${b.errors.join('\n    ')}`); }
console.log(`\nScreenshots:\n${shots.map((s) => `  ${s}`).join('\n')}`);
console.log(failed ? `\n${failed} UI check(s) failed` : '\nAll UI checks passed');
process.exit(failed ? 1 : 0);
