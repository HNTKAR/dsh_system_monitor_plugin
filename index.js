/**
 * System monitor tab — Host half.
 *
 * Samples the machine this Host runs on — CPU usage, clock and temperature,
 * RAM, per-disk read and write throughput, per-mount capacity, network
 * throughput and GPU (NVIDIA through `nvidia-smi`, AMD through sysfs) — and
 * serves one JSON snapshot on an exact `/api` Fetch route for this bundle's
 * right-Sidebar tab.
 *
 * Only `node:*` is imported: a locally installed bundle resolves bare
 * specifiers from the profile, so the sampler works with no dependencies.
 *
 * Rate counters (disk, network, per-process CPU) need one previous sample to
 * become a number. Until then they are `null` and the tab shows `—`. A device
 * that is simply idle answers 0, which is what the idle disk reports.
 *
 * The loop idles when no tab has polled for `idleTimeoutMs`, so an unopened
 * tab costs nothing; the next poll restarts it.
 *
 * @module @local/system-monitor-tab
 */

import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import os from 'node:os'

/** Loader name used in diagnostics. */
export const name = 'system-monitor-tab'

/** Services this plugin needs: the exact Fetch route registry. */
export const inject = ['connection']

/** Exact route below the shared `/api` channel, polled by this bundle's Client tab. */
export const ROUTE_PATH = '/api/system-monitor-tab/snapshot'

/** Configuration defaults, applied to any omitted field. */
const DEFAULTS = {
  /** Milliseconds between samples. */
  sampleIntervalMs: 2000,
  /** Samples kept for the charts and peak values; 0 keeps none. The charts always span
   four minutes, so this must cover it: historySize × sampleIntervalMs ≥ 240000. */
  historySize: 150,
  /** Stop sampling after this long without a poll; 0 keeps sampling always. */
  idleTimeoutMs: 120000,
  /** Read GPUs at all. */
  gpuEnabled: true,
  /** `nvidia-smi` executable; empty skips the NVIDIA probe. */
  nvidiaSmiPath: 'nvidia-smi',
  /** Read AMD GPUs from `/sys/class/drm` and `/sys/class/hwmon`. */
  amdGpuEnabled: true,
  /** CPU temperature ceiling used when the sensor publishes no limit. */
  cpuTempMaxC: 100,
  /** How many processes to list by CPU share; 0 disables the probe. */
  topProcesses: 6,
  /** DRAM speed in MT/s, stated by hand; 0 leaves the gauge unknown. */
  ramClockMTps: 0,
  /** Optional command whose output contains the DRAM speed in MT/s; empty skips the probe. */
  ramClockCommand: '',
  /** Network interfaces ignored entirely. */
  networkExclude: ['lo'],
  /** Block-device name prefixes ignored for throughput. */
  diskExclude: ['loop', 'ram', 'zram', 'sr', 'dm-'],
}

/** Numeric configuration fields with their bounds; out-of-range values fall back. */
const NUMBER_FIELDS = {
  sampleIntervalMs: [500, 60000],
  historySize: [0, 2000],
  idleTimeoutMs: [0, 600000],
  cpuTempMaxC: [20, 150],
  topProcesses: [0, 25],
  ramClockMTps: [0, 20000],
}

/** Filesystem types whose mounts carry capacity worth showing. */
const REAL_FILESYSTEMS = new Set([
  'ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'zfs', 'jfs', 'reiserfs',
  'ntfs', 'ntfs3', 'exfat', 'vfat', 'fuseblk', 'f2fs', 'apfs',
])

/** hwmon driver names whose `temp1` is a CPU package reading, in preference order. */
const CPU_HWMON_NAMES = ['k10temp', 'zenpower', 'coretemp', 'cpu_thermal', 'cpu-thermal', 'soc_thermal']

/** Bytes per sector in `/proc/diskstats`. */
const SECTOR_BYTES = 512

/** MiB divisor. */
const MIB = 1024 * 1024

/**
 * Read one file as UTF-8 text.
 * @param {string} target - absolute path.
 * @returns {Promise<string | null>} the text, or `null` when unreadable.
 */
async function readText(target) {
  try {
    return await fs.readFile(target, 'utf8')
  } catch {
    return null
  }
}

/**
 * Read one file and parse it as a number.
 * @param {string} target - absolute path.
 * @param {number} [scale] - divisor applied to the parsed number.
 * @returns {Promise<number | null>} the scaled value, or `null` when absent or not a number.
 */
async function readNumber(target, scale = 1) {
  const text = await readText(target)
  if (text === null) return null
  const value = Number.parseFloat(text.trim())
  return Number.isFinite(value) ? value / scale : null
}

/**
 * List the direct children of a directory, empty when it cannot be read.
 * @param {string} target - absolute path.
 * @returns {Promise<string[]>} entry names.
 */
async function readdir(target) {
  try {
    return await fs.readdir(target)
  } catch {
    return []
  }
}

/**
 * Resolve symlinks without throwing.
 * @param {string} target - absolute path.
 * @returns {string | undefined} the real path, or `undefined` when it does not exist.
 */
function realPath(target) {
  try {
    return realpathSync(target)
  } catch {
    return undefined
  }
}

/**
 * Run one short command and resolve with its trimmed stdout.
 * @param {string} command - executable to run.
 * @param {string[]} args - arguments.
 * @param {number} timeoutMs - kill after this long.
 * @returns {Promise<string | null>} stdout, or `null` on any failure.
 */
function runCommand(command, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024, encoding: 'utf8' }, (error, stdout) => {
      resolve(error ? null : (stdout ?? '').trim())
    })
  })
}

/**
 * Apply configuration defaults and bounds.
 * @param {Record<string, unknown> | undefined} raw - the row's config.
 * @param {{ warn: (message: string, error?: unknown) => void }} logger - Host logger.
 * @returns {typeof DEFAULTS} resolved configuration.
 */
