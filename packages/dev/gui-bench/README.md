# Match on GUI Bench for macOS

This is a local startup and idle adapter for [GUI Bench](https://github.com/huacnlee/gui-bench/tree/5be1e050e71f2b498723e01ef48ee48c0e526ef9/macos). It runs MatchUIKit under Mac Catalyst on Apple Silicon. It needs the macOS 26 SDK or newer, Node 22.13 or newer, Python 3 and the NSH 0.9.0 CLI. No simulator is needed.

From this directory, with a local checkout of GUI Bench and an interactive desktop, run

```sh
GUI_BENCH=/absolute/path/to/gui-bench
(cd "$GUI_BENCH" && macos/build.sh && cd apps/nsh && nsh package --target macos)
bash build.sh "$GUI_BENCH"
"$GUI_BENCH/apps/match/target/release/match-bench" --scenario app --rows 3000 --verify
"$GUI_BENCH/apps/match/target/release/match-bench" --scenario list --rows 1000000 --verify
(cd "$GUI_BENCH" && python3 macos/run.py mac-results.csv match,nsh)
python3 paired.py "$GUI_BENCH" > paired-results.csv
```

The build writes only the Match app and executable link under the checkout's `apps/match/target/release`. It reads the NSH data generators from that checkout at build time. It does not bundle GUI Bench fixtures into a production app.

## Reading results

- The upstream macOS tool times the first window listed by WindowServer. It counts three launches per size. It samples the last process after two seconds of settling and three seconds idle. Apps may show a window at different points in initialization. This metric cannot establish which app draws usable content first.
- Both dashboards generate all orders and messages. Match prepares its independent JS session while Catalyst starts. The scene waits for data before showing the window. MUFixedRowList requests the visible rows plus a one-row margin through MatchJSXRuntime. The app builds JS and Swift nodes only for those requests. NSH uses its own offscreen culling. The different amounts of offscreen work are part of what this comparison measures.
- The Match dashboard approximates the initial overview. It uses static controls and simplified chart and sidebar styling, with a hand-written wire producer in place of a TSX compiler. It has no interactive pages or live updates. It is not a conforming entry in the Linux benchmark.
- For the virtual list both apps allocate the upstream index array. Match uses the same MUFixedRowList for the virtual list and dashboard. The untimed verification checks the content height, mounted row count and displayed order numbers after jumping to the end, the middle and back.
- The local run used an Apple M3 on macOS 27.2.1, GUI Bench commit `5be1e05`, and NSH 0.9.0 with its prebuilt runner. Both reported 1254 × 784 windows in the size check. The prebuilt NSH runner includes extra features. Executable sizes exclude system frameworks, resources and JavaScript bundles.

## Fixed-height rows, 2026-12-12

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
