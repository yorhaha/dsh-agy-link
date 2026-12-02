# 领域模型与术语（Ubiquitous Language）

本文件定义 `dsh-agy-link` 的**统一语言**：同一个概念在 host / domain / provider / client 里必须叫同一个名字。改动调度、配额、UI 之前先对齐这里；其余维度文档只补充该领域的规则，不重复定义。

## 1. 实体

| 概念 | 定义 | 代码锚点 |
| --- | --- | --- |
| **Account（账号）** | 本机驱动的**唯一** Antigravity 登录身份（系统 `agy` 登录态）。历史 `pool.json` 若含多个账号，加载时收敛为 `primaryAccountId` 指向的那一个。 | `ManagedAccount`（`common/pool-types.ts`）、`getPrimaryAccount()` |
| **Account Pool（账号池）** | 主账号的状态容器：`account` 行 + 每族冷却/配额快照，持久化在 `pool.json`。不再有轮换、每族 active 指针或优先级排序。 | `AccountPoolManager`（`host/pool.ts`） |
| **Credential Slot（凭据槽）** | 同一时刻只允许一个 agy 进程占用的系统凭据/钥匙串资源；跨会话串行化。 | `acquireSlotLease` / `credentialSlotMutex` |
| **Session Binding（会话绑定）** | DSH 会话 ↔ agy conversation 的映射，决定 `session/resume` 还是重建。 | `SessionStore`、`binding.conversationId` |
| **Run / Attempt** | 一次 DSH 模型调用对应的一次 agy 运行；ACP 与 CLI 是两种 transport。 | `AttemptInput`、`runAcpAttempt`、`runAgyAttempt` |
| **Aux Call（辅助调用）** | 标题/压缩等非用户主对话调用，使用中立工作区以稳定缓存。 | `auxNeutralWorkspace`、`call-context.ts` |

## 2. 配额与可用性（本项目的核心模型）

| 概念 | 定义 | 代码锚点 |
| --- | --- | --- |
| **Model Family（配额族）** | 账号级配额组：`google` / `argon` / `anthropic` / `openai`。存在独立 `quotas.argon` 或 `google.description` 未列名 Argon 时二者账本独立（缺行=未知，绝不借用 Gemini 数字）；当且仅当 `argonSharesGoogleGroup(acc)` 为真（无 `quotas.argon` 且 `quotas.google.description` 显式列名 Argon，如 `agy 1.5.15+` 付费共享组）时，`google` ↔ `argon` 共享同一物理配额桶与冷却。 | `ModelFamily`、`effectiveFamilyQuota()`、`argonSharesGoogleGroup()` |
| **Model Bucket（模型桶）** | 族内的 per-model 配额桶，例如图片模型 `gemini-3.1-flash-image`。Google 本来就按 model 计量，family 只是聚合。 | `FamilyQuotaInfo.models[]` |
| **Quota Snapshot（配额快照）** | 某族某时刻的 `remainingFraction` / `weeklyFraction` / reset / `models[]` / `updatedAt`。 | `FamilyQuotaInfo` |
| **Family Cooldown（族级冷却）** | 账号级硬拒绝（如 `Individual quota reached`）导致**整个族**暂不可用。 | `cooldowns[family]` |
| **Model Cooldown（模型级暂停）** | 单个桶的 429（如 `on this model`、`generate_image`）只暂停**该模型**，族与其他模型照常。 | `modelCooldowns[baseSlug]`、`recordModelFailure` |
| **Quota Bench（主动让路）** | 剩余量过低时**主动**不派发该族请求：5h ≤10% 或周 ≤5%，到 reset 自动恢复；可被用户「清除冷却」覆盖。 | `LOW_QUOTA_5H`、`isQuotaBenched` |
| **Eligibility（资格）** | 主账号能否服务「某族 + 某模型」：`disabled` / `auth` / `model-unsupported` / `cooldown` / `model-cooldown` / `quota`。 | `explainIneligibility()` |
| **Quota Model（第二配额维度）** | 生图请求同时受「驱动聊天模型」与「图片模型桶」约束；`quotaModel` 就是后者。 | `quotaModel`、`isModelQuotaClear()` |
| **Session Binding（会话绑定）** | 某个 DSH 会话已落到主账号并记住其 agy conversation；仍可用时继续复用。`stickyAccount()` 现在只回答「主账号此刻还能不能服务该族/模型」，会话键不再参与选择；不可用时按失败分类等待重置或报错，**没有下一个账号可换**。 | `stickyAccount()` |
| **Retry Budget（重试预算）** | 一次请求内允许的重试次数（网络类），由 `providerRetryPolicyFor()` 依账号容量算出。 | `providerRetryPolicyFor()`、`retry-policy.ts` |
| **Failover（失败接管）** | 冷却/暂停当前模型族并等待可重置的配额；没有跨账号切换。`TOS_VIOLATION` 是终态，永不重试。 | `quota-failover.ts`、`poolResetWaitMs` |