function resolveConfig(raw, logger) {
  const config = { ...DEFAULTS, ...(raw ?? {}) }
  for (const [field, [min, max]] of Object.entries(NUMBER_FIELDS)) {
    const value = Number(config[field])
    if (!Number.isFinite(value)) {
      logger.warn(`system-monitor-tab: ignoring non-numeric ${field}`)
      config[field] = DEFAULTS[field]
    } else if (value < min || value > max) {
      logger.warn(`system-monitor-tab: ${field}=${value} is outside ${min}..${max}; using the default`)
      config[field] = DEFAULTS[field]
    } else {
      config[field] = Math.round(value)
    }
  }
  if (!Array.isArray(config.networkExclude)) config.networkExclude = [...DEFAULTS.networkExclude]
  if (!Array.isArray(config.diskExclude)) config.diskExclude = [...DEFAULTS.diskExclude]
  if (typeof config.nvidiaSmiPath !== 'string') config.nvidiaSmiPath = DEFAULTS.nvidiaSmiPath
  if (typeof config.ramClockCommand !== 'string') config.ramClockCommand = ''
  return config
}

/**
 * Parse `/proc/stat` CPU lines into cumulative jiffies.
 * @param {string | null} text - the file contents.
 * @returns {{ total: number, idle: number, cores: Array<{ total: number, idle: number }> }} sums; `idle` folds idle and iowait.
 */
function parseCpuStat(text) {
  const result = { total: 0, idle: 0, cores: [] }
  if (text === null) return result
  for (const line of text.split('\n')) {
    if (!line.startsWith('cpu')) continue
    const parts = line.trim().split(/\s+/)
    const values = parts.slice(1).map(Number)
    if (values.length === 0 || values.some(value => !Number.isFinite(value))) continue
    const total = values.reduce((sum, value) => sum + value, 0)
    const idle = (values[3] ?? 0) + (values[4] ?? 0)
    const reading = { total, idle }
    if (parts[0] === 'cpu') {
      result.total = total
      result.idle = idle
    } else {
      result.cores.push(reading)
    }
  }
  return result
}

/**
 * Parse `/proc/meminfo` into MiB.
 * @param {string | null} text - the file contents.
 * @returns {Record<string, number>} the fields the tab shows; absent fields are 0.
 */
function parseMeminfo(text) {
  const values = { memTotal: 0, memAvailable: 0, memFree: 0, buffers: 0, cached: 0, reclaimable: 0, swapTotal: 0, swapFree: 0, dirty: 0 }
  if (text === null) return values
  for (const line of text.split('\n')) {
    const match = /^(\w+):\s+(\d+)\s*kB/.exec(line)
    if (match === null) continue
    const kib = Number(match[2])
    switch (match[1]) {
      case 'MemTotal': values.memTotal = kib / 1024; break
      case 'MemAvailable': values.memAvailable = kib / 1024; break
      case 'MemFree': values.memFree = kib / 1024; break
      case 'Buffers': values.buffers = kib / 1024; break
      case 'Cached': values.cached = kib / 1024; break
      case 'SReclaimable': values.reclaimable = kib / 1024; break
      case 'SwapTotal': values.swapTotal = kib / 1024; break
      case 'SwapFree': values.swapFree = kib / 1024; break
      case 'Dirty': values.dirty = kib / 1024; break
      default: break
    }
  }
  return values
}

/**
 * Parse `/proc/diskstats` into cumulative counters.
 *
 * The fields are the kernel's documented order: reads completed, reads merged,
 * sectors read, time reading, writes completed, writes merged, sectors written,
 * time writing, discards…, flush…, I/Os in progress, time doing I/O, weighted.
 * @param {string | null} text - the file contents.
 * @returns {Map<string, { reads: number, writes: number, readSectors: number, writeSectors: number, busyMs: number }>} one row per device name.
 */
function parseDiskstats(text) {
  const rows = new Map()
  if (text === null) return rows
  for (const line of text.split('\n')) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 14) continue
    const name = parts[2]
    const numbers = parts.slice(3).map(Number)
    if (numbers.length < 11 || numbers.some(value => !Number.isFinite(value))) continue
    rows.set(name, {
      reads: numbers[0], readSectors: numbers[2],
      writes: numbers[4], writeSectors: numbers[6],
      // Current kernels end with in-progress, time doing I/O, weighted time;
      // the older 11-field layout ends with in-progress, time doing I/O.
      busyMs: numbers.length >= 16 ? numbers[15] : numbers[9],
    })
  }
  return rows
}

/**
 * Parse `/proc/net/dev` into cumulative counters.
 * @param {string | null} text - the file contents.
 * @returns {Map<string, { rxBytes: number, txBytes: number, rxPackets: number, txPackets: number }>} one row per interface.
 */
function parseNetDev(text) {
  const rows = new Map()
  if (text === null) return rows
  for (const line of text.split('\n').slice(2)) {
    const split = line.split(':')
    if (split.length < 2) continue
    const name = split[0].trim()
    const values = split.slice(1).join(':').trim().split(/\s+/).map(Number)
    if (values.length < 10 || values.some(value => !Number.isFinite(value))) continue
    rows.set(name, { rxBytes: values[0], txBytes: values[8], rxPackets: values[1], txPackets: values[9] })
  }
  return rows
}

/**
 * Parse `/proc/mounts`, keeping one entry per device on a real filesystem.
 * @param {string | null} text - the file contents.
 * @returns {Array<{ device: string, mountpoint: string, fstype: string }>} the mounts to stat.
 */
