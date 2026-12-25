# Experiments

Show two versions of a screen, and learn which one did what you hoped. Match deals the variants, notes who saw which and
carries the results to a server of yours. It is not an analytics tool: it keeps no results and has no dashboard.

A phone needs three collections and one endpoint in the app's schema. **The schema ships with the app, so that takes one store
release,** with this version of the library or a newer one (before it, `MUAppHostController` and
`MVBundleView` did not show stored data). After that every experiment is a push: everything else is bundle code over [Match Data](DATA.md) and its
outbox ([HOT_FEATURES.md](HOT_FEATURES.md)).

It works in the hosts that run a bundle's timers: `MUAppHostController` on iPhone, `MVAppHost` and `MVBundleView` on Android. In
`MUScreenDriver` and `MVCoreSource` the variant is drawn but the results are never sent.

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

- **Call `useExperiment` in the component that draws the difference.** Drawing it is what counts as having seen it. A bundle
  does not know what is on screen, so pass `{ shown: false }` while the part is further down the page or in a tab behind, and
  let it go when the person gets there (they opened the tab, tapped the step before). Do not use `onAppear` for it: on iPhone it
  fires for parts below the fold too, and on Android it never fires. Counting too early makes a difference look smaller; it
  does not make one up, because every variant is counted early alike.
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
| `id` | Names the point. **The same id is the same point**: batches are repeated when an answer is lost, so keep one per id, the first. |
| `x` | Experiment and run. |
| `u` | The phone within this run: a hash of the seed. Another experiment has another, so results cannot be joined into a profile. |
| `m`, `n` | `@seen`, or a declared metric, and its number. |
| `d` | Days since 1970. No time of day. |

There is no field for text, an account or a device. The connection still shows the server an address, and `seed` never leaves
the phone.

Answer `200 {}`. **To stop an experiment**, answer `{ "off": ["checkout"] }`: that phone goes back to the first variant and
stays there. This reaches only phones that send something. For all of them, push a build without the experiment. `410` drops
the batch; `429` and `5xx` make the phone try again later. Points wait on the phone for up to 30 days, survive a restart and go out with no screen open.

It follows OpenFeature's shape (a variant is evaluated, results are tracked by name with a number), and `@seen` is what
OpenTelemetry calls a feature flag evaluation event, so points can be passed on to either kind of tool.

## The endpoint

```js
const { experimentEndpoint, experimentSchema, tally, phonesNeeded } = require('@matchui/server/experiments.js');
const receive = experimentEndpoint({ experiments: [checkout], off: () => stopped });

app.post('/api/experiments', express.json({ limit: '64kb' }), async (req, res) => {
  const { status, answer, points } = receive(req.body, req.ip);
  await store(points);                      // INSERT … ON CONFLICT (id) DO NOTHING, then the answer
  res.status(status).json(answer);
});
```

Anyone can post to it, and there is no login that would not also say who the person is. What it does about that:

- Only declared experiments, variants and metrics are read, each under the one id it can have, dated within the last 40 days.
- An address gets 600 batches an hour (`perHour`), an IPv6 network counts as one. Mobile networks put many phones behind one
  address, so this is far more than one phone sends. Behind a proxy, set it up so that `req.ip` is the phone's.
- **It does not stop somebody determined.** Who knows the format can make up phones and tilt a result. Where much hangs on it,
  confirm the metric with something your server knows itself, such as its own record of payments.

## Reading the results

```js
tally(checkout, allPoints, { metric: 'paid', phones: 2 * phonesNeeded(0.10, 0.12), days: 7 });
```

- **Decide `metric`, `phones` and `days` before the start.** Looking every day and stopping on a good one finds winners that
  are not there.
- **`days`** is how long after seeing it a result still counts, the same for everyone; 0 is the same day only. Without it
  somebody from a minute ago would count like somebody from last month.
- `state` is `running` until that many phones have seen a variant, `waiting` until the last of them had its days and two more for
  results that are still on the way, then `done`. Only then is there a comparison.
- Only the first `phones` count. Pass the points in the order they arrived. A phone that was offline for longer can still
  add a result after `done`: decide on the first one you read.
- **`broken`** means the split did not come out as dealt (chi-squared, p below 0.0005). There is no result then: something
  loses phones of one variant, and that is what to look for.
- The test is Welch's t-test on one number per phone, with a 95% interval, stricter when there are several variants. Metrics
  other than the chosen one come without a verdict: they are ideas for the next experiment.

## Decided

1. **Definitions live in the bundle.** Changing a share is a push, reviewed and signed like every other change of a screen. The
   server can only stop an experiment.
2. **A rollout is not an experiment.** `match rollout` asks whether a build is broken, for everyone and within hours; this asks
   which of two working screens is better, for people who agreed. A rollout does not stop by itself.
3. **The number of phones is fixed beforehand.** Tests that allow looking at any time need more phones for the same answer and
   are easier to get wrong.

## What it does not do

- Tie to accounts: one person with two phones is two.
- Know what is on screen (above).
- Keep results or draw them: `tally` gives numbers, the points are yours.
