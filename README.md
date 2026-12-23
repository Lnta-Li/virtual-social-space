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
- `drizzle/` — 数据库迁移 SQL。
- `package.json` / `space.json` — 依赖与 Muse Space 元数据。

## 运行时依赖（重要）

本应用原本运行在 Muse Space 运行时中，**强依赖该运行时**，脱离后不能直接 `bun install && bun run build` 跑起来。具体依赖如下：

| 依赖 | 用途 | 脱离空间后的替代方案 |
| --- | --- | --- |
| `@hatch/space-sdk`（`package.json` 中为本地文件依赖 `file:/opt/hatch/...`，不在公开 npm 上） | `defineAction`/`z`/`Ctx` 服务端框架、客户端 `createActionClient`/`spaceQueryClient`、客户端构建（`client/build.mjs` 的 `buildClient`） | 自行实现一层 RPC：可用 Hono/Express + tRPC 或普通 REST，把 `defineAction` 换成路由处理函数，客户端 `api.ts` 换成 fetch 封装；构建换 Vite 等常规工具 |
| `ctx.inference.complete` | AI 文本生成：人物设定、朋友圈、聊天回复、评论、记忆摘要 | 接入任意 LLM API（如 OpenAI/Anthropic 兼容接口），按现有 prompt 与 zod schema 做结构化输出 |
| `ctx.tool.generate_media` | AI 生活照/头像/朋友圈配图生成 | 接入文生图 API；人物形象一致性靠在 prompt 中逐字复用锁定的 appearance 描述 |
| `ctx.blobs` | 生成图片的存储与删除（`photoBlobKey`/`avatarBlobKey`） | 对象存储（S3/OSS/COS 等）或本地文件存储，保存 key 与 URL |
| `ctx.db` | 空间托管的 SQLite 数据库（Drizzle ORM 访问） | 自备 SQLite/libSQL/Postgres，执行 `drizzle/` 迁移建表；schema 为 sqlite 方言，换 Postgres 需改方言 |
| `ctx.viewer.isOwner` | 区分空间主人与协作者：`exportData`、`clearArchive`、`repairStrangerRelations`、`resetAll` 仅主人可用 | 自备登录/鉴权，把「主人」映射为管理员角色 |
| `ctx.invalidateQueries` | 通知客户端刷新数据 | React Query 的 `queryClient.invalidateQueries`，或 WebSocket/SSE 推送 |
| `lucide-react`（原为本机路径 tgz 依赖，发布时已改为 npm 公开版本范围） | 图标库 | 改为 npm 公开版本，如 `"lucide-react": "^0.5"` 一类常规版本号后重新安装 |

脱离空间环境后仍然可直接复用的部分：全部界面与交互代码（`client/src/App.tsx`、`theme.css`）、数据表结构与迁移、人物生成 prompt 与业务规则（卡池、申请概率、陌生人关系约束、记忆组装逻辑）。需要替换的是上表中的运行时能力层。

## 构建（在 Muse Space 环境内）

```bash
bun install
bun run build        # build:server + build:client
bun run typecheck
```

在普通环境中，请先按上表替换 `@hatch/space-sdk` 与 `lucide-react` 的本地文件依赖，并为 `ctx.*` 能力提供实现，再行构建。

## 数据与隐私

源码包不包含任何密钥、账号数据、本地数据库或真实用户数据；数据库初始为空，首次打开时才生成虚拟角色。所有角色均为运行时 AI 生成的虚构人物。

## 版本说明

源码时点：2026-12-23。包含协作者权限修复：`exportData`、`clearArchive`、`repairStrangerRelations`、`resetAll` 已改为仅空间主人（owner）可执行。