function parseMounts(text) {
  if (text === null) return []
  const chosen = new Map()
  for (const line of text.split('\n')) {
    const parts = line.split(/\s+/)
    if (parts.length < 3) continue
    const [device, rawMount, fstype] = parts
    if (!REAL_FILESYSTEMS.has(fstype)) continue
    const mountpoint = rawMount.replace(/\\040/g, ' ').replace(/\\011/g, '\t')
    const key = fstype === 'vfat' || device.startsWith('/dev/') ? device : `${device}:${mountpoint}`
    const previous = chosen.get(key)
    if (previous === undefined || mountpoint.length < previous.mountpoint.length) chosen.set(key, { device, mountpoint, fstype })
  }
  return [...chosen.values()]
}

/**
 * Parse `/proc/<pid>/stat`, whose second field may contain spaces and brackets.
 * @param {string | null} text - the file contents.
 * @returns {{ comm: string, cpuJiffies: number, rssPages: number } | undefined} the process reading.
 */
function parseProcessStat(text) {
  if (text === null) return undefined
  const open = text.indexOf('(')
  const close = text.lastIndexOf(')')
  if (open < 0 || close < open) return undefined
  const rest = text.slice(close + 1).trim().split(/\s+/)
  const utime = Number(rest[11])
  const stime = Number(rest[12])
  const rss = Number(rest[21])
  if (!Number.isFinite(utime) || !Number.isFinite(stime)) return undefined
  return { comm: text.slice(open + 1, close), cpuJiffies: utime + stime, rssPages: Number.isFinite(rss) ? rss : 0 }
}

/**
 * List hwmon chips, preferring the CPU, GPU, and NVMe readings.
 * @returns {Promise<Array<{ dir: string, name: string, realDevice: string | undefined, temps: Array<{ label: string, input: number | null, max: number | null }> }>>} every readable chip.
 */
async function listHwmon() {
  const root = '/sys/class/hwmon'
  const chips = []
  for (const entry of await readdir(root)) {
    const dir = `${root}/${entry}`
    const name = (await readText(`${dir}/name`))?.trim()
    if (name === undefined || name === '') continue
    const temps = []
    for (const file of await readdir(dir)) {
      const match = /^temp(\d+)_input$/.exec(file)
      if (match === null) continue
      const index = match[1]
      const input = await readNumber(`${dir}/temp${index}_input`, 1000)
      if (input === null) continue
      const label = (await readText(`${dir}/temp${index}_label`))?.trim() ?? ''
      const max = await readNumber(`${dir}/temp${index}_max`, 1000) ?? await readNumber(`${dir}/temp${index}_crit`, 1000)
      temps.push({ label, input, max })
    }
    chips.push({ dir, name, realDevice: realPath(`${dir}/device`), temps })
  }
  return chips
}

/**
 * Pick the CPU package temperature.
 * @param {Awaited<ReturnType<typeof listHwmon>>} chips - hwmon chips.
 * @param {typeof DEFAULTS} config - resolved configuration.
 * @returns {{ tempC: number | null, maxC: number, source: string }} the reading and its ceiling.
 */
function pickCpuTemp(chips, config) {
  for (const name of CPU_HWMON_NAMES) {
    const chip = chips.find(entry => entry.name === name)
    if (chip === undefined || chip.temps.length === 0) continue
    const preferred = chip.temps.find(temp => ['tctl', 'tdie', 'package id 0', 'tc'].includes(temp.label.toLowerCase()))
      ?? chip.temps.find(temp => temp.label.toLowerCase() !== 'tdie')
      ?? chip.temps[0]
    return {
      tempC: preferred.input,
      maxC: preferred.max ?? config.cpuTempMaxC,
      maxMeasured: preferred.max !== null && preferred.max !== undefined,
      source: `${name}${preferred.label === '' ? '' : ` ${preferred.label}`}`,
    }
  }
  const anyChip = chips.find(chip => chip.temps.length > 0 && !['nvme', 'amdgpu', 'gigabyte_wmi', 'acpitz'].includes(chip.name))
  if (anyChip !== undefined) {
    return {
      tempC: anyChip.temps[0].input,
      maxC: anyChip.temps[0].max ?? config.cpuTempMaxC,
      maxMeasured: anyChip.temps[0].max !== null && anyChip.temps[0].max !== undefined,
      source: anyChip.name,
    }
  }
  return { tempC: null, maxC: config.cpuTempMaxC, maxMeasured: false, source: '' }
}

/**
 * Read per-core CPU frequency from sysfs.
 * @param {number} coreCount - cores to read.
 * @returns {Promise<{ currentMHz: number | null, peakMHz: number | null, ceilingMHz: number | null }>} kilohertz values converted to megahertz.
 */
async function readCoreFrequencies(coreCount) {
  const current = []
  let ceiling = null
  for (let index = 0; index < coreCount; index += 1) {
    const base = `/sys/devices/system/cpu/cpu${index}/cpufreq`
    const value = await readNumber(`${base}/scaling_cur_freq`, 1000)
    if (value !== null) current.push(value)
    const max = await readNumber(`${base}/cpuinfo_max_freq`, 1000) ?? await readNumber(`${base}/scaling_max_freq`, 1000)
    if (max !== null && (ceiling === null || max > ceiling)) ceiling = max
  }
  if (current.length === 0) return { currentMHz: null, peakMHz: null, ceilingMHz: ceiling }
  const mean = current.reduce((sum, value) => sum + value, 0) / current.length
  return { currentMHz: mean, peakMHz: Math.max(...current), ceilingMHz: ceiling }
}

/** NVIDIA query fields, richest first; a driver that rejects one falls back. */
const NVIDIA_FIELD_SETS = [
  [
    'index', 'name', 'utilization.gpu', 'memory.total', 'memory.used', 'memory.free',
    'clocks.current.graphics', 'clocks.max.graphics', 'clocks.current.memory',
    'power.draw', 'power.limit', 'temperature.gpu', 'fan.speed', 'pstate',
  ],
  ['index', 'name', 'utilization.gpu', 'memory.total', 'memory.used', 'memory.free'],
]

