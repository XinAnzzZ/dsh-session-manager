# AGENTS.md

DSH 侧栏插件，用户说明见 [README.md](README.md)。本文件写给改代码的人和 agent。

## 结构

| 文件 | 作用 |
| --- | --- |
| `model.cjs` | 纯函数树模型：校验、建/改/删文件夹、移动、行排序与分页、多选、活动统计。不碰 DOM、不碰存储 |
| `storage.cjs` | `createStore(storage, key)`：快照校验、写入、跨窗口冲突检测、移动撤销（仅内存，最多 30 步）；`openHostStorage(url)`：浏览器端的 host 存储客户端（加载、按序写入、冲突回退、`refresh()`） |
| `client-source.cjs` | React UI 与 DSH 接入：slot 覆盖、侧栏树、对话框、设置开关、样式 |
| `build.cjs` | 把上面三个文件打包成 `client.js` |
| `client.js` | **生成文件，不要手改** |
| `index.js` | Host 入口：注册 exact 路由 `/dsh-session-manager/storage`，把插件数据存在 `$DSH_HOME/session-manager/storage.json` |
| `package.json` / `cordis.patch.yml` / `locale/*.json` / `icon.svg` | 插件清单与元数据 |
| `.npmrc` / `.gitignore` / `LICENSE` | 发布相关，故意提交。`.npmrc` 只有一行 `registry=https://registry.npmjs.org/`，防止本机全局镜像把 publish 打到镜像站；**不要往里放 token** |

无 npm 依赖。运行时 React 和 `@deepseek-ai/dsh-client-ui-primitives` 由 DSH module loader 提供（`hostRequire`），不要引入其他包。

## 命令

```powershell
node build.cjs
node --check client.js
node --check index.js
node --test test/*.test.cjs
npm pack --dry-run --json --ignore-scripts
```

改了任何 `.cjs` 源码都要重新 `node build.cjs`，`test/bundle.test.cjs` 会检查 `client.js` 是否由当前源码生成。

生效方式看改的是哪一半：

- **只改前端**（`model.cjs` / `storage.cjs` / `client-source.cjs`）：构建后约 1 秒内自动重载，不用重启。`@deepseek-ai/dsh-client-hmr` 每 500ms 轮询 `client.js` 的 mtime/ctime/size，变化时销毁该插件条目再重新导入（页面刷新是兜底）。
- **改了 host 半截**（`index.js`）或**清单**（`package.json` / `cordis.patch.yml`）：完全退出 Desktop（包括托盘）再启动。

## 测试

- `model.test.cjs`、`activity.test.cjs`、`tags.test.cjs`、`storage.test.cjs`：模型与存储单元测试。
- `host.test.cjs`：host 路由（读写、乐观并发、请求栅栏）和浏览器端 host 存储客户端。
- `client.test.cjs`：用假 React 渲染器和模拟的 DSH ctx/primitives 测交互契约。**没有 DOM 和布局**，测不出 CSS 问题。
- `ui-regression.test.cjs`：对源码中的样式和关键调用做正则断言。
- `bundle.test.cjs`：清单、元数据、打包产物。

自动测试都不等于 Desktop 验收。交付时要写明哪些没有在 Desktop 里实际验证。

## 接入方式

- 以 `priority: -10` 注册 `sidebar.workspaces` slot 覆盖原生列表；关闭「使用树状列表」或探测失败时注销，原生列表自动恢复。
- `slots.register(options, component)` 返回的条目里，`inject` / `children` / `locale` 挂在条目上（`entry.inject`），不在 `options` 里。用 `entries().find(e => e.options.inject)` 找会静默拿到 `undefined`。
- `discover()` 从原生 slot 的 `inject()` 取重命名、归档和工作区动作回调（旧版的 `renameWorkspace` / `deleteWorkspace` / `settleWorkspaceAction` / `hooks.workspaceActionRequest`）。这不是公开 API（源码里标了 `shortcut:`），DSH 升级后先确认它还能拿到；拿不到必须退回原生列表，不能半残地渲染。`renameWorkspace` 从 0.4 起不是必需项：没有它时保留树视图和删除确认框，只有旧壳提供回调时才托管重命名弹窗。
  - 0.2.2 起内置归档不再是 `sidebar.workspaces.session.menu.item` 的 slot 条目，改为 `ctx.uiWorkspace.archiveSession` + `sidebar.workspaces.session.row.action` 里的悬停按钮。`discover()` 按「row.action → menu.item → `uiWorkspace.archiveSession`」顺序取，并对这两个 slot 都订阅 reconcile。
  - 原生工作区动作请求写 `workspaceActionRequest`，由被覆盖而隐藏的 `WorkspaceBrowser` 消费；树用 `NativeWorkspaceAction` 自己渲染。0.4 起「编辑工作区…」由 `ctx.uiWorkspace.editProject` 和 `shell.overlay` 里的原生弹窗处理，不再发重命名请求，原生 `inject()` 也移除了 `renameWorkspace`；删除仍只发 `delete` 请求，因此没有 `renameWorkspace` 时仍要托管删除确认弹窗。
