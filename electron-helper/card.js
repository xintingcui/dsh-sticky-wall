/**
 * 悬浮卡渲染逻辑：纯 DOM，无框架。
 *
 * 编辑、勾待办、折叠、收回都经 `window.floatCard`（preload）转给主进程，
 * 由主进程调宿主 bridge；返回的新状态再由主进程推回。
 */
'use strict'

const card = document.getElementById('card')
const titleEl = document.getElementById('title')
const bodyEl = document.getElementById('body')
const timeEl = document.getElementById('time')
const progressEl = document.getElementById('progress')
const collapseBtn = document.getElementById('collapse')
const topmostBtn = document.getElementById('topmost')
const closeBtn = document.getElementById('close')
const resizeEl = document.getElementById('resize')

/** @type {{ note: any, collapsed: boolean } | null} */
let current = null
let editing = false
let drag = null

/** 相对时间。 */
function timeText(epoch) {
  const value = typeof epoch === 'number' && Number.isFinite(epoch) ? epoch : Date.now()
  const diff = Math.max(0, Date.now() - value)
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 172_800_000) return '昨天'
  const date = new Date(value)
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

function render() {
  if (current === null) return
  const { note, collapsed } = current
  card.dataset.tint = typeof note.color === 'string' && note.color !== '' ? note.color : 'amber'
  card.classList.toggle('collapsed', collapsed === true)
  collapseBtn.textContent = collapsed ? '+' : '−'
  collapseBtn.setAttribute('aria-label', collapsed ? '展开' : '折叠')
  // 置顶状态：按下表示这张卡固定在其它窗口之上。
  const topmost = current.topmost !== false
  topmostBtn.setAttribute('aria-pressed', topmost ? 'true' : 'false')
  topmostBtn.title = topmost ? '取消置顶' : '置顶'
  topmostBtn.textContent = topmost ? '⇧' : '⇩'
  titleEl.textContent = note.category !== '' && typeof note.category === 'string'
    ? note.category
    : (note.kind === 'todo' ? '待办' : '便签')
  timeEl.textContent = timeText(note.updatedAt ?? note.createdAt)
  if (editing) return

  bodyEl.textContent = ''
  bodyEl.onclick = () => startEdit()

  const items = note.kind === 'todo' && Array.isArray(note.items) ? note.items : []
  if (items.length > 0) {
    const wrap = document.createElement('div')
    wrap.className = 'todos'
    for (const item of items) {
      const row = document.createElement('div')
      row.className = 'todo'
      const check = document.createElement('button')
      check.type = 'button'
      check.className = 'check'
      check.setAttribute('role', 'checkbox')
      check.setAttribute('aria-checked', item.done === true ? 'true' : 'false')
      check.setAttribute('aria-label', item.text)
      check.textContent = item.done === true ? '✓' : ''
      check.addEventListener('click', (event) => {
        event.stopPropagation()
        void mutate({ op: 'check', id: note.id, itemId: item.id, done: item.done !== true })
      })
      const text = document.createElement('span')
      text.className = `todo-text${item.done === true ? ' is-done' : ''}`
      text.textContent = item.text
      row.append(check, text)
      wrap.append(row)
    }
    bodyEl.append(wrap)
    const done = items.filter((item) => item.done === true).length
    progressEl.textContent = `${done}/${items.length}`
  } else {
    bodyEl.textContent = note.text
    progressEl.textContent = ''
  }
}

function startEdit() {
  if (current === null || editing || current.collapsed === true) return
  const note = current.note
  editing = true
  const area = document.createElement('textarea')
  area.value = note.text
  area.spellcheck = false
  bodyEl.textContent = ''
  bodyEl.append(area)
  area.focus()
  try {
    area.setSelectionRange(area.value.length, area.value.length)
  } catch {
    // 老版本没有 setSelectionRange 也无所谓。
  }

  const commit = async () => {
    if (!editing) return
    editing = false
    const text = area.value.trim()
    if (text !== '' && text !== note.text) await mutate({ op: 'update', id: note.id, text })
    else render()
  }
  const cancel = () => {
    editing = false
    render()
  }

  area.addEventListener('blur', () => { void commit() })
  area.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      cancel()
      return
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void commit()
    }
  })
}

async function mutate(payload) {
  try {
    await window.floatCard.op(payload)
  } catch {
    render()
  }
}

collapseBtn.addEventListener('click', () => {
  if (current === null) return
  void mutate({ op: 'collapse', id: current.note.id, collapsed: current.collapsed !== true })
})

closeBtn.addEventListener('click', () => {
  if (current === null) return
  void mutate({ op: 'close', id: current.note.id })
})

topmostBtn.addEventListener('click', () => {
  if (current === null) return
  void mutate({ op: 'layout', id: current.note.id, layout: { topmost: current.topmost === false } })
})

// 右下角缩放：用屏幕坐标算增量，窗口自身移动不会让手感漂。
resizeEl.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || current === null) return
  event.preventDefault()
  drag = {
    sx: event.screenX,
    sy: event.screenY,
    w: window.innerWidth,
    h: window.innerHeight,
  }
  try {
    resizeEl.setPointerCapture(event.pointerId)
  } catch {
    // 没有 pointer capture 也能继续。
  }
})

resizeEl.addEventListener('pointermove', (event) => {
  if (drag === null || current === null) return
  const width = drag.w + (event.screenX - drag.sx)
  const height = drag.h + (event.screenY - drag.sy)
  void window.floatCard.resize(current.note.id, width, height)
})

const endDrag = () => { drag = null }
resizeEl.addEventListener('pointerup', endDrag)
resizeEl.addEventListener('pointercancel', endDrag)

window.floatCard.onData((data) => {
  current = {
    note: data.note,
    collapsed: data.collapsed === true,
    topmost: data.topmost !== false,
  }
  render()
})

render()