/**
 * Query NVIDIA GPUs through `nvidia-smi`.
 * @param {typeof DEFAULTS} config - resolved configuration.
 * @param {number} fieldSet - index of the field set that worked last time.
 * @returns {Promise<{ rows: Array<Record<string, unknown>>, fieldSet: number }>} one row per GPU and the field set that answered.
 */
async function readNvidiaGpus(config, fieldSet) {
  if (config.nvidiaSmiPath === '') return { rows: [], fieldSet }
  // Try the set that answered last time first, then the simpler ones.
  const start = NVIDIA_FIELD_SETS[fieldSet] === undefined ? 0 : fieldSet
  const order = NVIDIA_FIELD_SETS.map((_, index) => index)
  order.splice(order.indexOf(start), 1)
  order.unshift(start)
  for (const index of order) {
    const fields = NVIDIA_FIELD_SETS[index]
    const stdout = await runCommand(
      config.nvidiaSmiPath,
      ['--query-gpu', fields.join(','), '--format=csv,noheader,nounits'],
      3000,
    )
    if (stdout === null || stdout === '') continue
    const rows = stdout.split('\n').filter(line => line.trim() !== '').map((line) => {
      const cells = line.split(',').map(cell => cell.trim())
      const named = Object.fromEntries(fields.map((field, position) => [field, cells[position]]))
      const number = (field) => {
        const value = Number.parseFloat(named[field])
        return Number.isFinite(value) ? value : null
      }
      return {
        vendor: 'nvidia',
        name: named.name ?? 'NVIDIA GPU',
        utilPct: number('utilization.gpu'),
        memTotalMiB: number('memory.total'),
        memUsedMiB: number('memory.used'),
        memFreeMiB: number('memory.free'),
        clockMHz: number('clocks.current.graphics'),
        clockMaxMHz: number('clocks.max.graphics'),
        memClockMHz: number('clocks.current.memory'),
        powerW: number('power.draw'),
        powerMaxW: number('power.limit'),
        tempC: number('temperature.gpu'),
        tempMaxC: null,
        fanPct: number('fan.speed'),
        pstate: named.pstate ?? '',
      }
    })
    return { rows, fieldSet: index }
  }
  return { rows: [], fieldSet }
}

/**
 * Read AMD GPUs from sysfs, one entry per DRM card owned by AMD.
 * @param {Awaited<ReturnType<typeof listHwmon>>} chips - hwmon chips, used for temperature, power, and clock.
 * @returns {Promise<Array<Record<string, unknown>>>} one row per card.
 */
async function readAmdGpus(chips) {
  const cards = []
  const seen = new Set()
  for (const entry of await readdir('/sys/class/drm')) {
    const deviceDir = `/sys/class/drm/${entry}/device`
    const vendor = (await readText(`${deviceDir}/vendor`))?.trim()
    if (vendor !== '0x1002') continue
    // One card appears as card0, card1, renderD128…: keep the first view of each device.
    const realDevice = realPath(deviceDir)
    if (realDevice !== undefined) {
      if (seen.has(realDevice)) continue
      seen.add(realDevice)
    }
    const uevent = await readText(`${deviceDir}/uevent`)
    const pciMatch = /PCI_ID=([0-9A-Fa-f]{4}):([0-9A-Fa-f]{4})/.exec(uevent ?? '')
    const chip = chips.find(candidate => candidate.name === 'amdgpu' && candidate.realDevice === realDevice)
    const number = async (name, scale = 1) => await readNumber(`${deviceDir}/${name}`, scale)
    const used = await number('mem_info_vram_used', MIB)
    const total = await number('mem_info_vram_total', MIB)
    const busy = await number('gpu_busy_percent')
    const temp = chip?.temps.find(candidate => candidate.label.toLowerCase() === 'edge') ?? chip?.temps[0]
    const power = chip === undefined ? null : await readNumber(`${chip.dir}/power1_input`, 1000000)
    const powerCap = chip === undefined ? null : await readNumber(`${chip.dir}/power1_cap`, 1000000)
    // hwmon publishes frequency in millihertz.
    const clock = chip === undefined ? null : await readNumber(`${chip.dir}/freq1_input`, 1000000)
    cards.push({
      vendor: 'amd',
      name: `AMD GPU (${entry}${pciMatch === null ? '' : ` ${pciMatch[2]}`})`,
      utilPct: busy,
      memTotalMiB: total,
      memUsedMiB: used,
      memFreeMiB: total !== null && used !== null ? total - used : null,
      clockMHz: clock,
      clockMaxMHz: null,
      memClockMHz: null,
      powerW: power,
      powerMaxW: powerCap,
      powerLabel: 'PPT',
      tempC: temp?.input ?? null,
      tempMaxC: temp?.max ?? null,
      fanPct: null,
      pstate: '',
    })
  }
  return cards
}

/**
 * Attach a temperature to each NVMe block device by matching sysfs device paths.
 * @param {string[]} blockNames - names listed in `/sys/block`.
 * @param {Awaited<ReturnType<typeof listHwmon>>} chips - hwmon chips.
 * @returns {Map<string, { tempC: number, maxC: number | null }>} device name to reading.
 */
function mapDiskTemps(blockNames, chips) {
  const byName = new Map()
  for (const name of blockNames) {
    const realDevice = realPath(`/sys/block/${name}/device`)
    if (realDevice === undefined) continue
    const chip = chips.find(candidate => candidate.name === 'nvme' && candidate.realDevice === realDevice)
    if (chip === undefined || chip.temps.length === 0) continue
    const composite = chip.temps.find(candidate => candidate.label.toLowerCase() === 'composite') ?? chip.temps[0]
    byName.set(name, { tempC: composite.input, maxC: composite.max })
  }
  return byName
}

/**
 * Read capacity for the real mounts.
 * @param {Array<{ device: string, mountpoint: string, fstype: string }>} mounts - parsed mount rows.
 * @returns {Promise<Array<Record<string, number | string>>>} one row per mount with bytes and used percentage.
 */
