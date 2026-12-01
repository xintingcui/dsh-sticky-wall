/**
 * dsh-sticky-wall · 宿主半
 *
 * 便签墙：DSH 存储域里的一条条便签、三个 agent 工具、一条 HTTP 路由。
 * 存储走宿主官方存储栈——`storages/sticky_wall/`，一条便签一个文档。
 *
 * @module dsh-sticky-wall
 */

import { stickyWallDomainSpec } from './lib/domain.js'
import { migrateLegacyJson } from './lib/migrate.js'
import { NotesStore, coerceRecord } from './lib/store.js'
import { registerRoutes } from './lib/routes.js'
import { registerTools } from './lib/tools.js'

export const name = 'dsh-sticky-wall'

/** 工具注册表与存储域是硬依赖；webServer 可选（纯 CLI 环境没有）。 */
export const inject = ['tools', 'storageDomain']

/**
 * 挂载宿主半。
 * @param {*} ctx cordis 插件上下文
 */
export function apply(ctx) {
  const store = new NotesStore()
  const ready = () => store.ready()

  // 存储域是异步打开的：打开后注入表句柄、先把旧版 JSON 迁进来，再让 ready() 放行。
  // 打开失败时让 ready() 直接报错——工具和路由会给出明确失败，而不是永远挂起。
  void (async () => {
    try {
      const domain = await ctx.storageDomain.open(stickyWallDomainSpec)
      const table = domain.tables.get('notes')
      if (table === undefined) throw new Error('存储域没有 notes 表')
      store.attach(table)
      await migrateLegacyJson(table, coerceRecord)
      await ready()
    } catch (error) {
      store.fail(error)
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
        const dispose = registerRoutes(webCtx, { store, ready })
        webCtx.effect(() => dispose, 'dsh-sticky-wall: routes')
      })
    } else {
      const dispose = registerRoutes(ctx, { store, ready })
      ctx.effect(() => dispose, 'dsh-sticky-wall: routes')
    }
  } catch (error) {
    console.warn('[dsh-sticky-wall] 路由注册失败：', error)
  }
}
