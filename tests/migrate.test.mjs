import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, test } from 'node:test'

import { migrateLegacyJson, legacyJsonFiles } from '../lib/migrate.js'
import { coerceRecord } from '../lib/store.js'
import { memoryTable } from './helpers/memory-table.mjs'

const dirs = []
const silent = { warn() {}, info() {} }

async function tempFile(relative, content) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-sticky-wall-migrate-'))
  dirs.push(home)
  const file = join(home, relative)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content, 'utf8')
  return { home, file }
}

afterEach(async () => {
  while (dirs.length > 0) await rm(dirs.pop(), { recursive: true, force: true })
})

test('imports the legacy notes.json and renames it aside', async () => {
  const { home, file } = await tempFile('sticky-wall/notes.json', JSON.stringify({
    version: 1,
    notes: [
      { id: 'n-1', text: '第一张', color: 'sky', kind: 'todo', createdAt: 10, updatedAt: 11 },
      { id: 'n-bad', createdAt: 12 },
    ],
  }))
  const table = memoryTable()

  const result = await migrateLegacyJson(table, coerceRecord, silent, legacyJsonFiles(home))

  assert.deepEqual(result, { file, count: 1 })
  assert.equal(table.get('n-1').text, '第一张')
  assert.equal(table.get('n-1').items.length, 1, 'todo items were derived')
  assert.equal(table.get('n-bad'), undefined, 'the invalid record was skipped')

  const renamed = await readFile(`${file}.migrated`, 'utf8')
  assert.match(renamed, /第一张/)
  await assert.rejects(() => readFile(file, 'utf8'), { code: 'ENOENT' })
})

test('existing records win over the legacy file', async () => {
  const { home, file } = await tempFile('sticky-wall/notes.json', JSON.stringify({
    version: 1,
    notes: [{ id: 'n-1', text: '旧内容', createdAt: 1 }],
  }))
  const table = memoryTable({
    'n-1': { id: 'n-1', text: '新内容', color: 'amber', category: '', kind: 'note', pinned: false, createdAt: 9, updatedAt: 9 },
  })

  const result = await migrateLegacyJson(table, coerceRecord, silent, legacyJsonFiles(home))

  assert.deepEqual(result, { file, count: 0 })
  assert.equal(table.get('n-1').text, '新内容')
  await readFile(`${file}.migrated`, 'utf8')
})

test('a malformed legacy file is skipped without throwing', async () => {
  const { home } = await tempFile('sticky-wall/notes.json', '{ not json')
  const table = memoryTable()

  const result = await migrateLegacyJson(table, coerceRecord, silent, legacyJsonFiles(home))

  assert.equal(result, null)
  assert.equal(table.records.size, 0)
})

test('no legacy file means nothing to do', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-sticky-wall-migrate-'))
  dirs.push(home)
  const result = await migrateLegacyJson(memoryTable(), coerceRecord, silent, legacyJsonFiles(home))
  assert.equal(result, null)
})

test('legacyJsonFiles prefers the current location before the older one', () => {
  const files = legacyJsonFiles('C:/fake-home')
  assert.equal(files[0], join('C:/fake-home', 'sticky-wall', 'notes.json'))
  assert.equal(files[1], join('C:/fake-home', 'notes', 'notes.json'))
})