async function readStorage(mounts) {
  const rows = []
  for (const mount of mounts) {
    try {
      const status = await fs.statfs(mount.mountpoint)
      const blockBytes = status.frsize > 0 ? status.frsize : status.bsize
      const total = status.blocks * blockBytes
      if (total <= 0) continue
      const free = status.bavail * blockBytes
      rows.push({
        device: mount.device,
        mountpoint: mount.mountpoint,
        fstype: mount.fstype,
        totalBytes: total,
        usedBytes: total - free,
        freeBytes: free,
        usedPct: 100 * (1 - free / total),
      })
    } catch {
      // A mount that vanished between reading the table and statfs is simply not reported.
    }
  }
  rows.sort((left, right) => right.totalBytes - left.totalBytes)
  return rows
}

/**
 * Read CPU and memory share for the busiest processes.
 * @param {Map<number, number>} previous - jiffies seen in the previous sample, keyed by pid.
 * @param {Map<number, number>} current - filled with this sample's jiffies.
 * @param {number} elapsedSec - seconds since the previous sample.
 * @param {number} limit - how many processes to return.
 * @returns {Promise<Array<{ pid: number, comm: string, cpuPct: number, rssMiB: number }>>} processes ordered by CPU share.
 */
async function readProcesses(previous, current, elapsedSec, limit) {
  const pids = (await readdir('/proc')).filter(entry => /^\d+$/.test(entry)).map(Number)
  const pageSize = 4096
  const rows = []
  const chunk = 32
  for (let index = 0; index < pids.length; index += chunk) {
    const slice = pids.slice(index, index + chunk)
    const readings = await Promise.all(slice.map(async (pid) => {
      const reading = parseProcessStat(await readText(`/proc/${pid}/stat`))
      if (reading === undefined) return undefined
      current.set(pid, reading.cpuJiffies)
      const before = previous.get(pid)
      const delta = before === undefined || reading.cpuJiffies < before ? 0 : reading.cpuJiffies - before
      const cpuPct = elapsedSec > 0 ? (delta / (100 * elapsedSec)) * 100 : 0
      return { pid, comm: reading.comm, cpuPct, rssMiB: (reading.rssPages * pageSize) / MIB }
    }))
    rows.push(...readings.filter(row => row !== undefined))
  }
  rows.sort((left, right) => right.cpuPct - left.cpuPct)
  return rows.slice(0, limit)
}

/**
 * Read DRAM speed once through an optional command.
 * @param {string} command - shell command line; empty means the probe is skipped.
 * @returns {Promise<number | null>} MT/s, or `null` when unavailable.
 */
async function readRamClock(command) {
  if (command === '') return null
  const stdout = await runCommand('/bin/sh', ['-c', command], 5000)
  if (stdout === null) return null
  const match = /(\d{3,6})\s*(?:MT\/s|MHz)/i.exec(stdout)
  return match === null ? null : Number(match[1])
}

/**
 * The history ring: one instant plus series grouped per device, so one chart can draw
 * that device's fields (usage, clock, temperature…) on one set of axes.
 * @returns {{ t: Array<number>, cpu: Record<string, unknown>, memory: Record<string, unknown>, gpus: Record<string, unknown>, disks: Record<string, unknown>, network: Record<string, unknown> }} an empty ring.
 */
function emptyHistory() {
  return { t: [], cpu: {}, memory: {}, gpus: {}, disks: {}, network: {} }
}

/** The Host sampler: counters, derived snapshot, and history ring. */
class Sampler {
  /**
   * @param {typeof DEFAULTS} config - resolved configuration.
   * @param {{ warn: (message: string, error?: unknown) => void, info?: (message: string) => void }} logger - Host logger.
   */
  constructor(config, logger) {
    this.config = config
    this.logger = logger
    this.snapshot = this.#emptySnapshot('startup')
    this.history = emptyHistory()
    /** @type {Map<string, { reads: number, writes: number, readSectors: number, writeSectors: number, busyMs: number }> | null} */
    this.previousDisks = null
    /** @type {Map<string, { rxBytes: number, txBytes: number, rxPackets: number, txPackets: number }> | null} */
    this.previousNet = null
    this.previousCpu = null
    /** @type {Map<number, number>} */
    this.previousProcesses = new Map()
    this.previousAt = 0
    this.lastSampledAt = 0
    this.lastRequestedAt = 0
    this.timer = null
    this.pending = null
    this.cpuCount = os.cpus().length
    this.ramClockMTps = null
    this.ramClockTried = false
    this.nvidiaFieldSet = 0
    /** @type {Map<string, Record<string, number>>} Highest value seen per gauge since sampling began. */
    this.peaks = new Map()
  }

