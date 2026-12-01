/**
 * 测试用的内存表。
 *
 * 形态对齐 `dsh-storage-domain` 的 KvTable：`get` / `entries` 同步，
 * `put` / `delete` 异步。store.js 只用这几个方法，测试因此不需要
 * 真的打开存储域，也不需要文件系统。
 */
export function memoryTable(initial = {}) {
  const records = new Map(Object.entries(initial))
  const writes = []
  const deletes = []
  return {
    get: (key) => records.get(key),
    entries: () => [...records.entries()][Symbol.iterator](),
    keys: () => [...records.keys()][Symbol.iterator](),
    get size() {
      return records.size
    },
    async put(key, value) {
      writes.push(key)
      records.set(key, value)
    },
    async delete(key) {
      deletes.push(key)
      records.delete(key)
    },
    /** 测试断言用的直通句柄。 */
    records,
    writes,
    deletes,
  }
}
