/**
 * 系统级悬浮窗用的本机 bridge。
 *
 * 只绑 127.0.0.1 的随机端口，每次插件启动换一个随机 token。桌面版 DSH 的
 * 网关只放行带宿主令牌的请求，插件自拉进程的裸 HTTP 一律 403，所以这条
 * 通道必须自己起、自己鉴权，不走 DSH 的路由。
 *
 * 路由（全部要求 `?token=…`）：
 *   GET  /state      整面墙 + 布局 + 设置
 *   POST /op         新建 / 改内容 / 勾待办 / 折叠 / 置顶 / 收回
 *   POST /geometry   窗口被拖动后回报位置
 *
 * @module dsh-sticky-wall/lib/float-bridge
 */

import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'

import { MAX_FLOAT, defaultLayout } from './float-state.js'

const MAX_BODY = 64 * 1024

/** 发 JSON。 */
function send(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  })
  res.end(body)
}

/** 读 JSON 请求体（有上限）。 */
async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new Error('body too large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  const value = JSON.parse(text)
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('body must be an object')
  return value
}

/**
 * 建 bridge。
 *
 * @param {{
 *   store: import('./store.js').NotesStore,
 *   layouts: ReturnType<import('./float-state.js').createFloatLayouts>,
 *   settings: ReturnType<import('./float-state.js').createFloatSettings>,
 *   onLayoutsChanged?: () => void,
 * }} deps
 */
export function createFloatBridge(deps) {
  const { store, layouts, settings } = deps
  const token = randomBytes(24).toString('hex')
  let server = null
  let port = 0

  const state = () => ({
    notes: store.snapshot(),
    layouts: layouts.get(),
    settings: settings.get(),
    now: Date.now(),
  })

  const changed = () => {
    if (typeof deps.onLayoutsChanged === 'function') {
      try {
        deps.onLayoutsChanged()
      } catch {
        // 通知失败不影响请求本身。
      }
    }
  }

  /** 改内容 / 勾待办 / 折叠 / 置顶 / 收回。 */
  async function applyOp(body) {
    const op = typeof body.op === 'string' ? body.op : ''
    const id = typeof body.id === 'string' ? body.id : ''
    if (op === 'create') {
      // 悬浮卡「新增」：按点它的那张卡的类型建一张空白卡，并直接浮出。
      if (layouts.count() >= MAX_FLOAT) throw new Error(`最多同时悬浮 ${MAX_FLOAT} 张`)
      const note = await store.add(
        { text: '', kind: body.kind === 'todo' ? 'todo' : 'note' },
        { allowEmpty: true },
      )
      await layouts.set(note.id, defaultLayout(layouts.count()))
      changed()
      return state()
    }
    if (op === 'update') {
      if (id === '') throw new Error('missing id')
      await store.update(id, {
        ...(typeof body.text === 'string' ? { text: body.text } : {}),
        ...(typeof body.category === 'string' ? { category: body.category } : {}),
      })
    } else if (op === 'check') {
      if (id === '' || typeof body.itemId !== 'string') throw new Error('missing id/itemId')
      await store.setItemDone(id, body.itemId, body.done === true)
    } else if (op === 'layout') {
      if (id === '') throw new Error('missing id')
      await layouts.patch(id, body.layout !== null && typeof body.layout === 'object' ? body.layout : {})
      changed()
    } else if (op === 'collapse') {
      if (id === '') throw new Error('missing id')
      await layouts.patch(id, { collapsed: body.collapsed === true })
      changed()
    } else if (op === 'close') {
      if (id === '') throw new Error('missing id')
      await layouts.remove(id)
      changed()
    } else {
      throw new Error(`unknown op: ${op}`)
    }
    return state()
  }

  /** 窗口被拖动/缩放后落盘。 */
  async function applyGeometry(body) {
    const id = typeof body.id === 'string' ? body.id : ''
    if (id === '' || !layouts.has(id)) return state()
    const patch = {}
    for (const key of ['x', 'y', 'w', 'h']) {
      if (Number.isFinite(Number(body[key]))) patch[key] = Number(body[key])
    }
    if (Object.keys(patch).length > 0) {
      await layouts.patch(id, patch)
      changed()
    }
    return state()
  }

  function authorized(url, req) {
    const provided = url.searchParams.get('token') ?? req.headers['x-float-token']
    return typeof provided === 'string' && provided === token
  }

  async function handle(req, res) {
    let url
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      send(res, 400, { ok: false, error: 'bad url' })
      return
    }
    if (!authorized(url, req)) {
      send(res, 403, { ok: false, error: 'forbidden' })
      return
    }
    try {
      if (req.method === 'GET' && url.pathname === '/state') {
        send(res, 200, state())
        return
      }
      if (req.method === 'POST' && url.pathname === '/op') {
        send(res, 200, await applyOp(await readJson(req)))
        return
      }
      if (req.method === 'POST' && url.pathname === '/geometry') {
        send(res, 200, await applyGeometry(await readJson(req)))
        return
      }
      send(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      send(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  return {
    /** @returns {Promise<{ port: number, token: string, endpoint: string }>} */
    start() {
      if (server !== null) return Promise.resolve({ port, token, endpoint: `http://127.0.0.1:${port}` })
      return new Promise((resolve, reject) => {
        const instance = createServer((req, res) => { void handle(req, res) })
        instance.once('error', reject)
        instance.listen(0, '127.0.0.1', () => {
          instance.off('error', reject)
          server = instance
          port = instance.address().port
          resolve({ port, token, endpoint: `http://127.0.0.1:${port}` })
        })
      })
    },
    close() {
      if (server === null) return Promise.resolve()
      const instance = server
      server = null
      return new Promise((resolve) => { instance.close(() => resolve()) })
    },
    get endpoint() {
      return `http://127.0.0.1:${port}`
    },
    get token() {
      return token
    },
  }
}
