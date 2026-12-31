# Native UX with Match

How an app stays native while its screens are Match JSX. `packages/dev/native-ux.mjs` checks the
rules marked **(lint)**; run it from the app's own lint gate with the app's host names.

## Settings rows and quantities

Choose the platform control before drawing a settings group. For a bounded count
use `Stepper` from `match-jsx/components`. UIKit supplies the grouped buttons,
repeat behavior and boundary states. With no custom label Match displays the
current value next to the control. A custom label replaces that value.

- Give equivalent single-line rows one shared height and centered alignment.
  At the default text size allow at least 44 pt for interactive rows. Let rows
  grow or stack for larger type, additional lines or localized text.
- Put the title at the leading edge. Keep the count beside its trailing stepper.
  In a flexible row, reserve enough width for the native control, gap and widest
  count. Check the actual result at both limits. A full-width input can put
  the value against the title even with space between the row children.
- On design boards share a row class across the group. Measure the rendered
  heights independently of the class that applies the height. With Playwright,
  pass `measureSettingsRows` from `packages/dev/web/settings-rows.js` to
  `locator.evaluate` on a group of peer fields. Its default selector is
  `:scope > .field`. Fail the design check on reported issues and compare
  the measured rows to the fixture's rendered Match rows.
- **Build and design audit** checks labeled rows for a numeric value between
  separate minus and plus glass buttons (`native-stepper`). Include fixtures
  for pushed pages and sheets. Standalone zoom tools are outside this rule.
  Compare the design and the app as well as Canvas and UIKit. Two renderers
  can reproduce the same design error.

## Header and composer float

What stays while content scrolls floats over it. The header, a search field, a message composer and a
main action sit above the content, and the content passes under them to the screen's edges. Do not stack
them above or below a `<Scroll>`: the content then stops at a hard line and the screen looks like a web page.

| It is | Put it in |
| --- | --- |
| Title, Back, one or two actions | `<Screen title toolbar>` |
| Search, filters, a custom header | `search` or `head` |
| Composer, main action, player | `foot` |

```tsx
<Screen layout="fit" bleed title={title} toolbar={{ trail: newChat }} foot={
  <Row surface="glass" radius={26} pad={6} fill>
    <Input kind="multiline" live value={draft} onChange={setDraft} flex={1} />
    {send}
  </Row>
}>
  <Scroll id="thread" anchor="bottom" flex={1} fill>
    <Stack padX={18} padY={16} gap={22} fill>{messages}</Stack>
  </Scroll>
</Screen>
```

- A video, a photo or a map that wants the whole screen is a `<Page layout="fit" titleMode="over">`: the bar and the foot float over
  the body, which reaches every edge. `titleMode="away"` fades both out, and the status bar on iPhone. Switch between the two from a tap on the body, and by
  a timer while a video plays. With a screen reader on, nothing fades.
- The host sets the foot low, 22 points from the edge on iPhone, beside the home bar's line. Add no bottom padding of your own for it.
- Leave the foot itself clear. The control has the glass and the radius, not a strip behind it.
- Put padding inside the `<Scroll>`, not around it, so the scroll reaches the edges.
- On iPhone and iPad a `<Scroll>` that reaches the top or the foot of a `layout="fit"` screen runs under the
  bars by itself, keeps its last line clear of the foot and moves with the keyboard. Side by side scrolls do
  this too: give `foot` a `<Row>` with one cell for each. The page scroll of a screen without `layout` already does.
  Android still ends a `fit` scroll at the bars.
- **Build and UX audit: `floating-chrome`** fails on controls stacked beside the scroll that fills the screen, on
  padding around it in a `fit` screen, and on a solid strip behind the foot, in every fixture and after every tap.
  Include a fixture with content longer than the screen, and look at it scrolled halfway. A screen that must keep a
  fixed bar is named with its reason in `match.config.json`, `"floatingChrome": { "ledger": "its totals row is part of the table" }`,
  and warns instead. Before adding a reason, try `titleMode="over"`. "The video must stay in sight" is not one: a video
  that fills the page is in sight, and the controls float over it.

## Maximize the content viewport

Give the primary content all usable space. This is the default for Match viewers,
simulators, maps and design canvases. On entry fit the entire asset without cropping.
Preserve its aspect ratio. Let people zoom, pan and return to Fit without leaving the view.

- **The page is the viewer.** Do not show the content small on its page and add a
  button to a second, full-screen copy. Open the page with the content as large as
  it goes (`<Page layout="fit" titleMode="over">`) and let the rest give way: a
  composer shrinks to one line, a conversation opens over it when asked for.
