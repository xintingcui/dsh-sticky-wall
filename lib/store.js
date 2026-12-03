/**
 * 便签墙的内存态与业务语义。
 *
 * 持久化交给 DSH 存储域（见 `lib/domain.js`）：一条便签一个文档，
 * 一次修改只重写被改过的那几条。这里不再碰文件系统——原子写、
 * schema 校验、版本兼容、损坏兜底都由宿主负责。
 *
 * 取舍：每次修改会在内存里对整面墙做一次快照对比（`baseline`），
 * 500 张 × 数百字节量级下是毫秒级；换来的是每个业务方法都不必
 * 关心"这次改了哪几条"。
 *
 * @module dsh-sticky-wall/lib/store
 */

import { randomBytes } from 'node:crypto'

/** 单条便签最多字数。 */
export const MAX_TEXT = 4000
/** 墙上（未归档）便签上限；超出时把最老的未置顶便签归档，不删除。 */
export const MAX_NOTES = 500
/** 便签纸色板；和 client.js 的 tint 一一对应。 */
export const COLORS = ['amber', 'peach', 'rose', 'coral', 'sky', 'mint', 'lime', 'violet', 'plain']

/** 旧版本用过的颜色名 → 当前色名。 */
const COLOR_ALIASES = { green: 'mint' }

/** 新便签 id。 */
function newId() {
  return `n-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`
}

/** 新待办项 id。 */
function newItemId() {
  return `i-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`
}

/** 一行一条待办，忽略空行。 */
function itemLines(text) {
  return String(text ?? '').split('\n').map((line) => line.trim()).filter((line) => line !== '')
}

/** 清洗磁盘上的待办项；缺 id / 重复 id 的补一个，坏条目丢弃。 */
function cleanItems(value) {
  if (!Array.isArray(value)) return []
  const used = new Set()
  const items = []
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object') continue
    const text = typeof entry.text === 'string' ? entry.text.replace(/\s+/g, ' ').trim() : ''
    if (text === '') continue
    let id = typeof entry.id === 'string' && entry.id !== '' ? entry.id : newItemId()
    if (used.has(id)) id = newItemId()
    used.add(id)
    items.push({ id, text: text.slice(0, MAX_TEXT), done: entry.done === true })
  }
  return items
}

/**
 * 把旧待办项与新正文对齐：
 *   1. 先按「文字相同」找（重排也能跟住）；
 *   2. 再按「同一位置 + 旧文字已消失」兜底（原地改写也能保住勾选）；
 *   3. 都找不到就是新条目，done = false。
 * 返回的条目 id 稳定，勾选跟着条目走，不再跟行号走。
 */
function reconcileItems(previous, text) {
  const lines = itemLines(text)
  const old = Array.isArray(previous) ? previous : []
  const used = new Set()
  const items = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    let match = old.findIndex((item, position) => !used.has(position) && item.text === line)
    if (match < 0) {
      const candidate = old[index]
      if (candidate !== undefined && !used.has(index) && !lines.includes(candidate.text)) match = index
    }
    if (match >= 0) {
      const found = old[match]
      used.add(match)
      items.push({ id: found.id, text: line, done: found.done === true })
    } else {
      items.push({ id: newItemId(), text: line, done: false })
    }
  }
  return items
}

/** 清洗正文：统一换行、去首尾空白、截断。 */
function cleanText(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n/g, '\n').replace(/^\s+|\s+$/g, '').slice(0, MAX_TEXT)
}

/** 清洗分类：一行小标题，最多 24 字；空串表示不分类。 */
export function cleanCategory(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, 24)
}

/** 清洗便签类型：只有 todo / note 两种。 */
export function cleanKind(value) {
  return value === 'todo' ? 'todo' : 'note'
}

/** 清洗勾选状态：非负整数、去重、升序；界面按行号使用。 */
export function cleanChecked(value) {
  if (!Array.isArray(value)) return []
  const set = new Set()
  for (const item of value) {
    if (Number.isInteger(item) && item >= 0 && item <= 10000) set.add(item)
  }
  return [...set].sort((a, b) => a - b)
}

