/**
 * 系统级悬浮窗的进程管理。
 *
 * 一个独立的 Electron 进程，里面每张浮出的便签一个无边框透明置顶窗口。
 * 它自己下载/复用 Electron 运行时，和 DSH 主窗口互不影响。
 *
 * 为什么必须独立进程：DSH 桌面壳是 Electron，但 renderer 侧是 sandbox +
 * contextIsolation，窗口 API 一律不暴露，`window.open` 也被壳 deny 掉。
 * 想开系统级窗口只能自己拉一个 Electron 进程（dsh-pet 同款做法）。
 *
 * @module dsh-sticky-wall/lib/float-windows
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'

/** DSH 主目录。 */
function dshHome() {
  const override = process.env.DSH_HOME
  return override !== undefined && override.length > 0 ? override : join(homedir(), '.dsh')
}

/**
 * 找可用的 Electron 运行时。
 *
 * 优先复用 DSH 生态已经下好的 `~/.dsh/electron/`（dsh-pet 之类会装在这里），
 * 也允许用 `DSH_FLOAT_ELECTRON` 显式指定。
 *
 * @returns {string | undefined} 可执行文件路径
 */
export function findElectronBinary() {
  const candidates = []
  const override = process.env.DSH_FLOAT_ELECTRON
  if (override !== undefined && override.length > 0) candidates.push(override)
  const home = dshHome()
  if (process.platform === 'win32') {
    candidates.push(join(home, 'electron', 'electron.exe'))
  } else if (process.platform === 'darwin') {
    candidates.push(join(home, 'electron', 'Electron.app', 'Contents', 'MacOS', 'Electron'))
  } else {
    candidates.push(join(home, 'electron', 'electron'))
  }
  return candidates.find((path) => existsSync(path))
}

/**
 * 管理 helper 进程。
 *
 * @param {{
 *   endpoint: string,
 *   token: string,
 *   helperDir: string,
 *   userDataDir?: string,
 *   logger?: { warn: Function, info: Function },
 * }} options
 */
export function createFloatWindows(options) {
  const logger = options.logger ?? console
  const helperMain = join(options.helperDir, 'main.cjs')
  const userDataDir = options.userDataDir ?? join(dshHome(), 'sticky-wall-float-data')
  let child = null
  let disposed = false

  const running = () => child !== null && child.exitCode === null && child.signalCode === null

  async function start() {
    if (disposed || running()) return running()
    const binary = findElectronBinary()
    if (binary === undefined) {
      logger.warn(
        '[dsh-sticky-wall] 没找到 Electron 运行时，系统级浮窗不可用。'
        + '安装 dsh-pet 之类会把它放到 ~/.dsh/electron/，或用 DSH_FLOAT_ELECTRON 指定可执行文件。',
      )
      return false
    }
    if (!existsSync(helperMain)) {
      logger.warn(`[dsh-sticky-wall] 缺 helper 入口：${helperMain}`)
      return false
    }
    try {
      await mkdir(userDataDir, { recursive: true })
    } catch {
      // 目录建不出来就让 Electron 自己报错。
    }
    const args = [
      helperMain,
      `--endpoint=${options.endpoint}`,
      `--token=${options.token}`,
      // 透明置顶窗口在当前环境里必须关掉沙箱，否则 mojo 通道直接崩。
      '--no-sandbox',
      `--user-data-dir=${userDataDir}`,
    ]
    try {
      // 不能用空字符串顶替：Electron 只要看到这个变量存在就当 Node 模式启动，不会起 GUI。
      const env = { ...process.env }
      delete env.ELECTRON_RUN_AS_NODE
      child = spawn(binary, args, {
        stdio: 'ignore',
        windowsHide: true,
        detached: false,
        env,
      })
    } catch (error) {
      logger.warn('[dsh-sticky-wall] 系统级浮窗启动失败：', error)
      child = null
      return false
    }
    child.on('error', (error) => {
      logger.warn('[dsh-sticky-wall] 系统级浮窗进程异常：', error)
      child = null
    })
    child.on('exit', (code) => {
      child = null
      if (!disposed && code !== 0) logger.warn(`[dsh-sticky-wall] 系统级浮窗进程退出（code ${code}）`)
    })
    logger.info('[dsh-sticky-wall] 系统级浮窗已启动')
    return true
  }

  function stop() {
    if (child === null) return
    try {
      child.kill()
    } catch {
      // 已经退出了。
    }
    child = null
  }

  /** 插件卸载时调用：之后不再允许重启。 */
  function dispose() {
    disposed = true
    stop()
  }

  return {
    start,
    stop,
    dispose,
    running,
  }
}
