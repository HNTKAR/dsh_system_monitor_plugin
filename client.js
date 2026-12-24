/**
 * System monitor tab — Client half.
 *
 * Registers one Conversation view tab — the row above the transcript that already
 * carries Chat and Trajectory — and renders the Host sampler's snapshot there: each
 * device shows its current state as rings (the share of that value's maximum) and its
 * past as one chart holding every field of that device together, so CPU usage, clock
 * and temperature share one set of axes, as do a disk's reads, writes and busy time.
 * Per-core usage is the exception: a bar per core, current value only.
 *
 * Written for the browser module table: React comes from `require('react')` and the
 * styles are a component-local element, so unmounting removes them.
 *
 * @module @local/system-monitor-tab/client
 */
window.__ModuleLoader__.load({
  id: '@local/system-monitor-tab',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** The id of the View tab, kept in the Session's presentation state. */
    const VIEW_ID = 'system-monitor'
    const NAMESPACE = 'systemMonitor'
    /** Same exact route the Host half registers, relative to the page. */
    const ROUTE = 'api/system-monitor-tab/snapshot'
    /** Milliseconds between polls of the Host snapshot, until the Host names its own beat. */
    const POLL_MS = 2000
    /** Width of every chart's horizontal axis: the newest sample sits at the right edge. */
    const AXIS_WINDOW_MS = 240000

    /** Feature copy. */
    const DICTIONARY = {
      ja: {
        title: 'システムリソース',
        sectionCpu: 'CPU',
        sectionMemory: 'メモリ',
        sectionGpu: 'GPU',
        sectionDisk: 'ディスク I/O',
        sectionStorage: 'ストレージ使用量',
        sectionNetwork: 'ネットワーク',
        sectionProcesses: 'CPU を多く使うプロセス',
        cpuUsage: '使用率',
        cpuClock: 'クロック',
        cpuTemp: '温度',
        loadAvg: '負荷平均',
        cores: 'コア',
        coresChart: 'コア使用率',
        peak: 'ピーク',
        fastestCore: '最速コア',
        sensor: 'センサ',
        assumedMax: '上限は設定値（想定）',
        memUsage: 'RAM 使用率',
        memClock: 'RAM クロック',
        memCache: 'キャッシュ',
        swap: 'スワップ',
        free: '空き',
        gpuUtil: '使用率',
        gpuVram: 'VRAM',
        gpuClock: 'コアクロック',
        gpuMemClock: 'メモリクロック',
        gpuPower: '使用電力',
        gpuTemp: '温度',
        gpuFan: 'ファン',
        limit: '上限',
        diskRead: '読み込み',
        diskWrite: '書き込み',
        diskUtil: '稼働率',
        diskTotalRead: '累計読み込み',
        diskTotalWrite: '累計書き込み',
        netRx: '受信',
        netTx: '送信',
        netTotalRx: '累計受信',
        netTotalTx: '累計送信',
        storageUsed: '使用量',
        storageFree: '空き',
        loading: '読み込み中…',
        offline: 'ホストに接続できません',
        stale: '更新が止まっています',
        noRoute: 'ホストがこの経路に答えていません',
        autoRetry: '自動的に再試行しています',
        refresh: '再読み込み',
        uptime: 'アップタイム',
        peakNote: '円グラフは最大値に対する現在値の割合です。レート項目の最大値は監視開始以降に観測されたピークで、デバイスが動作していない間は 0 を表示します。',
        historyNote: '折れ線は各機器の全項目を同じグラフに重ねたもので、項目ごとに自動スケール、空白はサンプリングが止まった区間です。横軸は右端が今で、幅は常に {window}（{beat}秒ごとに1点）。',
        historyTooShort: '保持している履歴が軸より短いため左側は空白です。historySize を {count} 以上にすると满たされます。',
        historyWindowShort: '履歴 {window}',
        unitMinutes: '分',
        unitSeconds: '秒',
        ramClockHint: '表示するには ramClockMTps（例 3200）か ramClockCommand を設定します。',
        noDevices: '対象がありません',
        processesHint: 'CPU 使用率上位 {count} 件。',
      },
      en: {
        title: 'System resources',
        sectionCpu: 'CPU',
        sectionMemory: 'Memory',
        sectionGpu: 'GPU',
        sectionDisk: 'Disk I/O',
        sectionStorage: 'Storage usage',
        sectionNetwork: 'Network',
        sectionProcesses: 'Top processes by CPU',
        cpuUsage: 'Usage',
        cpuClock: 'Clock',
        cpuTemp: 'Temperature',
        loadAvg: 'Load average',
        cores: 'Cores',
        coresChart: 'Per-core usage',
        peak: 'Peak',
        fastestCore: 'Fastest core',
        sensor: 'Sensor',
        assumedMax: 'the limit is a configured guess',
        memUsage: 'RAM usage',
        memClock: 'RAM clock',
        memCache: 'Cache',
        swap: 'Swap',
        free: 'Free',
        gpuUtil: 'Utilization',
        gpuVram: 'VRAM',
        gpuClock: 'Core clock',
        gpuMemClock: 'Memory clock',
        gpuPower: 'Power draw',
        gpuTemp: 'Temperature',
        gpuFan: 'Fan',
        limit: 'Limit',
        diskRead: 'Read',
        diskWrite: 'Write',
        diskUtil: 'Busy',
        diskTotalRead: 'Total read',
        diskTotalWrite: 'Total written',
        netRx: 'Receive',
        netTx: 'Transmit',
        netTotalRx: 'Total received',
        netTotalTx: 'Total sent',
        storageUsed: 'Used',
        storageFree: 'Free',
        loading: 'Loading…',
        offline: 'Cannot reach the Host',
        stale: 'Updates have stopped',
        noRoute: 'The Host is not answering this route',
        autoRetry: 'Retrying automatically',
        refresh: 'Reload',
        uptime: 'Uptime',
        peakNote: 'Each ring is the current value against its maximum. For rates that maximum is the peak observed since sampling began, and an idle device shows 0.',
        historyNote: 'Each chart stacks every field of one device, auto-scaled per field; gaps mark stretches where sampling was stopped. The horizontal axis ends at now and is always {window} wide, one point every {beat}s.',
        historyTooShort: 'The kept history is shorter than the axis, so the left side stays empty; raise historySize to {count} to fill it.',
        historyWindowShort: 'history {window}',
        unitMinutes: ' min',
        unitSeconds: ' s',
        ramClockHint: 'Set ramClockMTps (for example 3200) or ramClockCommand to fill this in.',
        noDevices: 'Nothing to show',
        processesHint: 'Top {count} processes by CPU share.',
      },
    }

    /** Styles are removed with the component. */
    const CSS = `
/* The Conversation scrollport scrolls this page: a View's area is content-sized and
   the composer rides the floor, so owning a scroll box here would only trap the wheel.
   The width cap is a plain length on purpose: the Conversation width axis variables are
   registered as non-inheriting, so reading one here resolves to its initial 0px and would
   collapse the whole page to a single character-wide column. */
.sm-root { display: flex; flex-direction: column; gap: 14px; width: 100%; min-width: 0; max-width: 960px; margin: 0 auto; padding-bottom: 12px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.45; }
.sm-head { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; padding: 10px 0; background: var(--dsw-alias-bg-base); border-bottom: 1px solid var(--dsw-alias-border-l1); }
.sm-head-title { display: inline-flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 600; }
.sm-head-meta { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.sm-button { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 3px 10px; font: inherit; font-size: 12px; cursor: pointer; }
.sm-button:hover { border-color: var(--dsw-alias-border-l2); }
.sm-notice { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 8px 10px; color: var(--dsw-alias-label-secondary); display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
.sm-section { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.sm-section-title { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--dsw-alias-label-secondary); }
.sm-card { display: flex; flex-direction: column; gap: 10px; min-width: 0; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 10px 12px; }
.sm-card + .sm-card { margin-top: 8px; }
.sm-card-title { display: flex; align-items: baseline; gap: 8px; font-size: 12px; font-weight: 600; }
.sm-card-title > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-chip { margin-left: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 1px 8px; font-size: 11px; font-weight: 400; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.sm-rings { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 112px)); justify-content: start; gap: 10px 8px; }
.sm-ring { display: flex; flex-direction: column; align-items: center; gap: 3px; min-width: 0; }
.sm-ring-stack { position: relative; display: grid; place-items: center; width: 100%; }
.sm-ring-svg { width: 56px; height: 56px; max-width: 100%; }
.sm-ring-pct { position: absolute; font-size: 12px; font-variant-numeric: tabular-nums; }
.sm-ring-label { color: var(--dsw-alias-label-secondary); font-size: 11px; text-align: center; }
.sm-ring-value { font-size: 11px; text-align: center; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.sm-ring-value > span { color: var(--dsw-alias-label-secondary); font-size: 10px; }
.sm-bars { display: flex; gap: 3px; align-items: flex-end; height: 54px; min-width: 0; }
.sm-core { flex: 1 1 0; min-width: 0; height: 100%; display: flex; align-items: flex-end; border-radius: 3px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
.sm-core-fill { width: 100%; border-radius: 3px; }
.sm-chart { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.sm-chart-title { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.sm-chart-svg { width: 100%; height: 84px; display: block; }
.sm-legend { display: flex; flex-wrap: wrap; gap: 3px 12px; }
.sm-legend-item { display: inline-flex; align-items: baseline; gap: 5px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.sm-legend-item > strong { color: var(--dsw-alias-label-primary); font-weight: 500; font-variant-numeric: tabular-nums; }
.sm-swatch { width: 9px; height: 3px; border-radius: 2px; }
.sm-kv { display: flex; align-items: baseline; gap: 8px; font-size: 12px; min-width: 0; }
.sm-kv-key { color: var(--dsw-alias-label-secondary); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-kv-value { margin-left: auto; font-variant-numeric: tabular-nums; white-space: nowrap; }
.sm-note { color: var(--dsw-alias-label-secondary); font-size: 11px; overflow-wrap: anywhere; }
.sm-foot { color: var(--dsw-alias-label-secondary); font-size: 11px; }
`

    const DASH = '—'

    /** Tone name to the theme token that paints it; every name has a real token. */
    const TONE_TOKEN = {
      ok: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      bad: 'var(--dsw-alias-state-error-primary)',
      idle: 'var(--dsw-alias-state-idle-primary)',
      brand: 'var(--dsw-alias-brand-primary)',
    }

    /** Colours used to tell the lines of one chart apart. */
    const TRACK_TONES = ['brand', 'ok', 'warn', 'bad', 'idle']

    /**
     * Format a plain number, or a dash when it is unknown.
     * @param {number | null | undefined} value - the value.
     * @param {number} digits - fraction digits.
     * @returns {string} the text.
     */
    function num(value, digits = 1) {
      return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : DASH
    }

    /**
     * Format a byte count with a binary suffix.
     * @param {number | null | undefined} value - bytes.
     * @param {string} [suffix] - appended text, for rates.
     * @returns {string} the text.
     */
    function bytes(value, suffix = '') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return DASH
      const units = [['TiB', 1099511627776], ['GiB', 1073741824], ['MiB', 1048576], ['KiB', 1024]]
      for (const [name, size] of units) {
        if (Math.abs(value) >= size) return `${(value / size).toFixed(2)} ${name}${suffix}`
      }
      return `${Math.round(value)} B${suffix}`
    }

    /**
     * Format a value already counted in MiB.
     * @param {number | null | undefined} value - MiB.
     * @returns {string} the text.
     */
    function mib(value) {
      return bytes(value === null || value === undefined ? null : value * 1048576)
    }

    /**
     * Format a megahertz clock as gigahertz.
     * @param {number | null | undefined} value - MHz.
     * @returns {string} the text.
     */
    function ghz(value) {
      return typeof value === 'number' && Number.isFinite(value) ? `${(value / 1000).toFixed(2)} GHz` : DASH
    }

    /**
     * Format a byte rate.
     * @param {number | null | undefined} value - bytes per second.
     * @returns {string} the text.
     */
    function perSecond(value) {
      return bytes(value, '/s')
    }

    /**
     * Format a percent.
     * @param {number | null | undefined} value - 0..100.
     * @returns {string} the text.
     */
    function percent(value) {
      return typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)}%` : DASH
    }

    /**
     * Format an uptime in seconds.
     * @param {number | null | undefined} value - seconds.
     * @returns {string} the text.
     */
    function uptime(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return DASH
      const days = Math.floor(value / 86400)
      const hours = Math.floor((value % 86400) / 3600)
      const minutes = Math.floor((value % 3600) / 60)
      if (days > 0) return `${days}d ${hours}h`
      if (hours > 0) return `${hours}h ${minutes}m`
      return `${minutes}m`
    }

    /**
     * Choose a tone name from a percentage.
     * @param {number | null | undefined} pct - 0..100.
     * @returns {string} the tone name.
     */
    function tone(pct) {
      if (typeof pct !== 'number' || !Number.isFinite(pct)) return 'idle'
      if (pct >= 85) return 'bad'
      if (pct >= 65) return 'warn'
      if (pct <= 1) return 'idle'
      return 'ok'
    }

    /**
     * Share a value out of a maximum, or null when the maximum is unknown.
     * @param {number | null | undefined} value - current value.
     * @param {number | null | undefined} max - maximum value.
     * @returns {number | null} the percentage.
     */
    function share(value, max) {
      if (typeof value !== 'number' || typeof max !== 'number' || !Number.isFinite(value) || !Number.isFinite(max)) return null
      // A device that has never moved answers 0 % rather than the dash reserved for
      // a value with no source.
      if (max <= 0) return value === 0 ? 0 : null
      return Math.max(0, Math.min(100, (value / max) * 100))
    }

    /**
     * Split one series into runs the sampler actually produced, scaled into the box on
     * that series' own range. A gap far wider than the sampling beat means the tab was
     * closed or the Host idled, and drawing across it would invent a slope that never
     * happened.
     * @param {Array<number>} times - one instant per sample, oldest first.
     * @param {Array<number | null> | undefined} values - one value per recent sample, trailing-aligned with `times`.
     * @param {number} height - box height in viewBox units.
     * @param {number} expectedMs - the sampling beat, so a jittery poll does not read as a stop.
     * @param {number} [windowMs] - the fixed width of the axis, newest at the right edge.
     * @returns {Array<Array<string>>} the runs of `x,y` points.
     */
    function runsOf(times, values, height, expectedMs, windowMs = AXIS_WINDOW_MS) {
      if (!Array.isArray(values) || !Array.isArray(times) || times.length < 2) return []
      const limit = (expectedMs > 0 ? expectedMs : Math.max(1000, POLL_MS)) * 2.5
      const start = times[times.length - 1] - windowMs
      const offset = times.length - values.length
      // The axis is always windowMs wide, so a point older than it is left out. One
      // point before the edge is kept: it lands off-box, the box clips it, and the line
      // reaches the left edge instead of stopping short of it.
      let from = times.findIndex(at => at >= start)
      if (from > 0) from -= 1
      const points = []
      for (let index = Math.max(0, from); index < values.length; index += 1) {
        const value = values[index]
        const at = offset + index
        if (typeof value !== 'number' || !Number.isFinite(value) || at < 0) continue
        points.push({ at, value, inside: times[at] >= start })
      }
      const inside = points.filter(point => point.inside)
      if (inside.length < 2) return []
      // Scale to what is on show, so an old spike outside the window cannot flatten the
      // current view.
      const min = Math.min(...inside.map(point => point.value))
      const span = Math.max(...inside.map(point => point.value)) - min || 1
      const runs = []
      let run = []
      let previous = null
      points.forEach(point => {
        // Break only where the sampler really was silent: a longer stretch between two
        // drawn points than the beat allows. Jitter, and one missing value here and
        // there, stay connected.
        if (previous !== null && times[point.at] - times[previous] > limit) {
          if (run.length > 0) runs.push(run)
          run = []
        }
        const x = ((times[point.at] - start) / windowMs) * 100
        const y = (height - 2) - ((point.value - min) / span) * (height - 5)
        run.push(`${x.toFixed(1)},${y.toFixed(1)}`)
        previous = point.at
      })
      if (run.length > 0) runs.push(run)
      return runs.filter(one => one.length >= 2)
    }

    /**
     * One current-state ring: how much of its maximum the value holds right now.
     * @param {{ label: string, pct: number | null, current: string, max?: string | null, toneName?: string, hint?: string | null }} props - the gauge.
     * @returns {import('react').ReactElement} the ring.
     */
    function Ring(props) {
      const { label, pct, current, max = null, toneName, hint = null } = props
      const size = 56
      const stroke = 6
      const radius = (size - stroke) / 2
      const circumference = 2 * Math.PI * radius
      const value = typeof pct === 'number' && Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0
      const color = toneName ?? tone(pct)
      return h('div', { className: 'sm-ring', title: hint ?? undefined },
        h('span', { className: 'sm-ring-stack' },
          h('svg', {
            className: 'sm-ring-svg', viewBox: `0 0 ${size} ${size}`, 'aria-hidden': true, focusable: false,
          },
            h('circle', {
              cx: size / 2, cy: size / 2, r: radius, fill: 'none',
              stroke: 'var(--dsw-alias-bg-layer-2)', 'stroke-width': stroke,
            }),
            h('circle', {
              cx: size / 2, cy: size / 2, r: radius, fill: 'none',
              stroke: TONE_TOKEN[color] ?? TONE_TOKEN.ok, 'stroke-width': stroke, 'stroke-linecap': 'round',
              'stroke-dasharray': `${circumference}`,
              'stroke-dashoffset': circumference * (1 - value / 100),
              transform: `rotate(-90 ${size / 2} ${size / 2})`,
            }),
          ),
          h('span', { className: 'sm-ring-pct' }, pct === null ? DASH : `${Math.round(pct)}%`),
        ),
        h('span', { className: 'sm-ring-label' }, label),
        h('span', { className: 'sm-ring-value' }, current, max === null ? null : h('span', null, ` / ${max}`)),
      )
    }

    /**
     * Current usage of every core, one bar per core.
     * @param {{ label: string, perCore: Array<number | null> | undefined }} props - the row.
     * @returns {import('react').ReactElement | null} the bars, or nothing when no core is reported.
     */
    function CoreBars(props) {
      const { label, perCore } = props
      if (!Array.isArray(perCore) || perCore.length === 0) return null
      return h('div', { className: 'sm-chart' },
        h('span', { className: 'sm-chart-title' }, `${label} ・ ${perCore.length}`),
        h('div', { className: 'sm-bars' }, ...perCore.map((value, index) => h('span', {
          className: 'sm-core', title: `#${index + 1} ${value === null || value === undefined ? DASH : `${num(value, 0)}%`}`,
        }, h('span', {
          className: 'sm-core-fill',
          style: { height: `${Math.max(3, Math.min(100, value ?? 0))}%`, background: TONE_TOKEN[tone(value ?? 0)] },
        })))),
      )
    }

    /**
     * One device's whole history on one set of axes: every field of that device is a
     * line, each auto-scaled to its own range.
     * @param {{ title?: string | null, times: Array<number>, tracks: Array<{ label: string, values: Array<number | null> | undefined, current: string }>, expectedMs?: number }} props - the chart.
     * @returns {import('react').ReactElement | null} the chart, or nothing when no field has a run.
     */
    function Chart(props) {
      const { title = null, times, tracks, expectedMs = 0, windowMs = AXIS_WINDOW_MS } = props
      const height = 34
      const drawn = tracks
        .map((track, index) => ({ track, runs: runsOf(times, track.values, height, expectedMs), index }))
        .filter(entry => entry.runs.length > 0)
      if (drawn.length === 0) return null
      // Past the palette's size the lines cannot be told apart by colour anyway, so a
      // crowd such as the per-core chart draws in one tone and names its range instead.
      // A chart with more lines than the palette cannot name them one by one anyway, so
      // it draws in one tone.
      const crowd = drawn.length > TRACK_TONES.length
      const toneOf = entry => (crowd ? 'brand' : TRACK_TONES[entry.index % TRACK_TONES.length])
      return h('div', { className: 'sm-chart' },
        title === null ? null : h('span', { className: 'sm-chart-title' }, title),
        h('svg', {
          className: 'sm-chart-svg',
          viewBox: `0 0 100 ${height}`, preserveAspectRatio: 'none', 'aria-hidden': true, focusable: false,
        },
          h('line', { x1: 0, y1: height / 2, x2: 100, y2: height / 2, stroke: 'var(--dsw-alias-border-l1)', 'stroke-width': 0.6, 'vector-effect': 'non-scaling-stroke' }),
          ...drawn.flatMap(entry => entry.runs.map(run => h('polyline', {
            points: run.join(' '), fill: 'none',
            stroke: TONE_TOKEN[toneOf(entry)], 'stroke-width': 1.4,
            'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round',
          }))),
        ),
        crowd ? null : h('div', { className: 'sm-legend' }, ...drawn.map(entry => h('span', { className: 'sm-legend-item' },
          h('span', { className: 'sm-swatch', style: { background: TONE_TOKEN[toneOf(entry)] } }),
          entry.track.label,
          h('strong', null, entry.track.current),
        ))),
      )
    }

    /**
     * One key/value line for values with no ring.
     * @param {string} key - the label.
     * @param {string} value - the text.
     * @returns {import('react').ReactElement} the row.
     */
    function Kv(key, value) {
      return h('div', { className: 'sm-kv' }, h('span', { className: 'sm-kv-key' }, key), h('span', { className: 'sm-kv-value' }, value))
    }

    /**
     * One titled card.
     * @param {{ title?: string | null, chip?: string | null, children: Array<unknown> }} props - the card.
     * @returns {import('react').ReactElement} the card.
     */
    function Card(props) {
      const { title = null, chip = null, children } = props
      return h('div', { className: 'sm-card' },
        title === null && chip === null ? null : h('div', { className: 'sm-card-title' },
          title === null ? null : h('span', null, title),
          chip === null ? null : h('span', { className: 'sm-chip' }, chip),
        ),
        ...children,
      )
    }

    /**
     * One labelled section.
     * @param {{ title: string, children: Array<unknown> }} props - the section.
     * @returns {import('react').ReactElement} the section.
     */
    function Section(props) {
      return h('section', { className: 'sm-section' },
        h('h3', { className: 'sm-section-title' }, props.title),
        ...props.children,
      )
    }

    /**
     * The page glyph, shown beside the page heading.
     * @param {{ size?: number }} [props] - requested size.
     * @returns {import('react').ReactElement} the glyph.
     */
    function MonitorIcon(props) {
      const size = props?.size ?? 20
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, focusable: false,
        fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      },
        h('rect', { x: 3.2, y: 4.6, width: 17.6, height: 14.8, rx: 3 }),
        h('path', { d: 'M6.4 15.4l3.1-4.4 2.6 2.6 3-4.6 2.5 5' }),
      )
    }

    /**
     * How far back the fixed horizontal axis reaches, in the reader's units.
     * @param {(key: string, values?: Record<string, string>) => string} t - translate this page's copy.
     * @returns {string} the span.
     */
    function axisLabel(t) {
      return AXIS_WINDOW_MS >= 60000
        ? `${(AXIS_WINDOW_MS / 60000).toFixed(AXIS_WINDOW_MS % 60000 === 0 ? 0 : 1)}${t('unitMinutes')}`
        : `${Math.round(AXIS_WINDOW_MS / 1000)}${t('unitSeconds')}`
    }

    /**
     * Poll the Host snapshot while this view is mounted. The View row renders one view
     * at a time, so being mounted is being shown.
     * @returns {{ status: string, kind: string, detail: string, data: any, reload: () => void }} the current state.
     */
    function useSnapshot() {
      const [state, setState] = React.useState({ status: 'loading', kind: '', detail: '', data: null })
      const mounted = React.useRef(true)
      // The Host's own sampling beat paces the poll, so a slower config stays slower.
      const intervalRef = React.useRef(null)
      /** The request in flight, so unmounting can drop it. */
      const inFlight = React.useRef(null)

      const load = React.useCallback(async () => {
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        inFlight.current = controller
        try {
          const response = await fetch(ROUTE, { cache: 'no-store', signal: controller === null ? undefined : controller.signal })
          if (!response.ok) {
            if (mounted.current) setState(previous => ({ status: 'offline', kind: 'http', detail: `HTTP ${response.status}`, data: previous.data }))
            return
          }
          const data = await response.json()
          intervalRef.current = typeof data.intervalMs === 'number' ? data.intervalMs : null
          // The Host keeps the previous snapshot when a probe fails, so age decides
          // whether this answer is live.
          const interval = intervalRef.current ?? POLL_MS
          const age = typeof data.sampledAt === 'number' ? Date.now() - data.sampledAt : 0
          if (mounted.current) setState({ status: age > interval * 3 ? 'stale' : 'live', kind: age > interval * 3 ? 'stale' : '', detail: '', data })
        } catch (error) {
          if (!mounted.current || (error && /** @type {{ name?: string }} */(error).name === 'AbortError')) return
          setState(previous => ({
            status: previous.data === null ? 'offline' : 'stale',
            kind: previous.data === null ? 'network' : 'stale',
            detail: error instanceof Error ? error.message : String(error),
            data: previous.data,
          }))
        } finally {
          if (inFlight.current === controller) inFlight.current = null
        }
      }, [])

      React.useEffect(() => {
        mounted.current = true
        let stopped = false
        let timer = 0
        const step = async () => {
          await load()
          if (stopped) return
          timer = setTimeout(step, Math.max(500, intervalRef.current ?? POLL_MS))
        }
        void step()
        return () => {
          mounted.current = false
          stopped = true
          clearTimeout(timer)
          if (inFlight.current !== null) inFlight.current.abort()
        }
      }, [load])

      return { ...state, reload: () => { void load() } }
    }

    /**
     * The view body.
     * @param {{ t: (key: string, values?: Record<string, string | number>) => string }} props - owner props.
     * @returns {import('react').ReactElement} the monitor page.
     */
    function MonitorView({ t }) {
      const { status, kind, detail, data, reload } = useSnapshot()
      const host = data?.host
      const series = data?.series ?? {}
      const sections = []

      if (data) {
        const cpu = data.cpu ?? {}
        const memory = data.memory ?? {}
        const cpuSeries = series.cpu?.cpu ?? {}
        sections.push(Section({
          title: t('sectionCpu'),
          children: [
            Card({
              title: null,
              chip: `${t('peak')} ${percent(cpu.usagePeakPct)}`,
              children: [
                h('div', { className: 'sm-rings' },
                  h(Ring, { label: t('cpuUsage'), pct: cpu.usagePct, current: `${num(cpu.usagePct, 1)}%`, max: '100%' }),
                  h(Ring, {
                    label: t('cpuClock'),
                    pct: share(cpu.clockMHz, cpu.clockMaxMHz),
                    current: ghz(cpu.clockMHz),
                    max: ghz(cpu.clockMaxMHz),
                    toneName: 'brand',
                    hint: `${t('fastestCore')}: ${ghz(cpu.clockFastestCoreMHz)} ・ ${t('peak')}: ${ghz(cpu.clockFastestPeakMHz)}`,
                  }),
                  h(Ring, {
                    label: t('cpuTemp'),
                    pct: share(cpu.tempC, cpu.tempMaxC),
                    current: `${num(cpu.tempC, 1)} °C`,
                    max: `${num(cpu.tempMaxC, 0)} °C`,
                    hint: `${t('sensor')}: ${cpu.tempSource || DASH} ・ ${t('peak')}: ${num(cpu.tempPeakC, 1)} °C${cpu.tempMaxMeasured ? '' : ` ・ ${t('assumedMax')}`}`,
                  }),
                ),
                CoreBars({ label: t('coresChart'), perCore: cpu.perCorePct }),
                Kv(t('cores'), `${host?.cpuCount ?? DASH} ・ ${t('loadAvg')}: ${(data.extra?.loadAvg ?? []).map(value => value.toFixed(2)).join(' / ') || DASH}`),
                Chart({
                  times: series.t ?? [],
                  expectedMs: data.intervalMs ?? 0,
                  tracks: [
                    { label: t('cpuUsage'), values: cpuSeries.pct, current: percent(cpu.usagePct) },
                    { label: t('cpuClock'), values: cpuSeries.clockMHz, current: ghz(cpu.clockMHz) },
                    { label: t('cpuTemp'), values: cpuSeries.tempC, current: `${num(cpu.tempC, 1)} °C` },
                  ],
                }),
              ],
            }),
          ],
        }))

        const memorySeries = series.memory?.memory ?? {}
        sections.push(Section({
          title: t('sectionMemory'),
          children: [Card({
            title: null,
            chip: `${t('peak')} ${mib(memory.usedPeakMiB)}`,
            children: [
              h('div', { className: 'sm-rings' },
                h(Ring, {
                  label: t('memUsage'),
                  pct: share(memory.usedMiB, memory.totalMiB),
                  current: mib(memory.usedMiB),
                  max: mib(memory.totalMiB),
                  hint: `${t('free')}: ${mib(memory.availableMiB)} ・ ${t('memCache')}: ${mib(memory.cachedMiB)}`,
                }),
                h(Ring, { label: t('swap'), pct: share(memory.swapUsedMiB, memory.swapTotalMiB), current: mib(memory.swapUsedMiB), max: mib(memory.swapTotalMiB) }),
              ),
              Kv(t('memClock'), memory.clockMTps === null || memory.clockMTps === undefined ? DASH : `${memory.clockMTps} MT/s`),
              h('span', { className: 'sm-note' }, t('ramClockHint')),
              Kv(t('free'), `${mib(memory.availableMiB)} ・ ${t('memCache')}: ${mib(memory.cachedMiB)}`),
              Chart({
                times: series.t ?? [],
                expectedMs: data.intervalMs ?? 0,
                tracks: [
                  { label: t('memUsage'), values: memorySeries.pct, current: percent(share(memory.usedMiB, memory.totalMiB)) },
                  { label: t('swap'), values: memorySeries.swapPct, current: percent(share(memory.swapUsedMiB, memory.swapTotalMiB)) },
                ],
              }),
            ],
          })],
        }))

        const gpus = data.gpus ?? []
        sections.push(Section({
          title: t('sectionGpu'),
          children: gpus.length === 0 ? [Card({ title: t('noDevices'), children: [] })] : gpus.map(gpu => {
            const gpuSeries = series.gpus?.[gpu.name] ?? {}
            return Card({
              title: gpu.name,
              chip: gpu.pstate ? `P-state ${gpu.pstate}` : String(gpu.vendor ?? '').toUpperCase(),
              children: [
                h('div', { className: 'sm-rings' },
                  h(Ring, { label: t('gpuUtil'), pct: gpu.utilPct, current: `${num(gpu.utilPct, 0)}%`, max: '100%' }),
                  h(Ring, { label: t('gpuVram'), pct: share(gpu.memUsedMiB, gpu.memTotalMiB), current: mib(gpu.memUsedMiB), max: mib(gpu.memTotalMiB), hint: `${t('free')}: ${mib(gpu.memFreeMiB)}` }),
                  h(Ring, { label: t('gpuClock'), pct: share(gpu.clockMHz, gpu.clockMaxMHz), current: ghz(gpu.clockMHz), max: ghz(gpu.clockMaxMHz), toneName: 'brand', hint: `${t('gpuMemClock')}: ${gpu.memClockMHz === null ? DASH : `${num(gpu.memClockMHz, 0)} MHz`}` }),
                  h(Ring, {
                    label: gpu.powerLabel === undefined ? t('gpuPower') : `${t('gpuPower')} (${gpu.powerLabel})`,
                    pct: share(gpu.powerW, gpu.powerMaxW),
                    current: `${num(gpu.powerW, 1)} W`,
                    max: gpu.powerMaxW === null ? null : `${num(gpu.powerMaxW, 0)} W`,
                    hint: gpu.powerMaxW === null ? `${t('limit')}: ${DASH}` : `${t('limit')}: ${num(gpu.powerMaxW, 0)} W ・ ${t('peak')}: ${num(gpu.powerPeakW, 1)} W`,
                  }),
                  h(Ring, { label: t('gpuTemp'), pct: share(gpu.tempC, gpu.tempMaxC), current: `${num(gpu.tempC, 1)} °C`, max: gpu.tempMaxC === null ? null : `${num(gpu.tempMaxC, 0)} °C` }),
                  gpu.fanPct === null ? null : h(Ring, { label: t('gpuFan'), pct: gpu.fanPct, current: `${num(gpu.fanPct, 0)}%`, max: '100%' }),
                ),
                Chart({
                  times: series.t ?? [],
                  expectedMs: data.intervalMs ?? 0,
                  tracks: [
                    { label: t('gpuUtil'), values: gpuSeries.utilPct, current: percent(gpu.utilPct) },
                    { label: t('gpuVram'), values: gpuSeries.memPct, current: percent(share(gpu.memUsedMiB, gpu.memTotalMiB)) },
                    { label: t('gpuClock'), values: gpuSeries.clockMHz, current: ghz(gpu.clockMHz) },
                    { label: t('gpuPower'), values: gpuSeries.powerW, current: `${num(gpu.powerW, 1)} W` },
                    { label: t('gpuTemp'), values: gpuSeries.tempC, current: `${num(gpu.tempC, 1)} °C` },
                  ],
                }),
              ],
            })
          }),
        }))

        const disks = data.disks ?? []
        sections.push(Section({
          title: t('sectionDisk'),
          children: disks.length === 0 ? [Card({ title: t('noDevices'), children: [] })] : disks.map(disk => {
            const diskSeries = series.disks?.[disk.name] ?? {}
            return Card({
              title: disk.name,
              chip: disk.tempC === null ? null : `${num(disk.tempC, 0)} °C${disk.tempMaxC === null ? '' : ` / ${num(disk.tempMaxC, 0)} °C`}`,
              children: [
                h('div', { className: 'sm-rings' },
                  h(Ring, { label: t('diskRead'), pct: share(disk.readBps, disk.readPeakBps), current: perSecond(disk.readBps), max: perSecond(disk.readPeakBps), toneName: 'brand' }),
                  h(Ring, { label: t('diskWrite'), pct: share(disk.writeBps, disk.writePeakBps), current: perSecond(disk.writeBps), max: perSecond(disk.writePeakBps), toneName: 'brand' }),
                  h(Ring, { label: t('diskUtil'), pct: disk.utilPct, current: `${num(disk.utilPct, 0)}%`, max: '100%' }),
                ),
                Kv(t('diskTotalRead'), `${bytes(disk.readTotalBytes)} ・ ${t('diskTotalWrite')}: ${bytes(disk.writeTotalBytes)}`),
                Chart({
                  times: series.t ?? [],
                  expectedMs: data.intervalMs ?? 0,
                  tracks: [
                    { label: t('diskRead'), values: diskSeries.readBps, current: perSecond(disk.readBps) },
                    { label: t('diskWrite'), values: diskSeries.writeBps, current: perSecond(disk.writeBps) },
                    { label: t('diskUtil'), values: diskSeries.utilPct, current: percent(disk.utilPct) },
                  ],
                }),
              ],
            })
          }),
        }))

        const storage = data.storage ?? []
        sections.push(Section({
          title: t('sectionStorage'),
          children: storage.length === 0 ? [Card({ title: t('noDevices'), children: [] })] : storage.map(mount => Card({
            title: mount.mountpoint,
            chip: `${mount.fstype} ・ ${mount.device}`,
            children: [
              h('div', { className: 'sm-rings' },
                h(Ring, { label: t('storageUsed'), pct: mount.usedPct, current: bytes(mount.usedBytes), max: bytes(mount.totalBytes) }),
              ),
              Kv(t('storageFree'), bytes(mount.freeBytes)),
            ],
          })),
        }))

        const network = data.network ?? []
        sections.push(Section({
          title: t('sectionNetwork'),
          children: network.length === 0 ? [Card({ title: t('noDevices'), children: [] })] : network.map(row => {
            const netSeries = series.network?.[row.name] ?? {}
            return Card({
              title: row.name,
              chip: `${t('netTotalRx')}: ${bytes(row.rxTotalBytes)} ・ ${t('netTotalTx')}: ${bytes(row.txTotalBytes)}`,
              children: [
                h('div', { className: 'sm-rings' },
                  h(Ring, { label: t('netRx'), pct: share(row.rxBps, row.rxPeakBps), current: perSecond(row.rxBps), max: perSecond(row.rxPeakBps), toneName: 'brand' }),
                  h(Ring, { label: t('netTx'), pct: share(row.txBps, row.txPeakBps), current: perSecond(row.txBps), max: perSecond(row.txPeakBps), toneName: 'brand' }),
                ),
                Chart({
                  times: series.t ?? [],
                  expectedMs: data.intervalMs ?? 0,
                  tracks: [
                    { label: t('netRx'), values: netSeries.rxBps, current: perSecond(row.rxBps) },
                    { label: t('netTx'), values: netSeries.txBps, current: perSecond(row.txBps) },
                  ],
                }),
              ],
            })
          }),
        }))

        const processes = data.processes ?? []
        if (processes.length > 0) {
          sections.push(Section({
            title: t('sectionProcesses'),
            children: [Card({
              title: null,
              chip: t('processesHint', { count: String(processes.length) }),
              children: processes.map(row => Kv(row.comm, `${num(row.cpuPct, 1)}% ・ ${mib(row.rssMiB)}`)),
            })],
          }))
        }
      }

      return h('div', { className: 'sm-root', 'aria-label': t('title') },
        h('style', null, CSS),
        h('div', { className: 'sm-head' },
          h('span', { className: 'sm-head-title' }, h(MonitorIcon, { size: 15 }), t('title')),
          h('span', { className: 'sm-head-meta' }, host === undefined
            ? DASH
            : `${host.hostname} ・ ${host.cpuModel || DASH} ・ ${t('uptime')} ${uptime(host.uptimeSec)} ・ ${t('historyWindowShort', { window: axisLabel(t) })}`),
          h('button', {
            className: 'sm-button',
            type: 'button',
            onClick: reload,
            title: t('refresh'),
          }, t('refresh')),
        ),
        status === 'loading' && data === null ? h('div', { className: 'sm-notice' }, t('loading')) : null,
        status === 'stale' || status === 'offline'
          ? h('div', { className: 'sm-notice' },
            h('span', null, `${t(kind === 'http' ? 'noRoute' : kind === 'stale' ? 'stale' : 'offline')}${detail === '' ? '' : `: ${detail}`}`),
            h('span', { className: 'sm-head-meta' }, t('autoRetry')),
          )
          : null,
        ...sections,
        data === null ? null : h('p', { className: 'sm-foot' },
          t('peakNote'),
          data.historySize > 0
            ? ` ${t('historyNote', {
              window: axisLabel(t),
              beat: String(Math.max(1, Math.round((data.intervalMs ?? 0) / 1000))),
            })}${(() => {
              const beat = typeof data.intervalMs === 'number' ? data.intervalMs : 0
              const needed = beat > 0 ? Math.ceil(AXIS_WINDOW_MS / beat) : 0
              return beat > 0 && (data.historySize ?? 0) * beat < AXIS_WINDOW_MS
                ? ` ${t('historyTooShort', { count: String(needed) })}`
                : ''
            })()}`
            : '',
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      /**
       * Register the copy and the view tab. The View row above the transcript already
       * carries Chat (order 0) and Trajectory (order 10); this takes order 20, so the
       * tab sits right after them.
       * @param {any} ctx - browser context.
       * @returns {void}
       */
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NAMESPACE, DICTIONARY), 'system-monitor-tab: copy')
        const t = ctx.locale.bind(NAMESPACE)
        ctx.effect(() => ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: VIEW_ID,
          order: 20,
          locale: NAMESPACE,
          label: () => t('title'),
        }, MonitorView)), 'system-monitor-tab: conversation view')
      },
    }
  },
})