/** 清洗纸色：旧色名迁移，不认识的颜色退回 amber。 */
export function cleanColor(value) {
  if (typeof value !== 'string') return 'amber'
  const migrated = COLOR_ALIASES[value] ?? value
  return COLORS.includes(migrated) ? migrated : 'amber'
}

/** 一条便签是否合法（读盘时用；坏条目直接丢弃，不让整面墙作废）。 */
function isNote(value) {
  return typeof value === 'object' && value !== null
    && typeof value.id === 'string' && value.id.length > 0
    && typeof value.text === 'string' && value.text.length > 0
    && typeof value.createdAt === 'number' && Number.isFinite(value.createdAt)
}

/** 把读到的条目补齐成当前形状。待办以 items 为准，text 由 items 派生。 */
function normalize(note) {
  const kind = cleanKind(note.kind)
  let text = cleanText(note.text)
  let items
  if (kind === 'todo') {
    const stored = cleanItems(note.items)
    if (stored.length > 0) {
      items = stored
    } else {
      // 兼容旧版：只有正文 + 行号 checked，没有 items。
      const legacyDone = new Set(cleanChecked(note.checked))
      items = itemLines(text).map((line, index) => ({
        id: newItemId(),
        text: line,
        done: legacyDone.has(index),
      }))
    }
    text = items.map((item) => item.text).join('\n')
  }
  return {
    id: note.id,
    text,
    color: cleanColor(note.color),
    category: cleanCategory(note.category),
    kind,
    ...(kind === 'todo' ? { items } : {}),
    archivedAt: typeof note.archivedAt === 'number' && Number.isFinite(note.archivedAt) ? note.archivedAt : undefined,
    pinned: note.pinned === true,
    createdAt: note.createdAt,
    updatedAt: typeof note.updatedAt === 'number' && Number.isFinite(note.updatedAt) ? note.updatedAt : note.createdAt,
  }
}

/**
 * 把一条来源不明的记录收成当前形状。
 * @param {unknown} value 旧 JSON 或存储域读出的原始值。
 * @returns {Record<string, any> | undefined} 不合法时返回 undefined。
 */
export function coerceRecord(value) {
  return isNote(value) ? normalize(value) : undefined
}

/** 墙上的顺序：置顶优先，其次最近改动。 */
export function sortNotes(notes) {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt)
  })
}

export class NotesStore {
  /**
   * @param {{ table?: any, label?: string }} [options]
   *   `table` 是存储域的 `notes` 表句柄；也可以稍后用 {@link attach} 注入。
   */
  constructor(options = {}) {
    this.table = options.table
    this.location = options.label ?? 'storages/sticky_wall/notes'
    this.notes = []
    this.loaded = false
    /** 串行化写入，避免两次点击互相覆盖。 */
    this.queue = Promise.resolve()
    this.loading = undefined
    /** 存储域打开（或失败）后放行。 */
    this.bound = new Promise((resolveBound) => {
      this.resolveBound = resolveBound
    })
    if (this.table !== undefined) this.resolveBound()
  }

  /** 存储域打开后注入表句柄。 */
  attach(table) {
    this.table = table
    this.resolveBound()
  }

  /** 存储域打不开：让等待中的调用立刻失败，而不是永远挂着。 */
  fail(error) {
    this.failure = error
    this.resolveBound()
  }

  /** 只加载一次；并发的调用等同一个 promise。 */
  ready() {
    if (this.loaded) return Promise.resolve(this)
    if (this.loading === undefined) {
      this.loading = this.load().catch((error) => {
        this.loading = undefined
        throw error
      })
    }
    return this.loading
  }

  /** 从表里读一次；坏记录跳过，不牵连其余便签。 */
  async load() {
    await this.bound
    if (this.failure !== undefined) throw this.failure
    if (this.table === undefined) throw new Error('便签存储域尚未就绪')

    this.notes = []
    for (const [, value] of this.table.entries()) {
      const record = coerceRecord(value)
      if (record !== undefined) this.notes.push(record)
    }

    const before = this.baseline()
    if (this.prune()) await this.flush(before)
    this.loaded = true
    return this
  }

