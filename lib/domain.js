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
 * 便签墙存储域。
 *
 * 记录形状不兼容变更时才递增 `version`；仅新增可选字段或新表不需要。
 */
export const stickyWallDomainSpec = defineDomain({
  name: 'sticky_wall',
  version: 1,
  layout: 'per-record',
  tables: {
    notes: domainTable(NoteRecord),
  },
})
