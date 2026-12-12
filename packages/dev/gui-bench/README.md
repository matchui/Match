# Match on GUI Bench for macOS

This is a local startup and idle adapter for [GUI Bench](https://github.com/huacnlee/gui-bench/tree/5be1e050e71f2b498723e01ef48ee48c0e526ef9/macos). The default build runs on macOS through AppKit. A separate Mac Catalyst build runs MatchUIKit as a control. Use an Apple Silicon Mac with Xcode and the macOS 26 SDK or newer, Node 22.13 or newer, Python 3 and NSH 0.9.0. No simulator is needed.

From this directory, with a local checkout of GUI Bench and an interactive desktop, run

```sh
GUI_BENCH=/absolute/path/to/gui-bench
(cd "$GUI_BENCH" && macos/build.sh && cd apps/nsh && nsh package --target macos)
bash build.sh "$GUI_BENCH" appkit
bash build.sh "$GUI_BENCH" catalyst
for name in match-appkit match; do
  exe="$GUI_BENCH/apps/$name/target/release/$name-bench"
  "$exe" --scenario app --rows 3000 --verify
  "$exe" --scenario list --rows 1000000 --verify
done
python3 paired.py "$GUI_BENCH" > paired-results.csv
(cd "$GUI_BENCH" && python3 macos/run.py mac-results.csv match-appkit,match,nsh)
```

For AppKit, add `--snapshot /tmp/dashboard.png` to a verification command to save the initial viewport and the end of the scroll in `/tmp/dashboard.last.png`. Verification and image capture run separately from the timed launches.

The build writes each Match app and an executable link under the corresponding GUI Bench `apps/<name>/target/release` directory. Both targets use the same bundled JavaScript, including the upstream NSH data definitions. The benchmark fixtures stay out of production apps.

## Native rendering

The [native host](appkit/main.swift) uses NSWindow and NSScrollView. [MatchCanvas](../../macos/MatchAppKit/MatchCanvas.swift) lays out single-line text, horizontal rows, vertical stacks, spacers and fixed-size boxes. It draws text through Core Text and fills through Core Graphics. Each visible row retains a display tree instead of a native view per element. Its supported node types cover this static workload. It has no production controls, accessibility tree, general rich text or OTA loader. Unsupported node kinds fail the benchmark.

The two Match builds share [session preparation](Preparation.swift), MatchJSXRuntime, the wire model and the fixed-row range calculation. Each uses its own measurement and drawing code. The AppKit build defines `MATCH_EMBEDDED_ONLY` and compiles the core directly with the Mac adapter. The Catalyst version uses the existing UIKit renderer.

## Native AppKit results, 2026-12-12

The native Match window appeared 29–42% sooner than NSH and 40–43% sooner than Catalyst across these six workloads. Percentages compare median elapsed times on the same M3. The Match app uses a simpler static overview than NSH, so these numbers describe the adapters tested here. They do not establish performance for a fully interactive app or an iPhone.

| Workload | Rows | AppKit ms | Catalyst ms | NSH ms | AppKit MiB | Catalyst MiB | NSH MiB |
|---|---:|---:|---:|---:|---:|---:|---:|
| Dashboard | 30 | 122.4 | 210.2 | 196.7 | 31.56 | 31.08 | 32.39 |
| Dashboard | 300 | 124.2 | 209.1 | 193.4 | 31.86 | 31.28 | 33.47 |
| Dashboard | 1,000 | 125.8 | 210.9 | 197.3 | 31.44 | 31.94 | 36.20 |
| Dashboard | 3,000 | 123.5 | 212.0 | 200.0 | 34.25 | 34.63 | 42.08 |
| Virtual list | 10,000 | 122.3 | 209.5 | 173.1 | 30.91 | 31.31 | 33.41 |
| Virtual list | 1,000,000 | 117.7 | 207.6 | 204.1 | 39.03 | 38.89 | 48.50 |

AppKit's settled footprint was lower than NSH's at all six sizes. Its peak footprint was higher at every size, reaching 54.17 MiB on the million-row list versus 48.88 MiB for NSH and 41.30 MiB for Catalyst.

- [Launch measurements](macos-m3-appkit-launches.csv) include all six permutations of launch order per size. Each app started twice in each position. All 108 windows measured 1254 × 784 at first detection. AppKit beat NSH in 36 out of 36 matched launches.
- [Upstream results](macos-m3-appkit.csv) contain the independent 54 launches with idle sampling. Each footprint above comes from one settled process. The CSV also reports peak memory, CPU time, wakeups and executable sizes. The runner calls its footprint columns MB but divides bytes by 1,048,576.
- The native adapter uses an opaque background color, a borderless window without a shadow, and 8-bit sRGB backing at the screen's full pixel scale. The first AppKit implementation allocated half-float drawing buffers for the same colors. That version used 51.69 MiB for the 3,000-order dashboard. The window format, background and cleanup of temporary launch objects changed together.
- The Mac tool measures when WindowServer first lists a window. It does not wait for pixels, benchmark scrolling or time reactions to input. See the [upstream measurement definitions](https://github.com/huacnlee/gui-bench/tree/5be1e050e71f2b498723e01ef48ee48c0e526ef9/macos) for details.

## Reading results

- The upstream macOS tool times the first window listed by WindowServer. It counts three launches per size. It samples the last process after two seconds of settling and three seconds idle. Apps may show a window at different points in initialization. This metric cannot establish which app draws usable content first.
- All dashboards generate all orders and messages. Match initializes its JS session while the window system starts and waits for data before showing the window. Both Match renderers request the visible rows plus a one-row margin through MatchJSXRuntime. The app builds JS and Swift nodes only for those requests. NSH uses its own offscreen culling. The different amounts of offscreen work are part of what this comparison measures.
- The Match dashboard approximates the initial overview. It uses static controls and simplified chart and sidebar styling, with a hand-written wire producer in place of a TSX compiler. It has no interactive pages or live updates. It is not a conforming entry in the Linux benchmark.
- For the virtual list all three apps allocate the upstream index array. Each Match renderer uses the same row provider for the virtual list and dashboard. The untimed verification checks the content height, mounted row count and displayed order numbers after jumping to the end, the middle and back.
- The local run used an Apple M3 on macOS 27.2.1, GUI Bench commit `5be1e05`, and NSH 0.9.0 with its prebuilt runner. All apps request a 1280 × 800 window. The paired CSV records the first dimensions reported by WindowServer. The prebuilt NSH runner includes extra features. Executable sizes exclude system frameworks, resources and JavaScript bundles.

## Earlier Catalyst results with fixed-height rows, 2026-12-12

Match used less memory at all six sizes. NSH opened a window sooner at all six median launch times. For the 3,000-order dashboard, the change to on-demand nodes reduced Match's footprint from 130.77 to 34.58 MiB. The gap between the two Match list sizes fell from 268.7 ms in the original run to 6.4 ms in the paired run. The two runs were taken at different times and under different loads.

| Scenario | Rows | Match window ms | NSH window ms | Match MiB | NSH MiB |
|---|---:|---:|---:|---:|---:|
| Dashboard | 30 | 253.8 | 229.8 | 31.67 | 33.52 |
| Dashboard | 300 | 256.1 | 225.0 | 31.84 | 33.91 |
| Dashboard | 1,000 | 250.3 | 227.9 | 32.08 | 36.52 |
| Dashboard | 3,000 | 258.4 | 238.9 | 34.58 | 42.80 |
| Virtual list | 10,000 | 253.0 | 206.4 | 31.47 | 32.53 |
| Virtual list | 1,000,000 | 259.4 | 241.4 | 39.19 | 47.69 |

Memory comes from the [official 36-launch matrix](macos-m3-windowed.csv). A separate earlier attempt overlapped a large build and was discarded. Launch times still varied in the sequential matrix, so the table uses the median of [six alternating pairs per size](macos-m3-pairs.csv) measured by the same macbench executable with idle sampling disabled. All 72 windows were detected. All samples, including outliers, are included. Observed window sizes varied from 1254 × 784 to 1258 × 786.

A [separate control](macos-m3-control.csv) launched an empty Catalyst window with the same scene configuration, then Match and NSH with 30 orders. After one warmup round, the six-run medians were 223.6, 254.9 and 219.7 ms respectively. The control estimates the cost of bringing up Catalyst on this Mac. It is not a guaranteed lower bound or a measurement of iPhone startup.

## Original baseline, 2026-12-12

[Raw results](macos-m3.csv) include min, median and max launch times, memory, idle CPU, wakeups and executable sizes. All 36 launches produced windows. The official script ran the Match matrix first, then NSH. The order and small sample sizes may influence results.

| Scenario | Rows | Match window ms | NSH window ms | Match MiB | NSH MiB |
|---|---:|---:|---:|---:|---:|
| Dashboard | 30 | 281.3 | 228.0 | 34.30 | 33.14 |
| Dashboard | 300 | 277.3 | 225.3 | 43.19 | 33.99 |
| Dashboard | 1,000 | 307.3 | 245.0 | 66.70 | 36.27 |
| Dashboard | 3,000 | 381.7 | 235.2 | 130.77 | 42.67 |
| Virtual list | 10,000 | 260.5 | 225.8 | 31.45 | 32.30 |
| Virtual list | 1,000,000 | 529.2 | 233.2 | 51.34 | 49.47 |

The original dashboard retained all JS and Swift order nodes and deferred only native view creation. Its separate virtual-list scenario used UITableView.