- 内容搜索优先用 `ctx.sessions.searchStream({ query, archived: showArchived ? 'include' : 'exclude' }, signal)`（DSH 0.4 起）：在隐藏已归档时由 host 端排除，避免归档会话占满首页 20 条上限；逐帧消费 `matches` 批次追加，`done` 帧更新 `hasMore` 并结束加载；`available: false` 表示没有全文索引，不是错误，中途失败保留已合并的本地和部分结果。没有 `searchStream` 的旧壳回退到旧的 `ctx.sessions.search(query, signal)`。
- 弹窗锚点用 `anchor`（元素）或 `anchorPoint`（`{x, y}` 视口坐标）。`getAnchorRect` 在 rc.3 已删除，传了会被静默忽略、弹窗跑到默认位置；右键菜单传光标坐标，行内按钮弹窗传元素。`useAnchoredPosition` 也一起删了。
- 原生共享菜单通过可选的 `ctx.get?.('contextMenus')` 探测（旧壳没有该服务），行用 `useContextMenu().getTriggerProps(...)` 打开，插件动作注册为 contributions；工作区/会话/文件夹分别使用 `workspace`、`session` 和插件自定义 `dsmgr-folder` target。没有共享菜单时保留 `Actions` 菜单兜底。
- 原生行扩展位置（`sidebar.workspaces.session.row.action`、`sidebar.session.row.leading`、`sidebar.session.row.trailing`、`sidebar.session.row.hover`）由原生 `ui-workspace` 声明，树通过 `ctx.slots.entriesOfSlot()` 读取赢家条目并手动绑定 props 渲染；不要尝试用 `slots.register` 重声明这些子 slot（会抛 already declared），也不要依赖只在 root 可用的 `renderSlot`。旧的 `sidebar.workspaces.session.menu.item` 外部条目仍不渲染。
- 客户端 primitives 的 API 会随版本增删且不报错。升级 DSH 后先跑一遍测试和 `ui-regression.test.cjs` 的锚点断言，别等用户报告弹窗位置不对。
- 打开、新建、重命名、归档、恢复、置顶会话一律走原生接口，插件不自己改会话数据。
- 工作区排序走 `ctx.workspaces.insertBefore`（Host 持久化的 registry 顺序），拖拽权限由侧栏 slot 标准 prop `useWorkspaceAccess(workspaceId, 'workspace/insertBefore')` 决定；两者缺失时禁用工作区拖拽。插件不保存第二份工作区顺序。`useWorkspaceAccess` 是 hook，必须在按 workspaceId 挂载的独立组件（`WorkspaceAccess`）里调用，不能放进列表 map，否则工作区增删会改变 Tree 的 hook 顺序。
- 拖动预览用 primitives 的 `ui.useRowDragPreview(className, inheritedProperties)`（DSH 0.3.0 导出，缺失时回退浏览器默认预览），在 Tree 顶部调用一次（hook 顺序固定），start/clear 挂到会话/文件夹/置顶/工作区的 dragstart、dragend 和三个 drop 路径上。工作区排序的落点挂在整组容器（`role="group"`，标题 + 子行）上，按组中线计算前/后；标题行自己的 `dropProps` 只服务会话/文件夹的移入。现有测试按组容器取 `data-drop-target`，改结构时一起更新。

## 约束

- **文件夹只是 UI 元数据**。不改会话格式、DSH 安装目录、工作区成员关系，也不能跨工作区移动。
- **数据存在 host 端，不在 localStorage**。DSH Desktop、DeepSeek Harness 等不同桌面壳各有自己的 localStorage，所以所有键都经 host 路由读写同一个文件。写入带 `previous`，与文件当前值不一致时返回 409 和最新数据，客户端回退并提示。路由只服务 owner peer，并要求 `x-dsh-plugin` 头。
  - 判权用 `webServer.register` 传给 handler 的第三个参数 `peer`：路由不声明 `auth` 时默认 `required`，WebServer 会先经 `webserver/authorize` 做 Host/Origin 围栏和凭据校验，再把 admitted Peer 交给 handler。不要自己 `ctx.get('connection').admit(req)`——那个服务没有注入解析，读 `connection.authentication` 会抛 `cannot get property "connection.authentication" without inject`，旧实现因此每个请求刷一条堆栈日志并静默降级成只查 Host 头。
