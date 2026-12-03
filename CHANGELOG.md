# Changelog

## 1.4.0 — 2026-12-03

**悬浮卡新增「新建同类型卡片」、类型标记与置顶开关。**

- 悬浮卡标题条新增「＋」：按这张卡自己的类型新建一张空白卡并立即浮出。
  从待办卡新增得到待办卡，从便签卡新增得到便签卡；达到 10 张上限时同样会被拦下。
- 新增类型标记：卡片标题条左侧显示「待办」/「便签」。
- 新增置顶开关（`⇧/⇩`）：浮层模式下固定在最上层，系统级窗口模式下保持 alwaysOnTop。
  状态存在 `layouts` 表的 `topmost` 字段，两种模式共用、重启保留。
- 浮层卡片现在也支持就地编辑（此前只有系统级窗口可以）。
- 宿主侧：`store.add` 支持 `allowEmpty`（仅悬浮新建使用，便签墙的校验不变）；
  路由与 bridge 新增 `create` op；`MAX_FLOAT` 收敛到 `float-state.js` 统一导出。
- 测试：新增 3 条路由用例（create 正常 / 达上限 409 / 无门面 503）。

## 1.3.1 — 2026-12-01

- 修复：切到「系统级窗口」后，DSH 窗口内的浮层没有跟随隐藏，同一张便签会同时出现两份。
  现在浮层严格按显示方式让位，切换即时生效。
- README 的安装地址、徽章、截图与仓库链接改为本 fork，并注明这是相对上游新增悬浮功能的 fork。
- README 补充说明：两种显示方式互斥，同一时刻只会出现一种。

## 1.3.0 — 2026-12-01

**悬浮便签：可浮到 DSH 窗口内，或浮成系统级桌面窗口。**

- 新增 `shell.overlay` 浮层：便签可浮出、拖动、缩放、折叠、收回，上限 10 张。
- 新增系统级窗口模式：自建 Electron helper 进程，每张便签一个无边框透明置顶窗口。
- 新增「悬浮设置」：显示方式（窗口内浮层 / 系统级窗口）+ 加载后自动显示。
- 悬浮卡支持就地编辑正文、勾选待办，改动同步回便签墙。
- 悬浮布局与设置存进存储域（新增 `layouts` / `settings` 两张表），两种模式共用。
- 新增 `lib/float-state.js`、`lib/float-bridge.js`、`lib/float-windows.js` 与 `electron-helper/`。
- 路由新增 `float` / `unfloat` / `layout` / `settings` 四个 op，`GET /notes` 响应带上 `floating` 与 `settings`。

## 1.2.0 — 2026-12-01

**存储升级：改用 DSH 官方存储域，不再自己维护单一 JSON 文件。**

- 数据从 `~/.dsh/sticky-wall/notes.json` 迁到 `~/.dsh/storages/sticky_wall/notes/<id>.json`，
  走 `ctx.storageDomain`（JSON 后端，`layout: 'per-record'`）。
- 改动只写变化的那一条便签：不再每次勾选待办都重写整面墙。
- 原子写、记录 schema 校验、版本兼容、损坏兜底交给宿主（temp → fsync → rename）。
- 新增 `lib/domain.js`（zod 记录 schema + `defineDomain`）与 `lib/migrate.js`（旧 JSON 一次性迁移）。
- **超限行为变更**：墙上便签超过 500 张时，最老的未置顶便签改为**自动归档**而不是删除，
  数据不再无声丢失；归档仍可在归档视图取回。
- 首次启动自动迁移旧数据，旧文件改名为 `notes.json.migrated` 留作备份。
- 依赖：新增 `zod`；`@deepseek-ai/dsh-storage-domain` 为 peer（由宿主提供，要求 DSH ≥ 0.2.0-rc.2）。
- 测试改用内存表替身（`tests/helpers/memory-table.mjs`），不再依赖临时目录；
  新增「只重写被改的那条」「超限归档不删除」「旧 JSON 导入」等断言。

## 1.1.1 — 2026-11-07

- 市场与 README 的配图换成 4 张真实 DSH 界面截图（总览 / 输入与待办 / 搜索 / 分类筛选），不再用设计稿。
- 安装命令改为 `releases/latest/download/dsh-sticky-wall.tgz`，不再指向过期的 v1.0.0 源码包。
- `screenshots.json` 指向 4 张新截图；发布包里补上 `README.en.md`、`assets/`、`screenshots.json`。

## 1.1.0 — 2026-11-06

- 新建便签的纸色改为随机：打开面板和每次贴上墙后都会换一个（不与上一张重复）；
  手动选中的颜色仍然作用于当前这张。

## 1.0.0 — 2026-11-03

首个公开版本。

- 左侧边栏常驻入口 + `main` 面板便签墙。
- 九种纸色、分类小标题、置顶、换色、撕掉、搜索。
- 分类筛选 chips（含未分类与数量）。
- 时间分区：今天 / 本周 / 更早（更早默认收起）。
- 手动归档与归档视图（取出归档 / 删除）。
- 待办便签：输入卡开关、一行一条、勾选、进度；条目使用稳定 id，重排/插入/原地改写尽量保留完成状态。
- 删除后 6 秒内可撤销（保留 id、条目勾选与归档状态）。
- 多窗口：窗口重新获得焦点时静默重拉。
- agent 工具：`sticky_wall_add` / `sticky_wall_list` / `sticky_wall_remove`。
- 本地 JSON 存储于 `~/.dsh/sticky-wall/notes.json`；自动从旧目录 `~/.dsh/notes` 迁移一次。
- 亮/暗主题跟随宿主；纸色固定粉彩，暗色下仍清晰。