  /** Snapshot shape before the first sample. */
  #emptySnapshot(state) {
    return {
      version: 1,
      state,
      sampledAt: 0,
      intervalMs: this.config.sampleIntervalMs,
      historySize: this.config.historySize,
      host: {
        hostname: os.hostname(),
        platform: os.platform(),
        arch: os.arch(),
        release: os.release(),
        cpuModel: (os.cpus()[0]?.model ?? '').trim(),
        cpuCount: this.cpuCount,
        uptimeSec: Math.round(os.uptime()),
      },
      cpu: { usagePct: null, perCorePct: [], clockMHz: null, clockFastestCoreMHz: null, clockMaxMHz: null, tempC: null, tempMaxC: this.config.cpuTempMaxC, tempSource: '' },
      memory: { totalMiB: 0, usedMiB: 0, availableMiB: 0, cachedMiB: 0, swapTotalMiB: 0, swapUsedMiB: 0, clockMTps: null },
      disks: [],
      storage: [],
      network: [],
      gpus: [],
      processes: [],
      series: emptyHistory(),
    }
  }

  /**
   * Append one sample's fields to a device's series, backfilling a device that only
   * just appeared so every series still lines up with `t`.
   * @param {'cpu' | 'memory' | 'gpus' | 'disks' | 'network'} group - the device family.
   * @param {string} key - the device inside that family.
   * @param {Record<string, number | null>} fields - field name to sampled value.
   * @returns {void}
   */
  #pushSeries(group, key, fields) {
    const bucket = /** @type {Record<string, Record<string, Array<number | null>>>} */ (/** @type {unknown} */ (this.history[group]))
    if (bucket[key] === undefined) bucket[key] = {}
    const series = bucket[key]
    for (const [field, raw] of Object.entries(fields)) {
      if (series[field] === undefined) series[field] = new Array(Math.max(0, this.history.t.length - 1)).fill(null)
      series[field].push(typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw * 100) / 100 : null)
    }
  }

  /**
   * Answer null for every device this round did not see, so a device that briefly
   * disappears keeps its points above the right instants instead of sliding left.
   * @param {'cpu' | 'memory' | 'gpus' | 'disks' | 'network'} group - the device family.
   * @param {Set<string>} seen - the devices sampled this round.
   * @returns {void}
   */
  #pushAbsent(group, seen) {
    const bucket = /** @type {Record<string, Record<string, Array<number | null>>>} */ (/** @type {unknown} */ (this.history[group]))
    for (const key of Object.keys(bucket)) {
      if (seen.has(key)) continue
      for (const list of Object.values(bucket[key])) list.push(null)
    }
  }

  /** Cut every series back to the configured window. */
  #trimHistory() {
    const limit = this.config.historySize
    const walk = (node) => {
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
          while (value.length > limit) value.shift()
        } else if (value !== null && typeof value === 'object') {
          walk(value)
        }
      }
    }
    walk(this.history)
  }

  /** Begin the sampling loop. */
  start() {
    if (this.timer !== null) return
    this.timer = setInterval(() => {
      void this.#tick()
    }, this.config.sampleIntervalMs)
    this.timer.unref?.()
  }

  /** Stop the sampling loop. */
  stop() {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }

  /** Whether the loop should sample now. */
  watched() {
    if (this.config.idleTimeoutMs === 0) return true
    if (this.lastRequestedAt === 0) return false
    return Date.now() - this.lastRequestedAt <= this.config.idleTimeoutMs
  }

  /** One interval tick, skipped while nobody is watching. */
  async #tick() {
    if (!this.watched()) return
    await this.#sampleOnce()
  }

  /**
   * Take one sample unless one is already running, folding probe failures into a warning.
   * @returns {Promise<void>} resolved once an attempt finished.
   */
  async #sampleOnce() {
    if (this.pending !== null) {
      await this.pending
      return
    }
    const attempt = (async () => {
      try {
        await this.#sample()
      } catch (error) {
        this.logger.warn('system-monitor-tab: sample failed; keeping the previous snapshot', error)
      }
    })()
    this.pending = attempt
    try {
      await attempt
    } finally {
      if (this.pending === attempt) this.pending = null
    }
  }

  /**
   * Answer one snapshot request, warming the sampler on the first poll.
   * @param {Request} request - the incoming Fetch request.
   * @returns {Promise<Response>} the JSON snapshot.
   */
  async respond(request) {
    this.lastRequestedAt = Date.now()
    if (this.previousAt === 0) {
      // Two samples a short beat apart, so the first response already carries rates
      // instead of a page full of dashes.
      await this.#sampleOnce()
      await new Promise(resolve => setTimeout(resolve, Math.min(400, this.config.sampleIntervalMs)))
      await this.#sampleOnce()
    } else if (Date.now() - this.previousAt >= this.config.sampleIntervalMs) {
      // A poll only takes a sample the timer has not already taken. One point per
      // configured beat keeps the chart's width a fixed number of minutes, which is
      // what the page says it is.
      await this.#sampleOnce()
    }
    const url = new URL(request.url)
    const withHistory = url.searchParams.get('history') !== '0'
    const body = withHistory ? this.snapshot : { ...this.snapshot, series: { t: [] } }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    })
  }

  /** Take one sample and fold it into the snapshot and history. */
  async #sample() {
    const at = Date.now()
    const sincePrevious = this.previousAt === 0 ? 0 : at - this.previousAt
    // Sampling stops while nobody is watching, so the first sample after a stop spans
    // that whole stretch. Dividing it by one beat would smear idle bytes into a spike
    // that never happened, so the rates of that sample stay unknown.
    const elapsedMs = sincePrevious > this.config.sampleIntervalMs * 3 ? 0 : sincePrevious
    const elapsedSec = elapsedMs / 1000

    const [statText, meminfo, diskText, netText, mountsText, uptimeText, loadavgText, hwmon] = await Promise.all([
      readText('/proc/stat'),
      readText('/proc/meminfo'),
      readText('/proc/diskstats'),
      readText('/proc/net/dev'),
      readText('/proc/mounts'),
      readText('/proc/uptime'),
      readText('/proc/loadavg'),
      listHwmon(),
    ])

    /**
     * Remember the highest value seen for one gauge.
     * @param {string} key - gauge identity.
     * @param {string} field - gauge field.
     * @param {number | null} value - this sample's value.
     * @returns {number | undefined} the running peak, when any sample produced one.
     */
    const bump = (key, field, value) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
      const row = this.peaks.get(key) ?? {}
      if (!(field in row) || row[field] < value) {
        row[field] = value
        this.peaks.set(key, row)
      }
      return row[field]
    }

    const cpu = parseCpuStat(statText)
    const frequencies = await readCoreFrequencies(this.cpuCount)
    const temperature = pickCpuTemp(hwmon, this.config)

    if (!this.ramClockTried) {
      this.ramClockTried = true
      // Reading SPD needs root, so the gauge is either stated in config or probed
      // through a command the operator chose.
      this.ramClockMTps = this.config.ramClockMTps > 0
        ? this.config.ramClockMTps
        : await readRamClock(this.config.ramClockCommand)
    }

    // CPU usage from jiffies deltas.
    let usagePct = null
    let perCorePct = []
    if (this.previousCpu !== null && elapsedMs > 0) {
      const totalDelta = cpu.total - this.previousCpu.total
      if (totalDelta > 0) usagePct = Math.max(0, Math.min(100, 100 * (1 - (cpu.idle - this.previousCpu.idle) / totalDelta)))
      perCorePct = cpu.cores.map((core, index) => {
        const before = this.previousCpu.cores[index]
        if (before === undefined) return null
        const delta = core.total - before.total
        return delta > 0 ? Math.max(0, Math.min(100, 100 * (1 - (core.idle - before.idle) / delta))) : null
      })
    }
    this.previousCpu = cpu

    // Disk throughput from cumulative sector counters.
    const blockNames = (await readdir('/sys/block')).filter(name => !this.config.diskExclude.some(prefix => name.startsWith(prefix)))
    const diskTemps = mapDiskTemps(blockNames, hwmon)
    const disks = []
    const diskRows = parseDiskstats(diskText)
    for (const name of blockNames) {
      const row = diskRows.get(name)
      if (row === undefined) continue
      const before = this.previousDisks?.get(name)
      const usable = before !== undefined && elapsedSec > 0
      const readBytes = usable ? Math.max(0, row.readSectors - before.readSectors) * SECTOR_BYTES : null
      const writeBytes = usable ? Math.max(0, row.writeSectors - before.writeSectors) * SECTOR_BYTES : null
      const busyMs = usable ? Math.max(0, row.busyMs - before.busyMs) : null
      // A kernel that does not track per-request io_start reports 0 busy time even
      // while bytes moved; say the utilization is unknown instead of claiming idle.
      const busyPct = busyMs === null || elapsedMs <= 0
        ? null
        : Math.max(0, Math.min(100, (busyMs / elapsedMs) * 100))
      const moved = (readBytes ?? 0) + (writeBytes ?? 0)
      const temp = diskTemps.get(name)
      const readBps = readBytes === null ? null : readBytes / elapsedSec
      const writeBps = writeBytes === null ? null : writeBytes / elapsedSec
      const readTotalBytes = row.readSectors * SECTOR_BYTES
      const writeTotalBytes = row.writeSectors * SECTOR_BYTES
      // A block device that has never moved a byte — a pass-through nothing uses —
      // is left out, so the page lists the disks that could actually do something.
      if (readTotalBytes === 0 && writeTotalBytes === 0 && moved === 0) continue
      bump(`disk:${name}`, 'read', readBps)
      bump(`disk:${name}`, 'write', writeBps)
      disks.push({
        name,
        readBps,
        writeBps,
        readPeakBps: this.peaks.get(`disk:${name}`)?.read ?? null,
        writePeakBps: this.peaks.get(`disk:${name}`)?.write ?? null,
        iopsRead: usable ? Math.max(0, row.reads - before.reads) / elapsedSec : null,
        iopsWrite: usable ? Math.max(0, row.writes - before.writes) / elapsedSec : null,
        utilPct: busyPct === 0 && moved > 0 ? null : busyPct,
        readTotalBytes,
        writeTotalBytes,
        tempC: temp?.tempC ?? null,
        tempMaxC: temp?.maxC ?? null,
      })
    }
    disks.sort((left, right) => right.name.localeCompare(left.name))
    this.previousDisks = diskRows

    // Network throughput per interface.
    const network = []
    const netRows = parseNetDev(netText)
    for (const [name, row] of netRows) {
      if (this.config.networkExclude.includes(name)) continue
      const before = this.previousNet?.get(name)
      const usable = before !== undefined && elapsedSec > 0
      // Same rule as disks: an interface that has never carried a byte is left out.
      if (row.rxBytes === 0 && row.txBytes === 0) continue
      const rxBps = usable ? Math.max(0, row.rxBytes - before.rxBytes) / elapsedSec : null
      const txBps = usable ? Math.max(0, row.txBytes - before.txBytes) / elapsedSec : null
      bump(`net:${name}`, 'rx', rxBps)
      bump(`net:${name}`, 'tx', txBps)
      network.push({
        name,
        rxBps,
        txBps,
        rxPeakBps: this.peaks.get(`net:${name}`)?.rx ?? null,
        txPeakBps: this.peaks.get(`net:${name}`)?.tx ?? null,
        rxTotalBytes: row.rxBytes,
        txTotalBytes: row.txBytes,
      })
    }
    network.sort((left, right) => left.name.localeCompare(right.name))
    this.previousNet = netRows

    bump('cpu', 'clock', frequencies.currentMHz)
    bump('cpu', 'usage', usagePct)
    bump('cpu', 'temp', temperature.tempC)
    const memory = parseMeminfo(meminfo)
    const usedMiB = Math.max(0, memory.memTotal - memory.memAvailable)
    bump('memory', 'used', usedMiB)

    // GPUs: NVIDIA through nvidia-smi, AMD through sysfs.
    let gpus = []
    if (this.config.gpuEnabled) {
      const nvidiaResult = await readNvidiaGpus(this.config, this.nvidiaFieldSet)
      this.nvidiaFieldSet = nvidiaResult.fieldSet
      const amd = this.config.amdGpuEnabled ? await readAmdGpus(hwmon) : []
      gpus = [...nvidiaResult.rows, ...amd]
      for (const gpu of gpus) {
        bump(`gpu:${gpu.name}`, 'util', gpu.utilPct)
        bump(`gpu:${gpu.name}`, 'power', gpu.powerW)
        bump(`gpu:${gpu.name}`, 'clock', gpu.clockMHz)
        bump(`gpu:${gpu.name}`, 'mem', gpu.memUsedMiB)
        bump(`gpu:${gpu.name}`, 'temp', gpu.tempC)
        const peak = this.peaks.get(`gpu:${gpu.name}`) ?? {}
        gpu.utilPeakPct = peak.util ?? null
        gpu.powerPeakW = peak.power ?? null
        gpu.clockPeakMHz = peak.clock ?? null
        gpu.memUsedPeakMiB = peak.mem ?? null
        gpu.tempPeakC = peak.temp ?? null
      }
    }

    const storage = await readStorage(parseMounts(mountsText))

    let processes = []
    if (this.config.topProcesses > 0) {
      const current = new Map()
      processes = await readProcesses(this.previousProcesses, current, elapsedSec, this.config.topProcesses)
      this.previousProcesses = current
    }

    const loadParts = (loadavgText ?? '').trim().split(/\s+/).map(Number)
    const uptimeSec = Number.parseFloat((uptimeText ?? '').trim().split(/\s+/)[0] ?? '')


    this.snapshot = {
      version: 1,
      state: 'live',
      sampledAt: at,
      intervalMs: this.config.sampleIntervalMs,
      historySize: this.config.historySize,
      host: {
        hostname: os.hostname(),
        platform: os.platform(),
        arch: os.arch(),
        release: os.release(),
        cpuModel: (os.cpus()[0]?.model ?? '').trim(),
        cpuCount: this.cpuCount,
        uptimeSec: Number.isFinite(uptimeSec) ? Math.round(uptimeSec) : 0,
      },
      cpu: {
        usagePct,
        usagePeakPct: this.peaks.get('cpu')?.usage ?? null,
        tempPeakC: this.peaks.get('cpu')?.temp ?? null,
        clockFastestPeakMHz: this.peaks.get('cpu')?.clock ?? null,
        perCorePct,
        clockMHz: frequencies.currentMHz,
        clockFastestCoreMHz: frequencies.peakMHz,
        clockMaxMHz: frequencies.ceilingMHz,
        tempC: temperature.tempC,
        tempMaxC: temperature.maxC,
        tempMaxMeasured: temperature.maxMeasured,
        tempSource: temperature.source,
      },
      memory: {
        totalMiB: memory.memTotal,
        usedMiB,
        usedPeakMiB: this.peaks.get('memory')?.used ?? null,
        availableMiB: memory.memAvailable,
        cachedMiB: memory.cached + memory.reclaimable + memory.buffers,
        swapTotalMiB: memory.swapTotal,
        swapUsedMiB: Math.max(0, memory.swapTotal - memory.swapFree),
        clockMTps: this.ramClockMTps,
      },
      disks,
      storage,
      network,
      gpus,
      processes,
      series: this.history,
      extra: {
        loadAvg: loadParts.slice(0, 3).filter(Number.isFinite),
        diskReadTotalBps: disks.reduce((sum, disk) => sum + (disk.readBps ?? 0), 0),
        diskWriteTotalBps: disks.reduce((sum, disk) => sum + (disk.writeBps ?? 0), 0),
        netRxTotalBps: network.reduce((sum, row) => sum + (row.rxBps ?? 0), 0),
        netTxTotalBps: network.reduce((sum, row) => sum + (row.txBps ?? 0), 0),
      },
    }

    if (this.config.historySize > 0) {
      this.history.t.push(at)
      this.#pushSeries('cpu', 'cpu', { pct: usagePct, clockMHz: frequencies.currentMHz, tempC: temperature.tempC })
      this.#pushSeries('memory', 'memory', {
        pct: memory.memTotal > 0 ? (usedMiB / memory.memTotal) * 100 : null,
        swapPct: memory.swapTotal > 0 ? ((memory.swapTotal - memory.swapFree) / memory.swapTotal) * 100 : null,
      })
      for (const gpu of gpus) {
        this.#pushSeries('gpus', gpu.name, {
          utilPct: gpu.utilPct,
          memPct: gpu.memTotalMiB > 0 ? (gpu.memUsedMiB / gpu.memTotalMiB) * 100 : null,
          clockMHz: gpu.clockMHz,
          powerW: gpu.powerW,
          tempC: gpu.tempC,
        })
      }
      for (const disk of disks) this.#pushSeries('disks', disk.name, { readBps: disk.readBps, writeBps: disk.writeBps, utilPct: disk.utilPct })
      for (const row of network) this.#pushSeries('network', row.name, { rxBps: row.rxBps, txBps: row.txBps })
      this.#pushAbsent('gpus', new Set(gpus.map(gpu => gpu.name)))
      this.#pushAbsent('disks', new Set(disks.map(disk => disk.name)))
      this.#pushAbsent('network', new Set(network.map(row => row.name)))
      this.#trimHistory()
    }

    this.previousAt = at
    this.lastSampledAt = at
  }
}

/**
 * Register the sampler and its snapshot route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host context.
 * @param {Record<string, unknown> | undefined} config - the row's config.
 * @returns {void}
 */
export function apply(ctx, config) {
  const resolved = resolveConfig(config, ctx.logger)
  const sampler = new Sampler(resolved, ctx.logger)
  ctx.effect(async () => {
    const disposeRoute = await ctx.connection.fetch.register({
      path: ROUTE_PATH,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: request => sampler.respond(request),
    })
    sampler.start()
    // A small Host face so other plugins, and a debugging agent, can read the
    // same snapshot the page polls and tell whether sampling is live.
    const disposeService = ctx.provide('systemMonitor', {
      snapshot: () => sampler.snapshot,
      status: () => ({
        sampledAt: sampler.lastSampledAt,
        requestedAt: sampler.lastRequestedAt,
        watching: sampler.watched(),
        gauges: sampler.peaks.size,
        config: resolved,
      }),
    })
    return () => {
      sampler.stop()
      disposeService()
      return disposeRoute()
    }
  }, 'system-monitor-tab: sampler and snapshot route')
}