- **存储格式 `dsh.session-manager.v1` 是兼容边界**。用户已有数据；要改结构就升版本号并写迁移，校验失败时绝不能覆盖旧数据。
- **CSS 全局生效，所有 class 必须用 `dsmgr-` 前缀**。插件样式不做隔离，`dsh-plugin-tool-management` 占用了 `.dsm-*`，曾经因此让文件夹名宽度变成 0、会话点不动（0.1.8–0.1.9）。`ui-regression.test.cjs` 有命名空间测试守着。`data-dsm-key` 是属性不是 class，不受影响。
- 加 `container-type` 或 `@container` 前，想清楚别的插件的 `@container` 规则会不会命中我们的元素。
- 会话点击不经过 `safe()` 的 busy 锁，导航不能被其他异步操作卡住。
- 视觉对齐原生：用主题变量（`--dsw-*`）和原生组件，不硬编码颜色、不强制字重。
- 错误不能静默吞掉：至少 `report()` 到控制台，需要用户知道的用 `setMessage`。

## 发版

只在 `package.json` 改版本号。README 不记版本和变更历史，功能或行为变了才更新对应段落；版本变更写到 `CHANGELOG.md`。

版本号按语义化版本：新增功能升中版本，只修 bug 或做兼容适配升小版本，有不兼容改动才升大版本。

### 分支与 tag

- `main` 是唯一的长期分支和发布线，始终保持可发布。新功能、修复和兼容适配从 `main` 切短命分支（`feature/<slug>`、`fix/<slug>`），合并回 `main` 后再发版；不在功能分支上发版。
- 发版只改 `package.json` 的 `version`，提交标题用 `vX.Y.Z: ...`。发布前先把发布 commit 推送到 `origin/main`。
- 每次 `npm publish` 成功后，在发布 commit 上打 annotated tag `vX.Y.Z`（`v` + `package.json` 的 `version`），再推送到 `origin`。tag 必须指向实际发布的那个 commit；已推送的 tag 不改写、不移动，发错了就发下一个 patch 版本。发布失败不打 tag。
- 历史版本不补 tag，规则从下一个发布版本开始。

### CHANGELOG

- `CHANGELOG.md` 按版本倒序记录面向用户的变更，分 `Added` / `Changed` / `Fixed`，参照 Keep a Changelog，用中文写。
- 发版时把 `Unreleased` 下的内容整理成新的 `## [vX.Y.Z] - YYYY-MM-DD` 小节（日期用发布当天），并在顶部留一个空的 `## [Unreleased]`；标题版本必须与 `package.json` 的 `version` 一致。
- 只写用户能感知的新功能、行为变化和修复；内部重构、测试和文档小改不写。已发布的小节不再改写。
- 发布 commit 要包含 `CHANGELOG.md` 的新版本小节，再按下面的流程推送和打 tag。

包名是 `@yuxhangz/dsh-session-manager`（npm scope `yuxhangz`，GitHub 是 `XinAnzzZ`，两个账号不同是正常的）。下面三个名字必须一致，`build.cjs` 从 `package.json` 读 `name` 生成 loader id，所以只改 `package.json` 就不会漂：

1. `package.json` 的 `name`
2. `cordis.patch.yml` 的 `name:`（同一行的 `id:` 可以是短名）
3. `client.js` 里的 `window.__ModuleLoader__.load({ id })`

发布流程：

```powershell
node build.cjs; node --check client.js; node --check index.js; node --test test/*.test.cjs
npm pack --dry-run   # 确认 9 个文件、client.js 在列
git push origin main # 发布 commit 先推到远端
npm publish          # 需要 2FA，交互式执行
git tag -a vX.Y.Z -m "vX.Y.Z"   # 发布成功后，X.Y.Z 换成 package.json 的 version
git push origin vX.Y.Z
```

- `npm whoami` 报 `E401` 说明 token 失效（npm 收紧 2FA 后旧 token 会批量作废），重新 `npm login`，别以为是被包名占用。`E403` 要求 2FA、`EOTP` 需要用浏览器授权，`--otp` 不被接受。
- 发布后几分钟内 404 是正常的（registry 异步处理）。
- 发布的是包，市场收录是另一回事：`awesome-dsh-plugin` 是人工审核的列表，一次 PR 只加一个 `data/plugins/<owner>__<repo>.yml`，合并后还要等每日索引重建。
