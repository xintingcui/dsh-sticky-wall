/**
 * 旧版单一 JSON 文件的迁移。
 *
 * 1.x 把整面墙存在 `$DSH_HOME/sticky-wall/notes.json`（更早是
 * `$DSH_HOME/notes/notes.json`）。改用存储域后数据落到
 * `storages/sticky_wall/`，这里在首次打开时把旧文件搬过去。
 *
 * 迁移只写不删：旧文件改名为 `<file>.migrated` 留作备份，撞名时加时间戳。
 *
 * @module dsh-sticky-wall/lib/migrate
 */

import { readFile, rename } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** DSH 主目录：DSH_HOME 优先，否则 ~/.dsh。 */
export function dshHome() {
  const override = process.env.DSH_HOME
  return resolve(override !== undefined && override.length > 0 ? override : join(homedir(), '.dsh'))
}

/** 旧版数据的候选位置，按优先级排列。 */
export function legacyJsonFiles(home = dshHome()) {
  return [
    join(home, 'sticky-wall', 'notes.json'),
    join(home, 'notes', 'notes.json'),
  ]
}

/**
 * 把旧 JSON 里的便签写进存储域。
 *
 * @param {{ get: (key: string) => unknown, put: (key: string, value: unknown) => Promise<void> }} table
 *   `notes` 表句柄。
 * @param {(raw: unknown) => ({ id: string } | undefined)} coerce 旧记录 → 合法记录。
 * @param {{ warn: (...args: unknown[]) => void, info: (...args: unknown[]) => void }} [log]
 * @param {readonly string[]} [files] 候选文件；测试用，缺省取 {@link legacyJsonFiles}。
 * @returns {Promise<{ file: string, count: number } | null>} 迁移结果；没有旧文件时为 null。
 */
export async function migrateLegacyJson(table, coerce, log = console, files = legacyJsonFiles()) {
  for (const file of files) {
    let text
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') continue
      log.warn(`[dsh-sticky-wall] 读不到旧便签（${file}）：`, error)
      continue
    }

    let list
    try {
      const parsed = JSON.parse(text)
      list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.notes) ? parsed.notes : []
    } catch (error) {
      log.warn(`[dsh-sticky-wall] 旧便签不是合法 JSON（${file}），跳过：`, error)
      continue
    }

    let count = 0
    for (const raw of list) {
      const record = coerce(raw)
      if (record === undefined) continue
      // 已经有同 id 的记录就不覆盖：迁移只补空缺。
      if (table.get(record.id) !== undefined) continue
      await table.put(record.id, record)
      count += 1
    }

    const backup = await unusedBackupName(file)
    try {
      await rename(file, backup)
    } catch (error) {
      log.warn(`[dsh-sticky-wall] 旧便签已导入，但改名备份失败（${file}）：`, error)
    }
    log.info(`[dsh-sticky-wall] 已从 ${file} 迁移 ${count} 张便签（旧文件：${backup}）`)
    return { file, count }
  }
  return null
}

/**
 * 挑一个不存在的备份名，避免覆盖上一次的 `.migrated`。
 * @param {string} file 旧文件路径。
 */
async function unusedBackupName(file) {
  const base = `${file}.migrated`
  const { access } = await import('node:fs/promises')
  let candidate = base
  for (let index = 1; index < 100; index += 1) {
    try {
      await access(candidate)
      candidate = `${base}.${index}`
    } catch {
      return candidate
    }
  }
  return `${base}.${Date.now()}`
}
