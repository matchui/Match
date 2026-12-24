import { createMatchBundle, lit, useAction } from 'match-jsx';
import { Button, Screen, Text } from 'match-jsx/components';
import { deal, experiment, experimentData, unitOf, useExperiment } from 'match-jsx/experiments';

export const checkout = experiment({ id: 'checkout', variants: { today: 1, short: 1 }, metrics: { paid: 'once', spent: 'sum' } });
export { deal, unitOf };

function Offer({ shown }: { shown?: boolean }) {
  const { variant, track } = useExperiment(checkout, { shown });
  useAction('pay', () => { track('paid'); track('spent', 12.5); });
  return <><Text v={variant} /><Button action="pay">{lit('Pay')}</Button></>;
}

export default createMatchBundle<{ hidden?: boolean; away?: boolean }>({
  id: 'checkout',
  version: '1.0.0',
  data: experimentData,
  render: ({ facts }) => <Screen>{facts.away ? <Text v="elsewhere" /> : <Offer shown={!facts.hidden} />}</Screen>,
});
