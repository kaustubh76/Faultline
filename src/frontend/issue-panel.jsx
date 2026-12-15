import React, { useEffect, useState } from 'react';
import ForgeReconcilerModule, { Box, Stack, Inline, Text, Heading, Button, Lozenge, SectionMessage, Spinner, Strong } from '@forge/react';
import { invoke } from '@forge/bridge';
import { OPEN_RISK, HIGH_RISK, deadlineText } from '../engine/faultline.js';

// @forge/react is CommonJS; in this ES-module app its default import can be the exports object.
const ForgeReconciler = ForgeReconcilerModule.default ?? ForgeReconcilerModule;

// The same thresholds and labels as the space page, the Broker and the MCP tools.
const appearance = (risk) => (risk >= HIGH_RISK ? 'removed' : risk >= OPEN_RISK ? 'moved' : 'success');
const STATE = { gap: 'Not talking', 'agent-owned': 'Agent-owned', unowned: 'Unowned', 'via-broker': 'Only through a colleague' };
const BRIDGE = { open: 'Bridge open: checking back in 2 days', nudged: 'Bridge person nudged', connected: 'Connected', stale: 'Bridge went quiet' };
const verb = (f) => (f.linkType === 'relates' ? 'relates to' : 'blocks');

function Fault({ f, onBridge, busy, done, bridge }) {
  return (
    <Box padding="space.150" backgroundColor="color.background.neutral.subtle">
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={appearance(f.risk)} isBold>Risk {f.risk}</Lozenge>
          <Lozenge>{STATE[f.state] ?? f.state}</Lozenge>
          <Text><Strong>{f.from}</Strong> {verb(f)} <Strong>{f.to}</Strong></Text>
        </Inline>
        <Text>{f.fromTeam} → {f.toTeam}{f.due ? ` · ${deadlineText(f, { short: true })}` : ''}</Text>
        {f.started ? <Inline space="space.100"><Lozenge appearance="inprogress">Work started</Lozenge></Inline> : null}
        <Text>{f.explanation}</Text>
        {bridge ? (
          <Inline space="space.100"><Lozenge appearance={bridge.status === 'connected' ? 'success' : bridge.status === 'stale' ? 'removed' : 'inprogress'}>{BRIDGE[bridge.status] ?? bridge.status}</Lozenge></Inline>
        ) : done === 'already' ? (
          <SectionMessage appearance="information"><Text>A bridge is already open on {f.from} and {f.to}. Faultline is following it up.</Text></SectionMessage>
        ) : done ? (
          <SectionMessage appearance="success"><Text>Bridge opened: commented on {f.from} and {f.to}. Faultline checks back in two days.</Text></SectionMessage>
        ) : (
          <Inline space="space.100">
            <Button appearance="primary" isDisabled={busy} onClick={() => onBridge(f)}>
              {f.bridge ? `Open a bridge via ${f.bridge}` : f.steward ? `Loop in ${f.steward}` : 'Open a bridge'}
            </Button>
          </Inline>
        )}
      </Stack>
    </Box>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState({});
  const [bridgeError, setBridgeError] = useState(null);

  const load = () => {
    setError(null);
    setData(null);
    invoke('issueFaults').then((d) => (d?.error ? setError(d.error) : setData(d))).catch((e) => setError(String(e?.message ?? e)));
  };
  useEffect(load, []);

  const bridge = async (f) => {
    setBusy(true);
    setBridgeError(null);
    const res = await invoke('openBridge', { from: f.from, to: f.to }).catch((e) => ({ ok: false, message: String(e?.message ?? e) }));
    setBusy(false);
    if (res?.ok) setDone({ ...done, [`${f.from}>${f.to}`]: res.already ? 'already' : 'opened' });
    else setBridgeError(res?.error ?? res?.message ?? "Couldn't open the bridge.");
  };

  if (error) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error" title="Couldn't load Faultline"><Text>{error}</Text></SectionMessage>
        <Inline><Button onClick={load}>Try again</Button></Inline>
      </Stack>
    );
  }
  if (!data) return <Spinner label="Reading dependencies and Jira conversations" />;
  if (!data.dependencies) return <Text>No dependencies on this work item, so nothing to coordinate.</Text>;

  const open = data.faultLines.filter((f) => f.risk >= OPEN_RISK);
  const low = data.faultLines.filter((f) => f.risk < OPEN_RISK);
  return (
    <Stack space="space.200">
      <Heading size="small">
        {open.length ? `${open.length} open fault line${open.length > 1 ? 's' : ''}` : 'No open fault lines'}
      </Heading>
      {!data.faultLines.length && (
        <Text>The people on both sides of each dependency have talked recently. Nothing to bridge.</Text>
      )}
      {bridgeError && <SectionMessage appearance="warning" title="Couldn't open the bridge"><Text>{bridgeError}</Text></SectionMessage>}
      {(data.bridges ?? []).filter((b) => b.status === 'connected').map((b) => (
        <Inline key={`c-${b.from}>${b.to}`} space="space.100"><Lozenge appearance="success">Connected</Lozenge><Text>{b.from} → {b.to}: the bridge worked.</Text></Inline>
      ))}
      {open.map((f) => (
        <Fault key={`${f.from}>${f.to}`} f={f} busy={busy} onBridge={bridge} done={done[`${f.from}>${f.to}`]}
          bridge={(data.bridges ?? []).find((b) => b.from === f.from && b.to === f.to)} />
      ))}
      {low.length > 0 && (
        <Text size="small">Low risk: {low.map((f) => `${f.from} ${verb(f)} ${f.to} (risk ${f.risk})`).join('; ')}.</Text>
      )}
      {data.notes?.length > 0 && <Text size="small">Partial data: {data.notes.join('; ')}</Text>}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