  /** 差异写的基准：id → 序列化后的记录。 */
  baseline() {
    const map = new Map()
    for (const note of this.notes) map.set(note.id, JSON.stringify(note))
    return map
  }

  /** 只写变化的记录，删掉已消失的记录。 */
  async flush(before) {
    const kept = new Set()
    for (const note of this.notes) {
      kept.add(note.id)
      if (before.get(note.id) === JSON.stringify(note)) continue
      await this.table.put(note.id, note)
    }
    for (const id of before.keys()) {
      if (!kept.has(id)) await this.table.delete(id)
    }
  }

  /** 串行执行一次修改：确保 ready → 改内存 → 只写变化。 */
  mutate(fn) {
    const run = this.queue.then(async () => {
      await this.ready()
      const before = this.baseline()
      const result = await fn()
      this.prune()
      await this.flush(before)
      return result
    })
    // 一次失败（例如 id 不存在）不能让后面的写入永远挂在这个 rejected 链上。
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * 墙上便签超过 MAX_NOTES 时，把最老的未置顶便签归档。
   *
   * 超限只让便签离开墙面，不删除任何数据：归档的便签仍在归档视图里，
   * 也仍然占存储域里的一条记录。
   *
   * @returns {boolean} 是否有改动（调用方据此决定要不要写回）。
   */
  prune() {
    const active = this.notes.filter((note) => note.archivedAt === undefined)
    if (active.length <= MAX_NOTES) return false
    active.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? 1 : -1
      return (a.updatedAt ?? a.createdAt) - (b.updatedAt ?? b.createdAt)
    })
    const overflow = active.length - MAX_NOTES
    const now = Date.now()
    for (let index = 0; index < overflow; index += 1) active[index].archivedAt = now
    return true
  }

  /** 全部便签（墙上的顺序，副本；items 也复制，避免调用方改到内部状态）。 */
  snapshot() {
    return sortNotes(this.notes).map((note) => ({
      ...note,
      ...(Array.isArray(note.items) ? { items: note.items.map((item) => ({ ...item })) } : {}),
    }))
  }

  /** 找一条。 */
  get(id) {
    return this.notes.find((note) => note.id === id)
  }

  /**
   * 贴一张新便签。
   * @param {{ text: string, color?: string, category?: string, kind?: string }} input
   * @param {{ allowEmpty?: boolean }} [options]
   *   悬浮卡「新增」要能先开一张空白卡再写，这时才允许空正文。
   */
  add(input, options = {}) {
    const text = cleanText(input.text)
    if (text.length === 0 && options.allowEmpty !== true) throw new Error('便签内容是空的')
    const now = Date.now()
    const kind = cleanKind(input.kind)
    const note = {
      id: newId(),
      text,
      color: cleanColor(input.color),
      category: cleanCategory(input.category),
      kind,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    }
    if (kind === 'todo') {
      note.items = reconcileItems([], text)
      note.text = note.items.map((item) => item.text).join('\n')
    }
    return this.mutate(() => {
      this.notes.push(note)
      return note
    })
  }

  /**
   * 改一张便签。
   * @param {string} id
   * @param {{ text?: string, color?: string, category?: string, kind?: string, checked?: number[], pinned?: boolean, archived?: boolean }} patch
   */
  update(id, patch = {}) {
    return this.mutate(() => {
      const note = this.get(id)
      if (note === undefined) throw new Error(`没有这张便签：${id}`)
      let previousItems = note.kind === 'todo' && Array.isArray(note.items)
        ? note.items.map((item) => ({ ...item }))
        : []
      if (patch.text !== undefined) {
        const text = cleanText(patch.text)
        if (text.length === 0) throw new Error('便签内容不能为空')
        note.text = text
      }
      if (patch.color !== undefined) note.color = cleanColor(patch.color)
      if (patch.category !== undefined) note.category = cleanCategory(patch.category)
      if (patch.kind !== undefined) note.kind = cleanKind(patch.kind)
      // 旧客户端还可能传行号 checked：先按位置映射到旧条目上。
      if (patch.checked !== undefined && previousItems.length > 0) {
        const done = new Set(cleanChecked(patch.checked))
        previousItems = previousItems.map((item, index) => ({ ...item, done: done.has(index) }))
      }
      if (note.kind === 'todo') {
        note.items = reconcileItems(previousItems, note.text)
        note.text = note.items.map((item) => item.text).join('\n')
      } else {
        delete note.items
      }
      if (patch.pinned !== undefined) note.pinned = patch.pinned === true
      if (patch.archived !== undefined) {
        if (patch.archived === true) {
          if (note.archivedAt === undefined) note.archivedAt = Date.now()
        } else {
          delete note.archivedAt
        }
      }
      // 勾选待办不该把便签移到墙顶：只有内容/属性变化才刷新排序时间。
      if (['text', 'color', 'category', 'kind', 'pinned', 'archived'].some((key) => patch[key] !== undefined)) {
        note.updatedAt = Date.now()
      }
      return note
    })
  }

  /**
   * 勾选/取消一条待办。不刷新 updatedAt，卡片不会被移到墙顶。
   * @param {string} id
   * @param {string} itemId
   * @param {boolean} done
   */
  setItemDone(id, itemId, done) {
    return this.mutate(() => {
      const note = this.get(id)
      if (note === undefined) throw new Error(`没有这张便签：${id}`)
      if (note.kind !== 'todo' || !Array.isArray(note.items)) throw new Error('这张便签不是待办')
      const item = note.items.find((entry) => entry.id === itemId)
      if (item === undefined) throw new Error(`没有这条待办：${itemId}`)
      item.done = done === true
      return note
    })
  }

  /**
   * 撤销删除：把移除时的便签快照放回原位（保留 id、条目 id、勾选与归档状态）。
   * @param {Record<string, any>} snapshot
   */
  restore(snapshot) {
    return this.mutate(() => {
      if (snapshot === null || typeof snapshot !== 'object') throw new Error('无法恢复这张便签')
      const id = typeof snapshot.id === 'string' && snapshot.id !== '' ? snapshot.id : newId()
      if (this.get(id) !== undefined) throw new Error('便签已存在，无法恢复')
      const text = cleanText(snapshot.text)
      if (text.length === 0) throw new Error('便签内容为空，无法恢复')
      const kind = cleanKind(snapshot.kind)
      const now = Date.now()
      const note = {
        id,
        text,
        color: cleanColor(snapshot.color),
        category: cleanCategory(snapshot.category),
        kind,
        pinned: snapshot.pinned === true,
        createdAt: typeof snapshot.createdAt === 'number' && Number.isFinite(snapshot.createdAt) ? snapshot.createdAt : now,
        updatedAt: typeof snapshot.updatedAt === 'number' && Number.isFinite(snapshot.updatedAt) ? snapshot.updatedAt : now,
      }
      if (kind === 'todo') {
        const items = cleanItems(snapshot.items)
        note.items = items.length > 0 ? items : reconcileItems([], text)
        note.text = note.items.map((item) => item.text).join('\n')
      }
      if (typeof snapshot.archivedAt === 'number' && Number.isFinite(snapshot.archivedAt)) note.archivedAt = snapshot.archivedAt
      this.notes.push(note)
      return note
    })
  }

  /** 撕掉一张便签。 */
  remove(id) {
    return this.mutate(() => {
      const index = this.notes.findIndex((note) => note.id === id)
      if (index < 0) throw new Error(`没有这张便签：${id}`)
      const [note] = this.notes.splice(index, 1)
      return note
    })
  }

  /** 清空整面墙。 */
  clear() {
    return this.mutate(() => {
      const count = this.notes.length
      this.notes = []
      return count
    })
  }
}
