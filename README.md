# 虚拟社交空间（virtual-social-space）

一个 C 日系手账风格的虚拟社交应用：浏览虚拟角色的朋友圈动态、通过堆叠卡片添加好友、与角色聊天，带独立设置页。

核心规则：

- 首次打开自动生成 5 位好友，好友数量无上限。
- 添加好友走「添加好友」卡牌堆叠：后台预生成并缓存 20 张卡片，可同时申请多人；约 5% 的申请会延迟拒绝，拒绝不生成人物数据。
- 新好友与用户是陌生人关系，不虚构既往交情；熟悉度只来自真实聊天记录。
- 角色住址使用真实城市，默认国内城市；设置里可开启「国外好友」。
- 每个角色有完整设定与聊天记忆（存于数据库的 profile/memory 字段与 messages 表），内部设定不在界面展示。

## 目录结构

- `client/` — React 19 前端（`src/App.tsx` 为主界面，`src/theme.css` 为手账风样式，`src/api.ts` 为类型化 RPC 客户端）。
- `server/src/actions.ts` — 全部服务端动作（生成人物、卡池、好友申请、聊天、朋友圈、设置、数据导出/重置等）。
- `server/src/schema.ts` — Drizzle 数据表定义（settings、characters、cards、applications、moments、comments、messages）。
- `drizzle/` — 数据库迁移 SQL（0001–0007）。
- `package.json` / `space.json` — 依赖与 Muse Space 元数据。

## 运行时依赖（重要）

本应用原本运行在 Muse Space 运行时中，**强依赖该运行时**，脱离后不能直接 `bun install && bun run build` 跑起来。具体依赖如下：

| 依赖 | 用途 | 脱离空间后的替代方案 |
| --- | --- | --- |
| `@hatch/space-sdk`（`package.json` 中为本地文件依赖 `file:/opt/hatch/...`，不在公开 npm 上） | `defineAction`/`z`/`Ctx` 服务端框架、客户端 `createActionClient`/`spaceQueryClient`、客户端构建（`client/build.mjs` 的 `buildClient`） | 自行实现一层 RPC：可用 Hono/Express + tRPC 或普通 REST，把 `defineAction` 换成路由处理函数，客户端 `api.ts` 换成 fetch 封装；构建换 Vite 等常规工具 |
| `ctx.inference.complete` | AI 文本生成：人物设定、朋友圈、聊天回复、评论、记忆摘要 | 接入任意 LLM API（如 OpenAI/Anthropic 兼容接口），按现有 prompt 与 zod schema 做结构化输出 |
| `ctx.tool.generate_media` | AI 生活照/头像/朋友圈配图/聊天图片生成 | 接入文生图 API；人物形象一致性靠在 prompt 中逐字复用锁定的 appearance 描述 |
| `ctx.agent.spawnTask` | 聊天短视频生成：派生后台任务生成视频，再通过带单次 token 的回调动作回填消息 | 接入文生视频 API + 任务队列，回调鉴权可沿用单次 token 方案 |
| `ctx.blobs`（put/getUrl/delete） | 生成图片/视频与用户上传媒体的存储 | 对象存储（S3/OSS/COS 等）或本地文件存储，保存 key 与 URL |
| `ctx.db` | 空间托管的 SQLite 数据库（Drizzle ORM 访问） | 自备 SQLite/libSQL/Postgres，执行 `drizzle/` 迁移建表；schema 为 sqlite 方言，换 Postgres 需改方言 |
| `ctx.viewer.isOwner` | 区分空间主人与协作者：`exportData`、`clearArchive`、`repairStrangerRelations`、`resetAll` 仅主人可用 | 自备登录/鉴权，把「主人」映射为管理员角色 |
| `ctx.invalidateQueries` | 通知客户端刷新数据 | React Query 的 `queryClient.invalidateQueries`，或 WebSocket/SSE 推送 |
| `lucide-react`（npm 公开版本 `^0.5.0`） | 图标库 | 无需替换，正常安装即可 |

脱离空间环境后仍然可直接复用的部分：全部界面与交互代码（`client/src/App.tsx`、`theme.css`）、数据表结构与迁移、人物生成 prompt 与业务规则（卡池、申请概率、陌生人关系约束、记忆组装逻辑）。需要替换的是上表中的运行时能力层。

## 构建（在 Muse Space 环境内）

```bash
bun install
bun run build        # build:server + build:client
bun run typecheck
```

在普通环境中，请先按上表替换 `@hatch/space-sdk` 的本地文件依赖，并为 `ctx.*` 能力提供实现，再行构建。

## 数据与隐私

源码包不包含任何密钥、账号数据、本地数据库或真实用户数据；数据库初始为空，首次打开时才生成虚拟角色。所有角色均为运行时 AI 生成的虚构人物。聊天视频回调 token 为运行时随机生成、单次使用，不写死在源码中。

## 更新日志

### v0.2.0（2026-12-23）

- 陌生人关系修复与假交情清理：新好友不再虚构既往交情，旧数据可一键修复。
- 点聊天头像进入好友主页；滚动条隐藏并加渐变遮罩，聊天区保留细滚动条；打开聊天未读角标清零。
- 协作者权限修复：数据导出、归档清理、关系修复、全部重置等数据管理动作仅 owner 可用。
- 图片全屏预览：左右切换、真实缩放、关闭时定位当前图片。
- 聊天可发图片/视频：角色真生成媒体，用户可上传，无文字占位。
- 加好友卡片胶带不遮挡照片；卡片「不喜欢」删卡归档并在后台补卡。
- 朋友圈评论异步化，带回复提示。
- 聊天打字风格画像与逐条发送；非回合制连发；聊天气泡换行修复。
- 应用开着时好友陆续发新动态；好友申请小纸条默认折叠 3 条；朋友圈进入误跳定位修复。
- 注：视频朋友圈暂不做（生成额度原因），聊天视频保留。

### v0.1.0（2026-12-23）

- 首个公开版本：朋友圈、卡牌堆叠添加好友、聊天、设置页，C 日系手账风。