- Float compact controls above the surface, outside its transform, clear of system
  insets. They fade while a video plays and come back with a tap. Make tools
  collapsible or movable so every part of the content can be inspected.
- **Show something at once.** Open with the picture the list already has, then the
  frame at the playhead, then a few frames across the length while the video streams.
  Never a spinner over black, and never wait for the whole file.
- **Give the surface its gestures:** tap for the controls, double tap a side to
  jump, hold and drag to scrub, swipe down to step back. See
  [gestures without a visible control](#gestures-without-a-visible-control).
- Include a fixture for each shape of the content: a tall film, a wide one, and one
  that is still loading. A layout made for 16:9 fails on a portrait film.
- Keep an accessible exit and button alternatives to gestures. Open long threads
  and editors separately, with keyboard-safe inputs.
- Recalculate the fit when a window resizes. Keep the primary surface in one
  usable region of a folded display. A second region can hold tools and discussion.
- **Build and UX audit — `viewport-tools`** checks fullscreen fixtures for a
  single large or pinchable media surface with action controls stacked beside it
  or in a footer. The JSX build also checks the results of fixture taps.
  Include a viewer fixture. Check fit, occlusion, safe areas and fold positions
  in device previews as well.

## Native feel the first time

A first version tends to come out as a web page in an app's clothes: a title over everything, forms in
labelled boxes, wide buttons stacked at the end, one appearance. It passes every technical check and still gets
"not native", "too generic", "redesign this". Go through this before writing the screen, and again before showing it.

**Before writing**

1. **Name the one thing each tab is for** and give it the top of the screen. The selected tab already says where
   you are: a title that repeats it is a lost row. Search and an add button can share one row in `head`.
   What people do want there is live: one slim line with where they are, who they are and today's number.
2. **Decide what is common and what is rare.** Common: big, in reach, always in view. Rare (clear, delete, sign
   out): a small icon beside the thing it affects, or a long press; the system alert confirms it.
3. **Lead with the number or name people look for**, set large (about 44 pt heavy for a total). A row of
   "Subtotal / Total" under a list is a receipt, not a screen.
4. **Plan for light, dark, long words, another language and no network** from the first fixture.

**What turns web-like into native**

| First version | Native version | Checked by |
| --- | --- | --- |
| Title bar "History" over the History tab | No title; today's total, large, is the first thing | `title-repeats-tab` |
| Dark only, because no appearance was named | `<Screen scheme="system" bg="background">`, a `light` and a `dark` theme, and Auto / Light / Dark in settings when people ask | `scheme-unset` |
| Colours that work in one mode (amber on white, white on a pale tile) | Tones (`ink`, `dim`, `sheet`) with a value per mode in the bundle's theme; text on a colour from data is computed from that colour | `scheme-contrast` |
| A painted bar at the foot, to be smaller or without words | `<Screen tabs>`; for icons only, `label: lit('')` with an `a11yLabel`. The system bar keeps its glass, badge and fold | `handmade-tab-bar`, `tab-unnamed` |
| "Name" above a field that also says "Name" | A label or a placeholder, not both | `label-repeats-placeholder` |
| "Clear cart" across the whole sheet, in red | A small trash icon beside "3 items" | `sheet-wide-destructive` |
| Plain text rows with thin lines between | An inset group: rows of 52 to 64 pt, a coloured leading tile (icon, initial, quantity), two lines at most, the value trailing, the divider starting at the text | look |
| Settings as "label: value" text in a box | Rows with a small coloured icon tile, an avatar and name above, the choice as a row of glass buttons | look |
| A detail page that is a form | The thing itself first: its colour as the backdrop, its name and main number large, round − / + buttons to change it, the form below | look |
| Section headings over every group ("Adjust", "Remarks", "Summary") | No heading when the content explains itself; open an amount field only once its button is on | look |
| The main button at the end of a long sheet | The main button beside the total at the top, so it is in view at every height | look |
| A sheet so clear that the list behind shows through the text | A nearly solid sheet fill (about 95%) when it holds amounts or fields | look |

**An action that cannot be undone never sits on a mini bar.** The bar over the tabs opens the details; the
person records, pays or sends from there.

**Tiles that are read from a distance** (a till, a launcher): the name fills the tile at the largest size that
fits its longest word, the price stays small. Give each tile its own readable text colour, so that thirty of them can be
told apart. Test with one-word, three-word and very long names.

**Example: a cart sheet.** First version: a title, a card of lines each with a stepper and a line total, headings for
"Adjustment" and "Remarks", a subtotal, a total, a red "Clear cart", and Record below all of it. After two rounds
with the person who uses it: the total at 44 pt with "3 items" and a small trash icon under it, Record beside it;
lines led by a coloured tile holding the quantity; remarks as chips; Discount, Add and Set total as three buttons
that turn into a field. Same features, one glance, no scrolling for a normal sale.

**Before showing it to anyone**

- Render every fixture in **both** appearances and look at the pictures, sheets and pushed pages included. The rules
  above cannot see taste, glass or photos.
- Switch the appearance and the language **while a sheet is open**.
- Fix every warning of `match jsx`. The rules in the table print on each build and in `match ux-audit`;
  a deliberate exception takes a `match-ignore` comment (below) on the element, or on the first element
  of the body for a rule about the whole screen.
- Run `match ux-audit`: **off-centre** measures the native boxes and names a button or field that sits 1 to 8 pt above
  or below the middle of a one-line row. Give the fixtures a case for each state of a composer (empty, one line,
  several lines, busy).
- Then put it on a phone and ask for shakes. Expect a round about efficiency, not one about looking native.

**What the engine does for you (iOS).** Beside a field that grows, a `<Row valign="bottom">` keeps its buttons level
with the last line. A tap beside the fields, or a swipe down on the foot, puts the keyboard away. A sheet with no
`bg` and a detent below `large` is drawn in the system's glass, so leave `bg` out to let the page show through; a
short list needs no `title`, only the grabber.

**What the engine does for you.** A `Sheet`'s main action goes in its `foot`: it stays at the bottom, above the
keyboard, while the body scrolls. A tone the theme leaves out is written darker in light mode, so `amber` or
`green` words read on white; a fill keeps the bright value, and a tone the theme sets is used as it is, for both.
Words on clear glass are ink; only `glass-prominent`, `glass-tint` and `glass-dark` take white. **Not yet:** the web
preview (Canvas) still draws the bright tones, and puts a sheet's foot right after the body.

## Start with the task

Use the native inline title for a working screen that is not a tab's root; a tab's root needs no title
that repeats the tab. Keep branding in the app icon.
Remove the logo, category caption and oversized title above the first control.
Keep illustrations that convey task data in the content they explain.

Run `match ux-audit <screen>` after compiling. The UX audit and vector lint
report the following patterns from the rendered screen, including pushed pages
and sheets. These checks do not block `match jsx`.

| Rule | Level | Review |
| --- | --- | --- |
| `logo-header` | Error | A decorative mark and heading lead an interactive surface. Remove the banner. |
| `native-button` | Warning | A rounded, tappable text container resembles a standard action. Use `Button`. |
| `native-choice` | Warning | Several tiles send different values to one action. Check whether `Choice` or `Tabs` fits. |
| `native-tab-bar` | Warning | An interactive root lacks a native tab bar. Use `Screen.tabs` for recurring peer destinations. Keep a single workflow focused. Put an exception on its first body element. |
| `native-toggle` | Warning | A text row paints its own checkmark. Consider `Toggle` for an independent setting. |

A deliberate exception can be documented immediately before the affected JSX
element. Put a unique, literal `id` first on the header container, choice group
or action. Name one rule and explain why the custom UI is necessary.

```tsx
{/* match-ignore logo-header -- The insignia identifies the selected team during a handoff. */}
<Row id="teamIdentity">...</Row>
```

The local tools read comments from the configured screen directory.
An exception applies only to that rule and ID in that screen. Anonymous elements,
missing reasons and file-wide comments have no effect. A service receiving
only rendered JSON cannot read source comments. Inspect the rendered UI even
when the checks pass, since shape alone cannot identify every logo or control.

## Who owns what

| Thing | Owner | How |
|---|---|---|
| Tab bar, navigation bar, toolbars, navigation search field, pull to refresh | The OS, through the shell | `<Screen title toolbar tabs search onRefresh>`; never a JSX row that looks like one **(lint: fake-chrome)** |
| A page's title and its way back | The host's one bar (the navigation bar, or a native header row where there is none) | `<Page>` from `usePages`, opened over the screen; see [Navigation](#navigation-tabs--transitions) **(build: page-swap)**. Only a screen that a native host opened has `<Screen onBack>`, to leave it (`minSchema: 2`). A back arrow beside a title in JSX is a hand-made bar **(lint: fake-chrome)**. |
| A toolbar item | The bar's own glass | A plain `Image`/`Label`; a glass view inside a `ToolbarItem` is a button in a button **(lint: toolbar-glass)** |
| A routine action succeeded | [Feedback in place](#feedback-after-an-action) | Update the affected control or value and offer Undo when useful |
| Confirming a destructive or irreversible choice | System alert | `<Screen dialog={<Dialog …>}>`; the host presents a native alert **(lint: inline-confirm)** |
| A short choice or prompt that interrupts | The app's one popup shell | JSX content (`PopupHeader`, rows, capsule buttons) inside it **(lint: custom-popup-shell)** |
| Inspect a selection and return to the same collection | [Full-height detail sheet](#full-height-detail-sheets) | `Screen.sheet` with a large detent and a shared dismissal handler |
| A longer task or a list to browse | System sheet with detents | `<Sheet>` in JSX, or the shell's own sheet |
| Screen content: cards, forms, lists, stats, charts | Match JSX | One screen per folder |
| A live native widget inside a screen (map, camera, waveform) | A slot | `<Slot name>`; new slot views are `UIView`s. Per-frame work (60 to 120 Hz) stays inside the view, never over the wire. |
| Sensors, files, purchases, navigation between screens | The app | A command from JSX; the app answers with facts |

## Feedback after an action

Ask what the person needs to do next. If they can keep working where they are,
show the result there. A checkmark and a Done button alone do not justify a
page. Keep the current sheet, navigation stack, scroll position and filters.

- **A visible value changed.** Update it and the control that triggered it.
  Keep the same footprint. Pair a color change with text or a symbol. Announce
  success to assistive technology. A light haptic is optional.
- **The result is elsewhere.** Use a brief, nonblocking message if the change
  would otherwise be invisible. Keep important information and recovery actions
  available after the message disappears.
- **The action can be reversed.** Offer Undo near the changed value. Scope it
  to that change and retire it when a newer action supersedes it.
- **There is a real next task.** A separate destination can make sense for
  reviewing a receipt, resolving conflicts or completing required setup. Name
  the task and show the information needed to complete it.

### Gestures without a visible control

A double tap, a press and hold or a drag on content has no button that can
change to show what happened. The app says it.

- **A jump gets a toast.** A double tap that skips, likes or zooms shows a short
  message over the content: what happened, and the new value ("Forward 5 s, 0:12.4").
  Leave it for about a second. It never takes a tap or moves the layout.
- **Say what really happened.** At the end of the range say "At the end", and
  give the distance moved if it was shorter than usual.
- **A drag gets a live readout.** Show the value and the change since the start
  for as long as the finger is down, clear of the finger. Put it away on release.
- **A swipe that moves the page needs no message.** The page shows it. Let up go
  in and down go back one step, and leave the screen's edges to the system.
- **Mark the start with a haptic.** Press and hold gives one when it takes hold,
  so the person knows they can move. A light one marks each jump.
- **Keep single taps fast.** Waiting for a second tap delays the first. Accept
  the double tap only where it means something, such as the sides of a video.
- **Never the only way.** Offer the same action in a visible control and to
  assistive technology (an adjustable element on iOS, an accessibility action on
  Android).

For writes, guard repeated taps while saving. Show a completed state after the
write succeeds. On failure keep the old value and explain the problem in place.
The destructive confirmation rules below apply before committing a risky action.

**Before example.** Found it records the current location and time. Keep the
item sheet open, update Last seen, change Found it to a checked Found state and
offer Undo. Move item and Edit stay available. Closing the sheet returns to the
same collection.

**Regression checks.** Assert the same `expectSheet` and `expectPages` before
and after the tap. Include a case opened over a pushed page. Verify that a
second rapid tap cannot duplicate the write, a failed save never reports
success, and Undo restores the prior value without reverting unrelated edits.

## Confirmation

- A destructive action (delete, discard, remove, sign out, leave) is confirmed by a **system alert**:
  a title that names the action as a question, one line saying what is lost, Cancel plus the
  destructive button. Never an inline card that appears in the layout, never a second custom popup.
- In JSX: keep a boolean in state and render `<Dialog>` from it in the screen's `dialog` prop. Cancel
  has `style="cancel"`, the destructive button `tone="red"`; hosts map these to the alert's roles.
  `dismiss` names the action for a tap outside.
- In host code: the system alert or confirmation dialog, with the destructive role on the button
  **(lint: destructive-role)**.
- An action that can be undone needs no confirmation: do it and offer Undo.

## Popup card

One shell per app, anchored to the bottom edge, drawn by the host; the content is JSX.

- Top to bottom: `PopupHeader` (icon tile, 22 pt title, one or two lines of context, all centred);
  facts or fields in rounded rows (`surface="soft"`, radius 22); at most two full-width capsule
  buttons, the main one first (`style="glass-prominent"`).
- The close button is always the top-right round glass button (`PopupHeader close`). When closing
  loses something it is red (`danger`) and opens the confirming alert; otherwise it just closes.
- No third text button under the capsules and no scrolling: content that does not fit is a sheet.

## Glass

What each engine draws today for `surface="glass" | "glass-tint" | "glass-dark"` and the glass
button styles. Check this before judging a screen's glass:

| Engine | Glass |
|---|---|
| iOS (MatchUIKit) | iOS 26+: `UIGlassEffect`, tinted for `glass-tint` and `glass-prominent`, interactive when tappable. Earlier: `UIBlurEffect` ultra-thin material. |
| Android (views engine) | No blur or refraction yet: `glass` and `glass-dark` are the theme's `raised` surface at 72%, `glass-tint` the tone at `glassTintAlpha` (`MVNodeView.kt`, marked `TODO(port)`). |
| Web (fast loop, Canvas) | A CSS imitation (`theme.css`, SVG refraction where the browser supports it). Not evidence of the native look. |
| macOS (MatchAppKit) | `NSGlassEffectView` and the system's own control glass. Read "Liquid Glass on macOS" in `packages/macos/README.md` first: a SwiftPM build that records the wrong SDK version gets no system glass at all. |

The Catalyst render lane (`match-dev shot`, `verify`, `render-service`) captures with
`layer.render` / `drawHierarchy` and never shows real glass. Judge glass on a simulator
(`xcrun simctl io booted screenshot`) or a device.

Rules:
- Ask for glass by name: `surface="glass"` or `"glass-tint"`. Never imitate it with a translucent
  fill and a blur **(lint: fake-glass)**.
- One layer. A Match screen draws its own surfaces, so host code adds no glass, material or card
  background around the view that hosts it **(lint: host-glass-wrapper)**. A UIKit controller
  holding a Match page adds no shadow or corner radius to the views around it either: the screen's
  Card or GlassCard is the frame **(lint: host-card-wrapper)**.
- Glass is for things that float over content (map controls, bars, popups), not for cards in a list.
  A glass surface with nothing to tap inside it is a read-out: use `surface="inset"` or plain
  **(design audit: glass-untouchable)**.
- Never wrap a control that already draws its own glass (system tab bars, toolbar items, and on
  macOS 26+ search fields, pop-ups and bordered buttons) in another glass. Two layers show as a
  capsule inside a capsule. A macOS toolbar mode switcher is an `NSToolbarItemGroup` with
  `selectionMode: .selectOne`, which the system draws on its own glass; a custom segmented view is not.
- In a Match screen the build refuses both **(`match jsx`, `match ux-audit`: glass-on-glass)**: a glass surface
  in `toolbar`, and clear glass inside another glass surface. The bar draws the glass, and puts neighbouring items in
  one capsule, so a name among the `trail` buttons reads as one more button. A page's name goes in `title`; with its picture, as a
  plain `<Row>` in `toolbar.lead`, which iPhone puts on a capsule of its own beside the back button.
  `glass-prominent`, a tinted main action, may sit on glass.
- Sidebars are flush with the window edge unless the design explicitly asks for a floating one.

### Full-height detail sheets

Use a **large bottom sheet** when someone selects an object, inspects it or acts
on it, then resumes browsing the same collection. Apple Maps place cards are
a useful reference. The visible edge of the underlying view helps people
understand where dismissal takes them. Choose by the intended return gesture.

| Intent | Match presentation | Return |
|---|---|---|
| Inspect one selection over a map, search result or inventory | `<Sheet detents={['large']}>` in `Screen.sheet` | Close or swipe down |
| Peek at a selection, then expand it | `<Sheet detents={['medium', 'large']}>` | Drag between heights or dismiss |
| Go deeper into a hierarchy, such as opening a room | `<Page>` with `usePages` | Back or leading-edge swipe |
| Take over the display for an immersive task such as capture | `<Sheet cover>` | Explicit exit control |

**Composition, from top to bottom**

1. Let the system own the rounded top edge, backdrop, grabber and vertical gesture.
   A large detent leaves the system in control of the final height. Avoid manually
   sizing the sheet to the viewport or drawing a second grabber.
2. Run a meaningful photo to the sheet edges. Place a 44 pt Close (×) control
   at the top trailing corner, clear of the grabber. Reserve the opposite corner
   for a real action such as Share. Omit it when there is no such action.
3. Identify the selection once. A small image can bridge the photo and the
   content if it conveys new information. Center the name and a short subtitle.
   Skip the pushed-page title pill and Back chevron at the sheet root.
4. Put the most useful actions together beneath the identity. Emphasize one.
   Use a solid or lightly tinted fill for actions in the content. Use glass
   sparingly for controls floating over the photo. Keep details on one continuous
   surface with readable section headings, values and dividers.
5. Let the body scroll. Omit empty rows and use a compact text header when
   there is no photo. Add a floating bottom toolbar only for distinct, persistent
   commands that the host can keep clear of the last row and keyboard.

**Match JSX example** for a selection with a photo. The parent keeps the
collection mounted and renders this component in `Screen.sheet` only while an
item is selected. Pass the same selection-clearing callback to both exits.

```tsx
import { Button, Image, Sheet, Stack, Text } from 'match-jsx/components';

function ItemSheet({ name, photo, location, close }: {
  name: string; photo: string; location: string; close: () => void;
}) {
  return (
    <Sheet id="item-detail" detents={['large']} bleed onDismiss={close}>
      <Stack dir="z" align="top-end" fill h={220}>
        <Image url={photo} fill h={220} fit="cover" />
        <Stack pad={16}>
          <Button id="close-item" icon="xmark" a11yLabel="Close"
            style="glass" fill={false} w={44} h={44} radius={22} onTap={close} />
        </Stack>
      </Stack>
      <Stack fill align="center" pad={20} gap={6}>
        <Text size={28} fontWeight="bold" align="center" a11yHeading>{name}</Text>
        <Text size={17} align="center">{location}</Text>
      </Stack>
    </Sheet>
  );
}
```

**Before example.** From Items, search results or a place, select Mouse to see
its recorded frame, Mouse, Office · Desk, **Found it** and Move item. Follow with
Last seen, description and Location history. Keep the place itself on the
navigation stack. Preserve the source tab, query, filters and scroll position.
Do not also push the item. For a subsequent task, keep the selected item's ID
until the task completes. Use one presentation at a time.

**Fixtures.** Set `"expectSheet": "item-detail"` and keep `expectPages` equal to
the source stack. Use `"expectSheet": null` for the Close fixture. The UIKit
runner checks the native presentation, renders a phone-width preview and
replays the dismissal callback after dismissing the desktop sheet.

**Verify on device.** Test opening from a scrolled list, cancelling a partial
downward swipe, completing dismissal, closing with × and immediately opening
another item. A cancelled swipe keeps the selection. Both exits clear it once
and leave the original page stack intact. Check long names, missing media,
large text and the final row at narrow and wide widths. MatchCanvas previews
the sheet content. Check detent height, gestures and the system grabber in
UIKit, and that a long body scrolls under a `Sheet.foot` that stays, also with the keyboard up.

See Apple’s [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)
and [Materials](https://developer.apple.com/design/human-interface-guidelines/materials).

### Floating detail headers

Use this header on a pushed detail page. For a selection presented over its
collection, follow [Full-height detail sheets](#full-height-detail-sheets).

Over a photo or other full-width media, use a transparent row with three separate
surfaces. Place Back on the leading edge, a compact title pill in the center, and
the primary menu or action on the trailing edge. Leave the image visible between them.
Use equal 44 pt buttons and symmetric insets so the title stays centered. Give each
button an accessible label. Mark the title as a heading and size the pill to its text.

This heading is a narrow exception to **glass-untouchable**. It identifies the
content underneath and needs no tap action. Keep the surrounding row clear
(**design audit: layered-glass-header**). For a plain detail page without media,
use the standard title without a glass pill.

Keep the photo and descriptive text on a continuous content surface. Use
dividers for navigation rows such as history. Reserve glass for controls
that float over content. Show a grabber only on a sheet people can resize.
A single editing action uses a pencil. An ellipsis opens a menu.
See Apple’s [Materials](https://developer.apple.com/design/human-interface-guidelines/materials)
and [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets) guidance.

## Navigation and layout checks

For each route, replay its opening tap and set `expectPages` to the ordered native
page IDs, for example `["detail", "history.1"]`. Use `[]` for a root. The build
checks the stack and back bindings. The UIKit runner checks the controllers,
pops the top controller and compares the remaining stack with the runtime.
Include a case for each way of entering a page, including an empty library.

For a push from a root with a hidden navigation bar, set `"swipe": true` on
a fixture with one expected page. The Catalyst harness uses a test slide animator
and a UIKit percent-driven transition. It checks alignment at 25%, 50% and 75%,
cancels, repeats and completes. Check the system edge gesture on an iPhone too.

Use `<Page layout="center">` for short content that warrants its own destination,
such as an onboarding step. Let longer content scroll. For routine success,
see [Feedback after an action](#feedback-after-an-action).
List element IDs in visual order in `expectCentered`. Run the UIKit runner at
the default width and again with `--width 420 --height 912`. It measures each
horizontal center and the content group's vertical center inside the safe area.

### Overlap audit

Run `match ux-audit` on Apple silicon with Xcode to measure the visible UIKit
page or sheet. MatchCanvas reports the same `layout-overlap` rule using DOM
geometry. The check reports intersecting controls, icons and text covered by
a later element. Give each important element a stable ID so the report names
both sides and includes the overlap size.

A thumbnail can extend over a photo. Keep it clear of playback controls, time
labels and Close. Test both still and video fixtures. For overlays, give the
positioning stack an explicit width or `fill`. Put controls and the overlapping
thumbnail on separate edges. Only add a grabber through the system sheet.

The default UIKit probe uses 390 pt. Add `"auditWidths": [320, 420]` to the
fixture to replay it at extra widths. MatchApps strict screenshots also run
the narrow and wide Canvas presets for these fixtures. The check uses rectangles
and tolerates a one-point edge intersection. It ignores parent-child containment
and allows scrollable rows to pass under a fixed footer when they can fully
clear it. Check transparent artwork, animation and actual taps on the device.

## Search and cancellation

Use `<Screen search={…}>` for navigation search. Let the system manage placement,
focus and cancellation. Use an inline `<Input kind="search">` when the field belongs
to scrolling content, such as an inventory below a branded heading.

- **Cancel search** ends the search session. In an active inline search, place a separate
  circular `xmark` button on the trailing side of the capsule (right in English).
  Give it a 44 pt target, align its center with the field and leave about 10 pt
  between the two surfaces. Label it “Cancel search” for VoiceOver.
- Show Cancel as soon as editing begins, even with an empty query. Keep it available
  while filtering results. Cancel clears the query, dismisses the keyboard and restores
  the current collection with its filters intact. Hide it when search is idle.
- **Clear text** only erases the query and keeps the field focused. If needed, use
  a small inline clear control for this action. Avoid two identical X buttons.
- Use one material per control. Give an input inside a glass capsule a transparent
  background. Keep its ID and position in the view tree stable while editing.
- Include idle, focused-empty, typed and cancelled states in tests. Verify keyboard
  clearance, focus retention and VoiceOver labels. Document a specific usability
  or platform reason for departing from the default placement.

When implementing inline search, animate the capsule and the trailing Cancel
button together on focus and dismissal. Use `transition="push-trailing"` on
Cancel. Avoid replaying the animation on each keystroke. Respect Reduce Motion.

The **search-cancel-placement** design audit flags a Cancel action inside a glass
search field. An inline Clear action that preserves focus is valid.

## Controls

- Menus, pickers, toggles, date pickers and text fields are the system's: use the JSX primitive, not
  a drawn imitation. Options that fit on screen are `Tabs`/`Choice`; options that do not are a `Menu`.
- Touch targets are at least 44 pt. Icon-only buttons carry a label for the screen reader.
- Icons come from one family per app: the app's own set on its grid, or system symbols at one
  weight, never both side by side. A glyph from another set reads as a different size even at the
  same point size. Draw a missing glyph on the app's grid and compare the whole set rendered side
  by side. Within one control (segments, a toolbar group, a tab bar) every item has an icon or none does.
- A delete or remove on a list row goes in the row's `contextMenu` (long-press) or on the item's own
  page, never as a button on every row.
- Every node key the JSX runtime emits is decoded by Swift Codable, the iOS JSC walk and Kotlin, and
  used by both renderers **(lint: packages/dev/wire-keys.mjs)**.
- Follow [Feedback after an action](#feedback-after-an-action) for completed tasks.

## Navigation, tabs & transitions

- **Pages are pushed, never swapped (`match jsx` refuses it, rule `page-swap`)**: open hierarchical destinations with `usePages` and `<Page>`. The platform animates the push, handles swipe or predictive back and preserves the scroll position below. For contextual inspection, use a [full-height detail sheet](#full-height-detail-sheets).
  ```tsx
  const nav = usePages<{ settings: void; trail: { id: string } }>();
  <Screen title={lit('Trails')} pages={nav.pages({
    settings: (at) => <Page {...at} title={lit('Settings')}>…</Page>,
    trail: (at, { id }) => <Page {...at} title={lit(nameOf(id))}>…</Page>,
  })}>
    <Row onTap={() => nav.push('trail', { id })}>…</Row>
  </Screen>
  ```
  `at` holds the page's id and its way back. `nav.pop()` and `nav.popTo()` go back from code; `nav.top` names the page on top.
  - **What it replaces:** a `page` state that picks the screen's title, body and `onBack`. It looks right in every still picture (fixtures, `fast`, Canvas, a screenshot) and blinks on a phone. AppDev Mobile was built that way from its first commit and nobody saw it until it was held in a hand.
  - **`<Screen onBack>` is not navigation.** It leaves a screen that a native host opened (`onBack={() => emit('close')}`). A back button that comes and goes by page is the swap above.
  - A mode with its own bar and way out (mark up, a picture viewer) is a page. What finishes in one step and returns is a `Sheet`. Signing in or out replaces the root; tabs switch with `tab`.
  - `Page` takes `layout="fit"` for a body with its own `Scroll` (a chat) and `onRefresh`, like `Screen`. Give one native view (`Slot`) to one page at a time.
  - A page built by hand, without `usePages`: its `onBack` must take it and those above it out of `pages`, whatever else is open, because after a swipe the host has already popped it (`match ux-audit`: `page-unexitable`).
  - **Which hosts draw `pages`:** `MUAppHostController` (iPhone) and `MVBundleView` / `MVScreenHost` (Android), which the Starter uses. `MUPageController` and `MVMatchPage` draw one page and log an error when a screen has `pages`: there the app pushes the next page itself, on a command.
  - **How the check works:** it reads the source for a back button tied to a page state, then replays every fixture and every tap in it. Give each page a fixture. A screen that cannot move yet is named with its reason in `match.config.json`, `"pageSwap": { "help": "its host draws one page" }`, and warns on every build.
- **Pushed full-screen pages (`MUPushTransition`)**: A full-screen page reached from a list, card or link (such as a detail or profile page) slides right-to-left (mirrored in RTL) and dismisses left-to-right via an interactive leading-edge swipe that moves the **entire controller** (bar and content together). Never present a pushed page bottom-to-top as `.fullScreen`, and never use a content-only swipe that leaves the bar in place. Attach it with `MUPushTransition.attach(to:)`.
- **Pushed pages on Android (`MVPushMotion`, `MVAppHost`)**: Push and pop use the platform's own activity motion (the new page comes in from 10% on the end side with a quick fade, the page below drifts 10% the other way; RTL mirrored). The system back gesture is predictive: the app forwards `handleOnBackStarted/Progressed/Cancelled` to `MVAppHost.backStarted/backProgressed/backCancelled`, the top page shrinks to 90% with rounded corners over the page below, and letting go finishes the pop from there. A page whose screen has its own `onBack` is still dragged: on release the host runs that back, and a pop it asks for synchronously finishes the gesture (anything else springs back); only an open sheet (`backStaysOnPage`) opts out. A full-screen page with a way back is pushed on the host, never a full-screen window or overlay with a content-only swipe.
- **Tabs**: a tab switch is the system's own transition. A live reload or patch keeps the current tab and facts.
- **Pull-to-reveal scroll views**: set a scroll view's frame and inset behaviour only when they change (setting them during every layout resets the overscroll), and place transformed sheets with `bounds`/`center`, not `frame`.

## Running the lint

```sh
node packages/dev/native-ux.mjs --root <app> --swift <ios source dir> \
  --screens <screens dir> --hosts <your host view types> --glass glassEffect \
  --baseline <file> [--update]
```

`--screens` defaults to `match-screens/screens`, and the default `--hosts` names onlyTrails' types, so
pass your own. From code: `checkNativeUX({ root, swift, hosts, glass, popupShell: { name, allow }, baseline })`.

### Keep content and editors stable during updates

Both `match jsx` and `match ux-audit` replay interactions from fixture cases.

- **status-layout-shift** flags a progress indicator or loading message inserted or removed above retained content in a vertical flow. Use the toolbar, a reserved slot or a trailing notice. Include a populated fixture with a refresh or tap action so the audit can compare the pending state with the original list.
- **live-input-replaced** types a long value into a live text field and checks whether the same ID switches between single-line and multiline controls. Use one editor throughout a draft. A delayed send response should clear only the submitted draft and attachments.

These checks compare rendered nodes. They cannot measure pixel movement or reproduce a native keyboard session.

### Keyboard clearance

On Apple silicon with Xcode, `match ux-audit` runs **keyboard-overlap** on visible
body and footer editors, pushed pages and sheets. It simulates editing notifications
and 320 pt and 390 pt keyboard frames in UIKit. A focused field must remain above the
keyboard and any fixed footer. For a multiline field taller than the available space,
keep the caret visible. Check real typing, keyboard dismissal, floating keyboards and
Android IME behavior on device.

### Match the glass appearance to the screen

Declare the appearance at the root before adding any glass. A dark fill alone does not select dark materials. Use `<Screen scheme="dark" bg="#0d0d10">` with `<match-glass theme="dark" data-theme="dark">` and CSS `color-scheme: dark`. Set all three to light for a light page. Use system appearance only with adaptive fills. Use one standard glass material. Never cover it with a second tint to fix contrast.

Check the inactive tab labels, search field and trailing cancel control in both device appearances. Recheck pushed pages and sheets. Run wire lint on fixtures and check rendered glass after switching themes. Static checks cover strongly light or dark opaque hex roots. Images, adaptive tokens and mixed gradients need visual review.