### 调度不变量（任何改动都不得破坏）

1. **族冷却 ⇒ 全族不可用；模型冷却 ⇒ 仅该模型不可用。** 模型级 429 禁止写族冷却。
2. **生图失败不得打断文本**：图片桶耗尽只影响图片，不能冷却聊天族或终止并行的文本回合。
3. **Argon 与 Gemini 账本规则**：当账号存在独立 `quotas.argon` 或 `google.description` 未列名 Argon 时，二者账本/冷却完全独立（缺行是「未知」，绝不借用）；当且仅当 `argonSharesGoogleGroup(acc)` 为真（`agy 1.5.15+` 折叠共享组）时，`google` ↔ `argon` 双向共享配额门控、冷却（`effectiveFamilyCooldown`）与倒计时（`sharedArgonPeerFamily`），确保 Orchestrator (Argon) 规划、执行与内部子代理在同一账本上被一起冷却。
4. **`TOS_VIOLATION` 永不重试**，避免连坐封号。
5. **无可用账号时必须显式报错**，严禁 `account = undefined`，更不得回落到别的登录身份。
6. **启动迁移**清掉历史遗留的「模型级 429 写出的族冷却」。
7. **用户「清除冷却」** = 清该族冷却 + 该账号全部模型桶（`quotaGateClearedAt` 仅用于主动让路）。
8. **同账号并行**：`parallelSameAccount`（默认开）让并发会话在凭据槽已持有该账号时走快路径直接开跑；关掉后同一时刻只允许 1 个 agy 进程。
9. **配额耗尽先等重置**：唯一账号被烧空时，`selectSessionAccount()` 最多等 `poolResetWaitMs`（默认 15 分钟）等下一次重置，等待期间向会话流式提示；超出上限或辅助调用则立即以真实状态失败。

## 3. 传输与上下文

| 概念 | 定义 | 代码锚点 |
| --- | --- | --- |
| **Transport** | `acp`（默认，常驻 JSON-RPC）与 `cli`（`agy -p`，一次性）。 | `cfg.transport`、`AgyTransportMode` |
| **Single-turn CLI fallback** | 仅当 ACP 在**流式开始前**失败或零产出时，本回合改走 CLI；AUTH/身份失败**不回退**。 | `retryOnCli`、`settleEarlyFailure` |
| **Session-cumulative usage** | ACP `session/prompt` 的 usage 是会话累计；per-call 值在 `transcript.jsonl`。 | `transcript-usage.ts` |
| **Cache Bucket** | 按本地日聚合的缓存命中/上下文统计。 | `cacheMetrics`、`cacheStats` |

## 4. 能力域

| 能力 | 入口 | 说明 |
| --- | --- | --- |
| 文本/工具 | `AgyAdapter` | 文件、命令、搜索、浏览器、子代理等由 agy 内部工具执行并镜像为 `agy_tool` 卡片 |
| 子代理/后台 | `SubagentTracker`、`backgroundWakeup` | transcript tail、看门狗保活 |
| 账号管理 | `/agy auth`、`/plugins/agy-link/account/*`、账号面板 | 登录、别名、代理、配额同步、清除冷却 |

## 5. 概念 → UI

| UI 元素 | 展示的概念 |
| --- | --- |
| 账号卡片「冷却中」 | `isFamilyCooling()` = 族冷却 ∪ 主动让路 |
| 账号卡片「单模型暂停: … → HH:MM」 | `modelCooldowns`（图片桶等） |
| 族条下的「图片额度」行 | `quotas[family].models[]` 中 image 桶的剩余与 reset |
| 「清除冷却」 | 族冷却 + 模型桶 + 主动让路覆盖 |

## 6. 文档索引

- 风控与配额规则：[quota-and-risk-control.md](quota-and-risk-control.md)
- 凭据生命周期：[credential-lifecycle.md](credential-lifecycle.md)
- 其余维度见 [README.md](README.md)
