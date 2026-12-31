# Before the first screen

One page for whoever designs a Match screen, person or agent. Each line is here because skipping it cost
the person who asked for the app a round of corrections.

## Before designing

1. **Read [NATIVE_UX.md](NATIVE_UX.md) first**, not when a check fails. [JSX.md](JSX.md) says what you can write. NATIVE_UX says what is good.
2. **Name the one thing the page is for and give it the page.** A film, photo, map or chat fills the screen. Everything else floats over it, shrinks or waits to be asked for.
3. **Do not make a small version with a full-screen button.** The page is the viewer.

## While building

4. **A failing UX check is a question about the design.** Look for the design that passes. Write an exception only when you can say what you tried.
5. **Use the real shapes:** tall and wide media, one item and many, long words, still loading, offline.
6. **Never show an empty wait.** Show what you already have (a poster, the last list), then the rest as it comes.
7. **A gesture with no button says what it did:** a toast for a jump, a live readout for a drag.

## Before saying it is ready

8. **Run the app on a phone.** Previews do not show the host's margins, the home bar, glass or the keyboard.
9. **Start live reload and watch the reports together** ([DEV_SERVER.md](DEV_SERVER.md)). Tell the person to shake the phone, and be there when they do.
10. **When the person corrects something, ask what let it through.** Fix the screen, then the doc or check that should have caught it.
