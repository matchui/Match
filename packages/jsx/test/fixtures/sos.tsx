// A call for help, whole in one bundle: it is confirmed by a system alert, kept on the phone, sent
// with the position of the moment, tried until it arrives, asked about until someone closed it, and
// can be called off. No line of it needs Swift or Kotlin that is not every bundle's.
import {
  canHost, createMatchBundle, dataPatch, dataPut, dataReady, dial, lit, sendState, useAction, useData, useDoc, useState,
} from 'match-jsx';
import { Button, Dialog, Screen, Text } from 'match-jsx/components';

interface Now { entry?: string; phone?: string }
interface Alert { id: string; cancelled?: boolean; seenAtMs?: number }

export default createMatchBundle({
  id: 'sos',
  version: '1.0.0',
  requires: { caps: ['data.put', 'data.patch'], data: { now: 1 } },
  collections: [{
    name: 'sos.alerts',
    fields: { entry: 'string', atMs: 'number', cancelled: 'bool', seenAtMs: 'number?', closedAtMs: 'number?' },
    send: {
      to: 'POST /api/sos/{entry}',
      body: { id: '$doc.id', atMs: '$doc.atMs', cancelled: '$doc.cancelled', fix: '$fact.fix', battery: '$fact.battery' },
      take: ['seenAtMs', 'closedAtMs'],
      retrySec: 15,
      retryMaxSec: 15,
      againSec: 30,
      until: { closedAtMs: { exists: true } },
      forSec: 2 * 86400,
    },
  }],
  data: {
    now: { from: 'now', id: 'now' },
    open: { from: 'sos.alerts', where: { closedAtMs: { exists: false } }, order: '-atMs', limit: 1 },
  },
  render() {
    const now = useDoc<Now>('now');
    const alert = useData<Alert>('open')[0];
    const [asking, setAsking] = useState(false);
    const [failed, setFailed] = useState(false);
    const send = sendState(alert);
    // Kept by the store before anything says it was: a phone that could not save it says so.
    const keep = (write: Promise<true>) => { write.then(() => setFailed(false), () => setFailed(true)); };
    useAction('ask', () => setAsking(true));
    useAction('no', () => setAsking(false));
    useAction('yes', () => {
      setAsking(false);
      const atMs = Date.now();
      keep(dataPut('sos.alerts', `${now!.entry}-${atMs}`, { entry: now!.entry, atMs, cancelled: false }));
    });
    useAction('fine', () => keep(dataPatch('sos.alerts', alert!.id, { cancelled: true })));
    useAction('call', () => dial(now!.phone!));
    if (!dataReady('now') || !now?.entry) return <Screen />;

    const line = alert?.cancelled
      ? send?.state === 'waiting' ? 'Telling them you are fine' : 'They know you are fine'
      : alert?.seenAtMs ? 'Race Control saw it'
      : send?.sentAt ? 'Race Control has it'
      : send?.state === 'signin' ? 'Sign in to send it'
      : send?.state === 'refused' || send?.state === 'expired' ? 'Not sent. Call them.'
      : 'Waiting for signal';
    return (
      <Screen
        dialog={asking ? (
          <Dialog
            id="sos"
            title={lit('Send an SOS?')}
            body={lit('Race Control gets your position.')}
            onDismiss={() => setAsking(false)}
            actions={[
              <Button action="yes" tone="red">{lit('Send SOS')}</Button>,
              <Button action="no" style="cancel">{lit('Cancel')}</Button>,
            ]}
          />
        ) : undefined}
      >
        {alert ? <Text v={line} /> : <Button action="ask" tone="red">{lit('SOS')}</Button>}
        {failed && <Text v="This phone could not save it. Call them." />}
        {alert && !alert.cancelled && <Button action="fine">{lit("I'm OK now")}</Button>}
        {now.phone && canHost('phone.dial') && <Button action="call">{lit('Call Race Control')}</Button>}
      </Screen>
    );
  },
});
