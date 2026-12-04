/**
 * dsh-sticky-wall · 宿主半
 *
 * 便签墙：DSH 存储域里的一条条便签、三个 agent 工具、一条 HTTP 路由，
 * 外加一条只给系统级悬浮窗用的本机 bridge。
 *
 * 存储走宿主官方存储栈——`storages/sticky_wall/`，一条便签一个文档。
 * 悬浮布局与设置也落在同一个域里，是两种显示模式共用的唯一真相。
 *
 * @module dsh-sticky-wall
 */

import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { stickyWallDomainSpec } from './lib/domain.js'
import { migrateLegacyJson } from './lib/migrate.js'
import { NotesStore, coerceRecord } from './lib/store.js'
import { registerRoutes } from './lib/routes.js'
import { registerTools } from './lib/tools.js'
import { createFloatLayouts, createFloatSettings, defaultLayout, MAX_FLOAT } from './lib/float-state.js'
import { createFloatBridge } from './lib/float-bridge.js'
import { createFloatWindows } from './lib/float-windows.js'

export const name = 'dsh-sticky-wall'

/** 工具注册表与存储域是硬依赖；webServer 可选（纯 CLI 环境没有）。 */
export const inject = ['tools', 'storageDomain']

/** helper 目录：跟本文件同级的 `electron-helper/`。 */
const HELPER_DIR = join(dirname(fileURLToPath(import.meta.url)), 'electron-helper')

/**
 * 挂载宿主半。
 * @param {*} ctx cordis 插件上下文
 */
export function apply(ctx) {
  const store = new NotesStore()
  const ready = () => store.ready()

  /** 存储域就绪信号：悬浮相关的调用都等它。 */
  let layoutStore = null
  let settingStore = null
  let windows = null
  let bridge = null
  let resolveFloat = () => {}
  const floatReady = new Promise((resolve) => { resolveFloat = resolve })

  /** 按「当前模式 + 是否还有浮出的便签」启停系统级窗口。 */
  /**
   * 按显示方式启停系统级窗口。
   *
   * 窗口模式下常驻 helper：哪怕当前没有浮出的便签也保持进程在跑，
   * 这样从便签墙点「浮出」时只差建窗，不等 Electron 冷启动。
   */
  async function syncWindows() {
    if (windows === null || layoutStore === null || settingStore === null) return
    if (settingStore.get().windowMode !== 'window') {
      windows.stop()
      return
    }
    await windows.start()
  }

  /** 路由与工具共用的悬浮门面。 */
  const float = {
    ready: () => floatReady,
    /** 同步快照，给 wallOf 用。 */
    peek: () => (layoutStore === null || settingStore === null
      ? {}
      : { floating: layoutStore.get(), settings: settingStore.get() }),
    max: () => MAX_FLOAT,
    /** @returns {Promise<boolean>} 达到上限时 false。 */
    async enable(id, layout) {
      await floatReady
      if (layoutStore.has(id)) return true
      if (layoutStore.count() >= MAX_FLOAT) return false
      const next = layout !== null && typeof layout === 'object' ? layout : defaultLayout(layoutStore.count())
      await layoutStore.set(id, next)
      await syncWindows()
      return true
    },
    /**
     * 悬浮卡「新增」：按传入的类型建一张空白便签并立即浮出。
     * @param {'note' | 'todo'} kind
     * @returns {Promise<{ ok: true, note: object } | { ok: false, reason: 'full' }>}
     */
    async create(kind) {
      await floatReady
      if (layoutStore === null) return { ok: false, reason: 'full' }
      if (layoutStore.count() >= MAX_FLOAT) return { ok: false, reason: 'full' }
      const note = await store.add(
        { text: '', kind: kind === 'todo' ? 'todo' : 'note' },
        { allowEmpty: true },
      )
      await layoutStore.set(note.id, defaultLayout(layoutStore.count()))
      await syncWindows()
      return { ok: true, note }
    },
    async disable(id) {
      await floatReady
      await layoutStore.remove(id)
      await syncWindows()
    },
    async layout(id, patch) {
      await floatReady
      if (!layoutStore.has(id)) return
      await layoutStore.patch(id, patch !== null && typeof patch === 'object' ? patch : {})
    },
    async settings(patch) {
      await floatReady
      const next = await settingStore.patch(patch !== null && typeof patch === 'object' ? patch : {})
      await syncWindows()
      return next
    },
  }

  void (async () => {
    try {
      const domain = await ctx.storageDomain.open(stickyWallDomainSpec)
      const notesTable = domain.tables.get('notes')
      const layoutsTable = domain.tables.get('layouts')
      const settingsTable = domain.tables.get('settings')
      if (notesTable === undefined || layoutsTable === undefined || settingsTable === undefined) {
        throw new Error('存储域缺少 notes / layouts / settings 表')
      }

      store.attach(notesTable)
      await migrateLegacyJson(notesTable, coerceRecord)
      await ready()

      layoutStore = createFloatLayouts(layoutsTable)
      settingStore = createFloatSettings(settingsTable)
      resolveFloat()

      // bridge 只服务于系统级窗口；起不来也不影响窗口内浮层。
      try {
        bridge = createFloatBridge({ store, layouts: layoutStore, settings: settingStore })
        const { endpoint, token } = await bridge.start()
        windows = createFloatWindows({ endpoint, token, helperDir: HELPER_DIR })

        // 窗口模式就预热 helper（不管现在有没有浮出的便签），
        // 点「浮出」时不用再等 Electron 冷启动。其它模式不占进程。
        const current = settingStore.get()
        if (current.windowMode === 'window') {
          await windows.start()
        }
      } catch (error) {
        console.warn('[dsh-sticky-wall] 系统级浮窗初始化失败（窗口内浮层仍可用）：', error)
      }
    } catch (error) {
      store.fail(error)
      resolveFloat()
      console.warn('[dsh-sticky-wall] 便签存储初始化失败：', error)
    }
  })()

  try {
    const disposers = registerTools(ctx, { store, ready })
    ctx.effect(() => () => {
      for (const dispose of disposers.splice(0).reverse()) {
        try {
          dispose()
        } catch {
          // 工具随插件一起卸载。
        }
      }
    }, 'dsh-sticky-wall: tools')
  } catch (error) {
    console.warn('[dsh-sticky-wall] 工具注册失败：', error)
  }

  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        const dispose = registerRoutes(webCtx, { store, ready, float })
        webCtx.effect(() => dispose, 'dsh-sticky-wall: routes')
      })
    } else {
      const dispose = registerRoutes(ctx, { store, ready, float })
      ctx.effect(() => dispose, 'dsh-sticky-wall: routes')
    }
  } catch (error) {
    console.warn('[dsh-sticky-wall] 路由注册失败：', error)
  }

  ctx.effect(() => () => {
    if (windows !== null) windows.dispose()
    if (bridge !== null) void bridge.close()
  }, 'dsh-sticky-wall: float windows')
}
