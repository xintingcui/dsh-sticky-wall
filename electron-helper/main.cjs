/**
 * 系统级悬浮窗的 Electron 主进程。
 *
 * 一张便签一个无边框透明置顶窗口。数据全部经宿主半侧的本地 bridge
 * （--endpoint / --token）读写，不直接碰存储文件。
 *
 * 启动参数：
 *   --endpoint=http://127.0.0.1:PORT
 *   --token=...
 *
 * @module dsh-sticky-wall/electron-helper/main
 */
'use strict'

const path = require('node:path')
const { app, BrowserWindow, ipcMain } = require('electron')

function argValue(name) {
  const prefix = `--${name}=`
  for (const arg of process.argv) {
    if (arg.startsWith(prefix)) return arg.slice(prefix.length)
  }
  return undefined
}

const ENDPOINT = argValue('endpoint')
const TOKEN = argValue('token')
/** 轮询间隔：有窗口时快一些，空闲时慢一些。 */
const POLL_ACTIVE_MS = 350
const POLL_IDLE_MS = 600
const COLLAPSED_HEIGHT = 33

/** noteId → BrowserWindow */
const windows = new Map()
/** noteId → 最近一次已知的 layout，避免无谓的 setBounds */
const layouts = new Map()
let lastSignature = ''
let pollTimer = null
let quitting = false

app.disableHardwareAcceleration()

