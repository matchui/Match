# Experiments (prototype)

Show two versions of a screen, and learn which one did what you hoped. Match deals the variants, notes who saw which and
carries the results to a server of yours. It is not an analytics tool: it keeps no results and has no dashboard.

Nothing native was added. A phone needs three collections in the app's schema and one endpoint, and everything else is
bundle code over [Match Data](DATA.md) and its outbox ([HOT_FEATURES.md](HOT_FEATURES.md)).

## In a screen

```tsx
import { experiment, experimentData, useExperiment } from 'match-jsx/experiments';

const checkout = experiment({
  id: 'checkout',
  variants: { today: 1, short: 1 },              // weights; the first is what the app does now
  metrics: { paid: 'once', spent: 'sum' },       // nothing else can be recorded
});

function Offer() {
  const { variant, track } = useExperiment(checkout);
  return variant === 'short' ? <ShortOffer onPaid={() => track('paid')} /> : <LongOffer onPaid={() => track('paid')} />;
}

export default createMatchBundle({ id: 'checkout', data: { ...experimentData }, … });
```

- **Call `useExperiment` in the component that draws the difference.** Drawing it is what counts as having seen it. Pass
  `{ shown: false }` while it is drawn but not on screen, such as in a tab behind.
- `track` before that does nothing, nor does it for a phone that takes no part.
- `share: 0.1` lets a tenth of the phones take part. It can grow without moving anyone. New weights do move people, so
  raise `run`, which starts over.
- In a fixture, `"config": { "data": { "experiment_me": { "force": { "checkout": "short" } } } }` picks the variant. A forced
  variant is never recorded.

## In the app

Add what `experimentSchema({ to: 'POST /api/experiments' })` (`packages/server/experiments.js`) gives to the schema. Then, once
the person has agreed, store the one record the app owns:

```
experiment_me/me   { "seed": "<random, made once per install>", "consent": true }
```

Bundles may read it and not write it. Without it everybody sees the first variant and nothing is recorded. When the person
takes consent back, set it to false and delete the records of `experiment_points` and `experiment_batches`.

## The protocol

`POST` to the app's endpoint, at most 100 points:

```json
{ "v": 1, "id": "5b0c…", "points": [
  { "id": "checkout.1-9f2c…-seen", "x": "checkout.1", "v": "short", "u": "9f2c…", "m": "@seen", "n": 1, "d": 20811 },
  { "id": "checkout.1-9f2c…-paid", "x": "checkout.1", "v": "short", "u": "9f2c…", "m": "paid", "n": 1, "d": 20811 } ] }
```

| Field | |
| --- | --- |
| `id` | Names the point. **The same id is the same point**: batches are repeated when an answer is lost, so keep one per id. |
| `x` | Experiment and run. |
| `u` | The phone within this run: a hash of the seed. Another experiment has another, so results cannot be joined into a profile. |
| `m`, `n` | `@seen`, or a declared metric, and its number. |
| `d` | Days since 1970. No time of day. |

There is no field for text, an account or a device. The connection still shows the server an address, and `seed` never leaves
the phone.

Answer `200 {}`. **To stop an experiment**, answer `{ "off": ["checkout"] }`: that phone goes back to the first variant and
stays there. This reaches only phones that send something. For all of them, push a build without the experiment. `410` drops
the batch. Points wait on the phone for up to 30 days, survive a restart and go out with no screen open.

It follows OpenFeature's shape (a variant is evaluated, results are tracked by name with a number), and `@seen` is what
OpenTelemetry calls a feature flag evaluation event, so points can be passed on to either kind of tool.

## Reading the results

```js
const { readBatch, tally, phonesNeeded } = require('@matchui/server/experiments.js');
const points = readBatch(body, [checkout]);              // only what was declared; null for a malformed batch
tally(checkout, allPoints, { metric: 'paid', phones: 2 * phonesNeeded(0.10, 0.12) });
```

- **Decide `metric` and `phones` before the start.** Until that many phones have seen a variant, `state` is `running` and there
  are counts but no verdict. Looking every day and stopping on a good one finds winners that are not there.
- Only the first `phones` count, so looking later gives the same phones.
- **`broken`** means the split did not come out as dealt (chi-squared, p below 0.0005). There is no result then: something
  loses phones of one variant, and that is what to look for.
- The test is Welch's t-test on one number per phone, with a 95% interval, stricter when there are several variants. Metrics
  other than the chosen one come without a verdict: they are ideas for the next experiment.

## What this is not yet

- **Run on a phone.** The tests run a real bundle against the real store and the server's reader, with a stand-in for the
  phone between them.
- **A signal that a view is on screen.** A bundle does not know. A part drawn early counts as seen unless it says `shown`.
- **Safe with results that come late.** Someone who saw the variant a minute ago counts like someone from last week.
- **Protected from a stranger** who posts made-up points: the endpoint is open. A limit per address is the least.
- **Tied to accounts.** One person with two phones is two.

## Open questions

1. Definitions live in the bundle, so changing a share is a push. Should the server send them instead?
2. Should a rollout (`match rollout`) be a kind of experiment with a guard metric, and stop by itself?
3. Is a fixed number of phones enough, or do we want a test that allows looking at any time (always-valid p-values)?
