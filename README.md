# @local/system-monitor-tab

System resource rings and per-device history charts in a DSH Conversation view tab.

![The page: rings for the current share and one chart per device](docs/preview.svg)

## What you see

Open the View row above the transcript — the tabs that already carry **Chat** and **Trajectory** — and pick
**システムリソース / System resources**; it is registered after them (order 20).

Each device is one card:

- **rings** for its current state — the arc is the share of that value's maximum, and the current value and
  the maximum are written under the ring (`6 GiB / 16 GiB`, `2.10 GHz / 4.70 GHz`, `61 °C / 95 °C`);
- **one chart** below them holding that device's whole history, every field on one set of axes (CPU usage,
  clock and temperature together; per disk read, write and busy; per GPU utilisation, VRAM, clock, power and
  temperature), each field auto-scaled to its own range. The horizontal axis is **always the last 4 minutes**,
  newest at the right edge, whatever `historySize` is: keep at least `240000 / sampleIntervalMs` samples (150 at
  the 2 s default) or the left side stays empty and the footnote says so. The page writes the span in its heading
  and in the footnote under the charts, and the scale follows only the points on show, so an old spike outside the
  window cannot flatten the current view;
- key/value rows for values with no share to draw (counts, clocks, cumulative bytes).

Per-core usage is the exception: it is a row of **bars**, one per core, current value only — one history line
per core would only swallow the CPU chart.

| Group | Rows |
|---|---|
| CPU | rings for usage %, clock (against the boost ceiling) and temperature (against the sensor limit, or the configured guess when the sensor publishes none); a chart with all three on one set of axes; a per-core bar row (current value only); core count and load average |
| Memory | rings for RAM share and swap share; a chart with both; free, cache, RAM clock (MT/s, opt-in) |
| GPU (per device) | rings for utilisation, VRAM, core clock, power draw against the power limit, temperature and fan; a chart with utilisation, VRAM share, clock, power and temperature; P-state in the card corner |
| Disk I/O (per device) | rings for read MB/s and write MB/s against their observed peak and for busy %; a chart with all three; device temperature and cumulative bytes |
| Storage (per mount) | a ring for used / total, and free |
| Network (per interface) | rings for receive and transmit rate against their observed peak; a chart with both; cumulative bytes |
| Processes | the busiest by CPU share, with RSS |

A block device or interface that has never transferred a byte since boot is left out of the list entirely.
A rate whose maximum is an observed peak says so in the page footnote. A disk or interface that is doing
nothing answers **0**, not a gap. Values with no source answer `—` instead of an invented maximum.
A device that drops out of one sample answers null and its line is bridged across the hole; the line breaks
only where the sampler was silent for longer than the beat allows, so a reopened tab never stitches hour-old
samples onto recent ones, and the first sample after a stop leaves its rates unknown instead of inventing a
spike for the idle stretch it spans.

## How it works

- `index.js` (Host) samples `/proc/stat`, `/proc/meminfo`, `/proc/diskstats`, `/proc/net/dev`, `/proc/mounts`,
  `/sys/devices/system/cpu/*/cpufreq`, `/sys/class/hwmon`, `/sys/class/drm`, `/sys/block` and `nvidia-smi`,
  keeps the last `historySize` samples, and answers one exact Fetch route
  (`/api/system-monitor-tab/snapshot`, owner-authenticated, same origin).
- `client.js` (Client) registers a Conversation view tab — `conversation.view` with order 20, so it sits right
  after Chat and Trajectory — and polls that route while the tab is showing. The tab needs a foreground Session;
  it is not offered on the blank home.
- The Host also answers other Host plugins with the same snapshot through the `systemMonitor` service.
- Sampling stops `idleTimeoutMs` (default 2 minutes) after the last poll, so a closed tab costs nothing.

## Privacy and safety

The Host reads `/proc/stat`, `/proc/meminfo`, `/proc/diskstats`, `/proc/net/dev`, `/proc/loadavg`, `/proc/uptime`,
`/proc/mounts`, `/sys/block`, `/sys/class/drm`, `/sys/class/hwmon` and `/sys/devices/system/cpu/*/cpufreq`. It
writes nothing, keeps nothing on disk, and makes **no outbound request**: the Client only fetches this plugin's own
same-origin route.

Still worth reading before installing on a machine you share:

- The snapshot names your **hostname, CPU model, mount points, block devices, interfaces, and the busiest process
  names**. It reaches the harness owner through an owner-authenticated route, and any other Host plugin through the
  `systemMonitor` service. `topProcesses: 0` drops process names; `networkExclude` and `diskExclude` hide rows.
- **`ramClockCommand` is run as `/bin/sh -c <that string>`** as the user DSH runs under (the commented example uses
  `sudo`), because DRAM SPD normally needs root. It is empty by default — set it only to a command you wrote.
  Plugin `config` is code: `nvidiaSmiPath` is the same kind of choice.
- GPU probing calls `nvidia-smi` with `execFile` (no shell) and reads AMD sysfs entries; `gpuEnabled: false` skips
  both.

## Configuration

Set in the plugin's `config` (see `cordis.patch.yml` in this package for commented keys):
`sampleIntervalMs`, `historySize`, `idleTimeoutMs`, `gpuEnabled`, `nvidiaSmiPath`, `amdGpuEnabled`,
`cpuTempMaxC`, `topProcesses`, `ramClockCommand`, `networkExclude`, `diskExclude`.

`ramClockCommand` is the only way DRAM speed appears: reading SPD normally needs root, so nothing is probed
until you name a command whose output contains a speed such as `3200 MT/s`.

## Install from a clone

Point DSH at the cloned folder — it installs a bundle from a directory:

```
plugin_manager install_bundle /absolute/path/to/system-monitor-tab
```

After editing these files, reload the row (`set_plugin` on its entry, or disable then enable it in the Plugin
Manager). `engines.dsh` in `package.json` requires `>=0.4.0-alpha.1` with no upper bound, so later DSH releases keep
loading it; a DSH older than that blocks activation until the requirement is met or explicitly exempted.
`private: true` keeps this out of npm by accident — it is meant to be cloned and installed as a bundle.

## Limits

- Linux-first: `/proc` and `/sys` drive most rows, so on other platforms those rows show `—`.
- Device busy % comes from the kernel's per-device busy time; kernels that do not track request timing report
  `—` rather than claiming an idle disk.
- CPU temperature maximum falls back to `cpuTempMaxC` (default 100 °C) when the sensor publishes no limit.
- AMD sysfs rows report the visible VRAM window and, where published, package power (`PPT`).
- Process CPU share assumes 100 Hz jiffies and 4 KiB pages.