/** 调宿主 bridge。 */
async function api(pathname, options = {}) {
  if (ENDPOINT === undefined || TOKEN === undefined) throw new Error('missing --endpoint/--token')
  const url = new URL(pathname, ENDPOINT)
  url.searchParams.set('token', TOKEN)
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: { 'content-type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  if (!response.ok) throw new Error(`bridge ${response.status}`)
  return response.json()
}

/** 窗口几何 → 上报给宿主存起来（拖动/缩放后）。 */
let geometryTimer = null
function reportGeometry(id) {
  if (geometryTimer !== null) clearTimeout(geometryTimer)
  geometryTimer = setTimeout(() => {
    geometryTimer = null
    const win = windows.get(id)
    if (win === undefined || win.isDestroyed()) return
    const bounds = win.getBounds()
    api('/geometry', { method: 'POST', body: { id, ...bounds } }).catch(() => {})
  }, 220)
}

/** 把一张便签渲染进它的窗口。 */
function pushData(id, note, layout) {
  const win = windows.get(id)
  if (win === undefined || win.isDestroyed()) return
  win.webContents.send('card:data', {
    note,
    collapsed: layout.collapsed === true,
    topmost: layout.topmost !== false,
    focused: false,
  })
}

/** 置顶开关：Windows 上用 screen-saver 层级才能盖住全屏应用。 */
function applyTopmost(win, topmost) {
  if (win === undefined || win.isDestroyed()) return
  if (topmost === true) win.setAlwaysOnTop(true, 'screen-saver')
  else win.setAlwaysOnTop(false)
}

/** 建一张卡片的窗口。 */
function createCard(id, note, layout) {
  const collapsed = layout.collapsed === true
  const topmost = layout.topmost !== false
  const win = new BrowserWindow({
    x: Math.round(layout.x),
    y: Math.round(layout.y),
    width: Math.round(layout.w),
    height: collapsed ? COLLAPSED_HEIGHT : Math.round(layout.h),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: topmost,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })
  applyTopmost(win, topmost)
  win.setMenuBarVisibility(false)
  win.once('ready-to-show', () => win.showInactive())
  win.loadFile(path.join(__dirname, 'card.html'))
  win.webContents.on('did-finish-load', () => pushData(id, note, layout))
  win.on('move', () => reportGeometry(id))
  win.on('closed', () => {
    windows.delete(id)
    layouts.delete(id)
  })
  windows.set(id, win)
  layouts.set(id, { ...layout })
  return win
}

/** 让开着的窗口跟上最新的数据/布局。 */
function reconcile(state) {
  const next = new Map()
  for (const [id, layout] of Object.entries(state.layouts ?? {})) {
    const note = (state.notes ?? []).find((item) => item.id === id)
    if (note === undefined || note.archivedAt !== undefined) continue
    next.set(id, { layout, note })
  }

  // 关掉已经不该浮的
  for (const id of [...windows.keys()]) {
    if (!next.has(id)) {
      const win = windows.get(id)
      windows.delete(id)
      layouts.delete(id)
      if (win !== undefined && !win.isDestroyed()) win.close()
    }
  }

  const signature = JSON.stringify(
    [...next.entries()].map(([id, entry]) => [
      id,
      entry.note.updatedAt,
      entry.layout.x, entry.layout.y, entry.layout.w, entry.layout.h,
      entry.layout.collapsed, entry.layout.topmost,
    ]),
  )
  if (signature === lastSignature) return
  lastSignature = signature

  for (const [id, entry] of next) {
    let win = windows.get(id)
    if (win === undefined || win.isDestroyed()) {
      createCard(id, entry.note, entry.layout)
      continue
    }
    const previous = layouts.get(id)
    layouts.set(id, { ...entry.layout })
    if (previous !== undefined && previous.topmost !== entry.layout.topmost) {
      applyTopmost(win, entry.layout.topmost !== false)
    }
    if (
      previous === undefined
      || previous.x !== entry.layout.x
      || previous.y !== entry.layout.y
      || previous.w !== entry.layout.w
      || previous.h !== entry.layout.h
      || previous.collapsed !== entry.layout.collapsed
    ) {
      win.setBounds({
        x: Math.round(entry.layout.x),
        y: Math.round(entry.layout.y),
        width: Math.round(entry.layout.w),
        height: entry.layout.collapsed === true ? COLLAPSED_HEIGHT : Math.round(entry.layout.h),
      })
      // Windows 上改窗口尺寸/位置后 alwaysOnTop 可能失效，重新压一次。
      applyTopmost(win, entry.layout.topmost !== false)
    }
    pushData(id, entry.note, entry.layout)
  }
}

async function refresh() {
  try {
    const state = await api('/state')
    if (quitting) return
    reconcile(state)
  } catch {
    // 宿主还没起来或已退出：下一拍再试。
  }
}

/** 递归排下一拍；有窗口时快、空闲时慢。 */
function schedulePoll() {
  if (quitting) return
  if (pollTimer !== null) clearTimeout(pollTimer)
  const delay = windows.size > 0 ? POLL_ACTIVE_MS : POLL_IDLE_MS
  pollTimer = setTimeout(async () => {
    pollTimer = null
    await refresh()
    schedulePoll()
  }, delay)
  if (pollTimer.unref !== undefined) pollTimer.unref()
}

app.whenReady().then(async () => {
  await refresh()
  schedulePoll()
})

app.on('window-all-closed', () => {
  quitting = true
  if (pollTimer !== null) clearTimeout(pollTimer)
  pollTimer = null
  app.quit()
})

app.on('before-quit', () => { quitting = true })

/** 渲染端：改内容 / 勾待办 / 收起 / 收回。 */
ipcMain.handle('float:op', async (_event, payload) => {
  const state = await api('/op', { method: 'POST', body: payload })
  lastSignature = ''
  reconcile(state)
  return state
})

/** 渲染端：折叠/展开时改窗口高度。 */
ipcMain.handle('float:height', (_event, { id, collapsed }) => {
  const win = windows.get(id)
  if (win === undefined || win.isDestroyed()) return false
  const layout = layouts.get(id)
  if (layout === undefined) return false
  const bounds = win.getBounds()
  win.setBounds({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: collapsed === true ? COLLAPSED_HEIGHT : Math.round(layout.h),
  })
  applyTopmost(win, layout.topmost !== false)
  return true
})

/** 渲染端：拖右下角缩放（frameless 窗口自己算）。 */
ipcMain.handle('float:resize', (_event, { id, w, h }) => {
  const win = windows.get(id)
  if (win === undefined || win.isDestroyed()) return false
  const bounds = win.getBounds()
  win.setBounds({ x: bounds.x, y: bounds.y, width: Math.max(190, Math.round(w)), height: Math.max(110, Math.round(h)) })
  // 缩放后重新压一次置顶，避免 Windows 上 alwaysOnTop 被 setBounds 冲掉。
  const layout = layouts.get(id)
  if (layout !== undefined) applyTopmost(win, layout.topmost !== false)
  return true
})

/** 渲染端：把窗口几何交回去（拖窗口是系统行为，这里只补间）。 */
ipcMain.handle('float:geometry', (_event, payload) => {
  const win = windows.get(payload.id)
  if (win !== undefined && !win.isDestroyed() && payload.drag === true) {
    const bounds = win.getBounds()
    win.setBounds({ ...bounds, x: Math.round(bounds.x + payload.dx), y: Math.round(bounds.y + payload.dy) })
    reportGeometry(payload.id)
  }
  return true
})
