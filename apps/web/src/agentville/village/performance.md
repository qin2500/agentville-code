# Village fixture check, 2026-12-22

Node 26.15.1, engine package 0.1.12, bundled six-styles fixture, 42 agents, six projects, seed 1234567. No live engine or account data.

The legacy host's toView and the fork's toSnapshot produced equal views at fixture time. I saved the legacy layout at 1×, imported a version 1 world-plan response into empty storage and rebuilt at 1/16× with a different installation salt. All persisted blocks and lots matched by deep equality. Both builds contained 1,632 objects. This checks geometry and object counts. It does not measure raster quality.

I alternated between rebuilding both views at 1/16× with fresh build caches, navigation and simulation, discarding two warmups per path. Ten measured builds per path gave these median main-thread CPU times.

| Legacy   | Fork     |
| -------- | -------- |
| 14.72 ms | 14.48 ms |

A repeat gave 14.39 ms for legacy and 14.80 ms for the fork. Neither run establishes a speedup or proves the browser performance budget. Wall time varied heavily under concurrent load. The first wall-time run had medians of 75.37 ms and 88.65 ms respectively. These measurements exclude browser painting, GPU work and network latency.

With a stub document and frame queue, the real canvas host queued one visible frame. Hiding the document cancelled it. After 100 empty snapshots, camera steps and bubble changes the queue, frame counter and mover counter were all zero. The Replay browser test covers the populated case. Pixel comparison remains unverified.

# Browser frame times, 2026-12-23

`vp run test:agentville perf` in apps/web, engine package 0.1.13: the real page and engine with 400 agents, 1440×900, headless Chromium drawing on the CPU, on a busy machine (load average about 48).

| Zoom | Frames a second | Median | 95th percentile | Main thread |
| ---- | --------------- | ------ | --------------- | ----------- |
| 2×   | 8.0             | 1.6 ms | 2.2 ms          | 8%          |
| 1/4× | 7.8             | 2.6 ms | 3.4 ms          | 10%         |

The legacy budget for this town is 4 ms at the 95th percentile. The test fails above 16 ms, so that a slow machine alone does not fail it.
