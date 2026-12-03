/**
 * 悬浮设置与布局。
 *
 * 布局表是「哪些便签在浮着」的唯一真相：有记录就是浮出的。浮层模式和
 * 系统级窗口共用这张表，所以切换模式时位置不会丢。
 *
 * @module dsh-sticky-wall/lib/float-state
 */

/** 设置记录的主键。 */
export const FLOAT_SETTINGS_KEY = 'float'

/** 缺省设置：DSH 窗口内浮层 + 加载后自动显示。 */
export const DEFAULT_FLOAT_SETTINGS = Object.freeze({ windowMode: 'overlay', autoShow: true })

/** 一张卡的默认尺寸与层叠。 */
const DEFAULT_WIDTH = 250
const DEFAULT_HEIGHT = 170
const MIN_WIDTH = 190
const MIN_HEIGHT = 110

function finite(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

/** 设置归一：只认 overlay / window 两种模式。 */
export function normalizeSettings(raw) {
  const value = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    windowMode: value.windowMode === 'window' ? 'window' : 'overlay',
    autoShow: value.autoShow !== false,
  }
}

/** 布局归一：坏数值回退，尺寸夹到最小值。 */
export function normalizeLayout(raw, index = 0) {
  const value = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    x: finite(value.x, 24),
    y: finite(value.y, 96),
    w: Math.max(MIN_WIDTH, finite(value.w, DEFAULT_WIDTH)),
    h: Math.max(MIN_HEIGHT, finite(value.h, DEFAULT_HEIGHT)),
    collapsed: value.collapsed === true,
    topmost: value.topmost !== false,
    z: finite(value.z, index + 1),
  }
}

/** 新浮出一张卡时的默认位置：从右上角依次错开。 */
export function defaultLayout(index, viewport = { width: 1280, height: 860 }) {
  const offset = (index % 6) * 26
  return {
    x: Math.max(12, viewport.width - DEFAULT_WIDTH - 36 - offset),
    y: Math.max(72, Math.min(96 + offset, viewport.height - DEFAULT_HEIGHT - 24)),
    w: DEFAULT_WIDTH,
    h: DEFAULT_HEIGHT,
    collapsed: false,
    topmost: true,
    z: index + 1,
  }
}

/**
 * 设置读写。
 * @param {{ get: Function, put: Function }} table 存储域的 `settings` 表
 */
export function createFloatSettings(table) {
  let cached = null
  const read = () => {
    if (cached === null) cached = normalizeSettings(table.get(FLOAT_SETTINGS_KEY))
    return cached
  }
  return {
    get: read,
    /** @returns {Promise<ReturnType<typeof normalizeSettings>>} */
    async patch(patch) {
      const next = normalizeSettings({ ...read(), ...patch })
      cached = next
      await table.put(FLOAT_SETTINGS_KEY, next)
      return next
    },
  }
}

/**
 * 布局读写。
 * @param {{ get: Function, put: Function, delete: Function, entries: Function }} table 存储域的 `layouts` 表
 */
export function createFloatLayouts(table) {
  let cache = null
  const load = () => {
    if (cache !== null) return cache
    cache = new Map()
    let index = 0
    for (const [id, value] of table.entries()) {
      cache.set(id, normalizeLayout(value, index))
      index += 1
    }
    return cache
  }

  return {
    /** 全部布局（副本）。 */
    get() {
      const out = {}
      for (const [id, layout] of load()) out[id] = { ...layout }
      return out
    },
    ids() {
      return [...load().keys()]
    },
    has(id) {
      return load().has(id)
    },
    count() {
      return load().size
    },
    getOne(id) {
      const layout = load().get(id)
      return layout === undefined ? undefined : { ...layout }
    },
    async set(id, layout) {
      const next = normalizeLayout(layout, load().size)
      load().set(id, next)
      await table.put(id, next)
      return { ...next }
    },
    async patch(id, patch) {
      const current = load().get(id)
      if (current === undefined) return undefined
      const next = normalizeLayout({ ...current, ...patch }, 0)
      load().set(id, next)
      await table.put(id, next)
      return { ...next }
    },
    async remove(id) {
      if (!load().has(id)) return false
      load().delete(id)
      await table.delete(id)
      return true
    },
  }
}
