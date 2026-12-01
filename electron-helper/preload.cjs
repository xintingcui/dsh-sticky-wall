/**
 * 悬浮卡渲染端的受限桥：只暴露宿主需要的几个调用。
 *
 * @module dsh-sticky-wall/electron-helper/preload
 */
'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('floatCard', {
  /** 主进程推来一张卡的数据。 */
  onData(fn) {
    ipcRenderer.on('card:data', (_event, data) => fn(data))
  },
  /** 改内容 / 勾待办 / 收起 / 收回。 */
  op(payload) {
    return ipcRenderer.invoke('float:op', payload)
  },
  /** 折叠时改窗口高度。 */
  height(id, collapsed) {
    return ipcRenderer.invoke('float:height', { id, collapsed })
  },
  /** 拖右下角缩放。 */
  resize(id, w, h) {
    return ipcRenderer.invoke('float:resize', { id, w, h })
  },
  /** 拖动窗口（标题条用 -webkit-app-region，这里只处理手柄拖拽）。 */
  geometry(payload) {
    return ipcRenderer.invoke('float:geometry', payload)
  },
})
