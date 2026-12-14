import React, { useEffect, useState } from 'react';
import ForgeReconcilerModule, { Box, Stack, Inline, Text, Heading, Button, Lozenge, SectionMessage, Spinner, Strong } from '@forge/react';
import { invoke } from '@forge/bridge';

// @forge/react is CommonJS; in this ES-module app its default import can be the exports object.
const ForgeReconciler = ForgeReconcilerModule.default ?? ForgeReconcilerModule;

const appearance = (risk) => (risk >= 70 ? 'removed' : risk >= 35 ? 'moved' : 'success');
const STATE = { gap: 'Not talking', 'agent-owned': 'Agent-owned', unowned: 'Unowned', 'via-broker': 'Via a bridge' };

const BRIDGE = { open: 'Bridge open: checking back in 2 days', nudged: 'Bridge person nudged', connected: 'Connected', stale: 'Bridge went quiet' };

function Fault({ f, onBridge, busy, done, bridge }) {
  return (
    <Box padding="space.150" backgroundColor="color.background.neutral.subtle">
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={appearance(f.risk)} isBold>Risk {f.risk}</Lozenge>
          <Lozenge>{STATE[f.state] ?? f.state}</Lozenge>
          <Text><Strong>{f.from}</Strong> blocks <Strong>{f.to}</Strong></Text>
        </Inline>
        <Text>{f.fromTeam} → {f.toTeam}{f.due ? ` · first due ${f.due}` : ''}</Text>
        <Text>{f.explanation}</Text>
        {bridge ? (
          <Inline space="space.100"><Lozenge appearance={bridge.status === 'connected' ? 'success' : bridge.status === 'stale' ? 'removed' : 'inprogress'}>{BRIDGE[bridge.status] ?? bridge.status}</Lozenge></Inline>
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

  const load = () => {
    setError(null);
    setData(null);
    invoke('issueFaults').then((d) => (d?.error ? setError(d.error) : setData(d))).catch((e) => setError(String(e?.message ?? e)));
  };
  useEffect(load, []);

  const bridge = async (f) => {
    setBusy(true);
    const res = await invoke('openBridge', { from: f.from, to: f.to }).catch((e) => ({ ok: false, message: String(e) }));
    setBusy(false);
    if (res.ok) setDone({ ...done, [`${f.from}>${f.to}`]: true });
    else setError(res.error ?? res.message);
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

  return (
    <Stack space="space.200">
      <Heading size="small">
        {data.faultLines.length ? `${data.faultLines.length} fault line${data.faultLines.length > 1 ? 's' : ''}` : 'Every dependency is covered'}
      </Heading>
      {!data.faultLines.length && (
        <Text>The people on both sides of each dependency have talked recently. Nothing to bridge.</Text>
      )}
      {(data.bridges ?? []).filter((b) => b.status === 'connected').map((b) => (
        <Inline key={`c-${b.from}>${b.to}`} space="space.100"><Lozenge appearance="success">Connected</Lozenge><Text>{b.from} → {b.to}: the bridge worked.</Text></Inline>
      ))}
      {data.faultLines.map((f) => (
        <Fault key={`${f.from}>${f.to}`} f={f} busy={busy} onBridge={bridge} done={done[`${f.from}>${f.to}`]}
          bridge={(data.bridges ?? []).find((b) => b.from === f.from && b.to === f.to)} />
      ))}
      {data.notes?.length > 0 && <Text size="small">Partial data: {data.notes.join('; ')}</Text>}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
