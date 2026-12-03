/**
 * 便签墙的存储域声明。
 *
 * 走 DSH 官方存储栈：`ctx.storageDomain.open(...)` 打开本域，JSON 后端按
 * `per-record` 布局落盘——一条便签一个文档，改一张只重写那一张。
 *
 * 数据位置：`$DSH_HOME/storages/sticky_wall/notes/<id>.json`
 *
 * @module dsh-sticky-wall/lib/domain
 */

import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

/** 一条待办项。 */
export const NoteItemRecord = z.object({
  id: z.string().min(1),
  text: z.string(),
  done: z.boolean(),
})

/**
 * 一条便签记录。
 *
 * `items` 只在 `kind === 'todo'` 时存在；`archivedAt` 缺省表示还在墙上。
 * 旧版的行号勾选（`checked`）不落盘，读入时由 store 归一成 `items`。
 */
export const NoteRecord = z.object({
  id: z.string().min(1),
  text: z.string(),
  color: z.string(),
  category: z.string(),
  kind: z.enum(['note', 'todo']),
  pinned: z.boolean(),
  items: z.array(NoteItemRecord).optional(),
  archivedAt: z.number().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})

/**
 * 一条悬浮布局：坐标与尺寸都是 CSS 像素。
 *
 * 这张表同时是「哪些便签在浮着」的唯一真相——有记录就是浮出的。
 * 浮层模式和系统级窗口共用它，切换模式时位置不丢。
 */
export const FloatLayoutRecord = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  collapsed: z.boolean().default(false),
  /**
   * 是否固定在其它窗口之上。
   *
   * 两种显示模式共用一个字段，语义一致：浮层模式下这张卡始终在最上层，
   * 系统级窗口模式下对应的桌面窗口保持 alwaysOnTop。
   */
  topmost: z.boolean().default(true),
  z: z.number().default(1),
})

/** 悬浮相关设置（单条记录，key = 'float'）。 */
export const FloatSettingsRecord = z.object({
  /** `overlay` = DSH 窗口内浮层；`window` = 系统级独立窗口。 */
  windowMode: z.enum(['overlay', 'window']).default('overlay'),
  /** 加载 DSH 后是否自动显示已浮出的便签。 */
  autoShow: z.boolean().default(true),
})

/**
 * 便签墙存储域。
 *
 * 记录形状不兼容变更时才递增 `version`；仅新增可选字段或新表不需要
 * （JSON 后端对同版本缺失的表按空表打开）。
 */
export const stickyWallDomainSpec = defineDomain({
  name: 'sticky_wall',
  version: 1,
  layout: 'per-record',
  tables: {
    notes: domainTable(NoteRecord),
    layouts: domainTable(FloatLayoutRecord),
    settings: domainTable(FloatSettingsRecord),
  },
})
