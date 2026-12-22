# Purchases

One way to sell on both stores: Google Play Billing 9 on Android, StoreKit 2 on iPhone. Screens use the same calls, the
store draws its own purchase sheet, and the app asks one question: `MatchStore.has("pro.monthly", "pro.yearly")`.

## In a screen

```tsx
import { canBuy, emitCommand, lit, storeBuy, storeProducts, useEffect, useState, type StoreProduct } from 'match-jsx';
import { Button, Screen } from 'match-jsx/components';

function Paywall() {
  const [plans, setPlans] = useState<StoreProduct[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { if (canBuy()) storeProducts(['pro.monthly', 'pro.yearly']).then(setPlans).catch(() => {}); }, []);
  return <Screen>{plans.map((p) => (
    <Button key={p.id} label={lit(`${p.title} ${p.price}`)} onTap={() => {
      storeBuy(p.id).then((r) => { if (r.status === 'purchased') emitCommand('done'); }).catch((e) => setError(e.message));
    }} />
  ))}</Screen>;
}
```

- **Prices come from the store**, in the person's currency. Never write one into a screen. `trial` is set only when this
  person can still take the trial.
- `storeBuy` resolves `purchased`, `pending` (a parent or a bank must approve; it arrives later by itself) or
  `cancelled`. It rejects only when something failed, with words fit to show.
- On Google Play, buying a second subscription **replaces** the first, its unused time credited; `{ alongside: true }`
  keeps both. On the App Store, products in one subscription group replace each other.
- Use `.then`, not `await` (as for every `request`).
- A paywall needs a Restore button (`storeRestore`) and, for subscriptions, the price, the period, and links to your
  terms and privacy policy. Apple rejects one without them.

## In the app

Android: add `packages/android/src/play/kotlin` to the sources and `com.android.billingclient:billing:9.2.1`.

```kotlin
MatchStore.onChange = { refreshPremium() }
MatchStore.install(this, server = "https://…/iap/v1/<key>", account = uuidOfTheSignedInPerson)   // Application.onCreate
val premium = MatchStore.has("pro.monthly", "pro.yearly")
```

iPhone: add the `MatchStore` target (`packages/ios`).

```swift
MatchStore.shared.onChange = { _ in refreshPremium() }
MatchStore.shared.install(server: URL(string: "https://…/iap/v1/<key>"), account: uuidOfTheSignedInPerson)
```

`has` answers at once, offline too: the last answer is kept, with three days' grace past a subscription's end.
Call `signIn(account)` when the person signs in or out (`nil`/`null`). A screen reads what is owned with
`storeEntitlements()` and opens the store's subscription page with `storeManage()`.

**Consumables** (coins, tips): give Android their ids (`consumables = setOf("coins.100")`) and set `onConsumable` on both
platforms; it receives the product id, the quantity and an order or transaction id. It may be called again for a purchase
the last run did not finish, so store that id and grant each one once.

## The purchase server

Optional, and worth having: it checks each purchase with Apple or Google, knows refunds and renewals, and lets a purchase on
one phone count on the other (through `account`, a random UUID of the person's account in your app, never an email).
Without one, the phone's store is believed. When the server cannot be reached, the phone's word holds, except that a
consumable waits. AppDev runs one for its apps; any server that answers this will do:

```
POST <server>/verify
{"store":"play","account":"<uuid>","purchases":[{"token":"…","kind":"subscription"|"one-time"|"consumable"}]}
{"store":"appstore","account":"<uuid>","purchases":[{"signed":"<transaction JWS>"}]}
→ {"entitlements":[{"id","kind","active","expires","renews","verified":"server"}],
   "refused":["<token or transaction id>"], "acknowledged":["<token>"]}
```

Google refunds a purchase nobody acknowledges within three days. The server's `acknowledged` lists those it did; the app
acknowledges the rest.

## Trying it

- App Store: a sandbox tester, or a StoreKit configuration file in Xcode.
- Google Play: the build must be on a track (internal testing is enough) and the tester on the licence testers list. A
  build installed any other way finds no products.
