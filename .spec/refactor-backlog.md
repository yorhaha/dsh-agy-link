# 重构待办（临界模块）

`npm run lint:budget` 的上限是 **每文件 600 行**。下面这些模块长期贴着上限：每次新增行为都要靠**删注释**腾出空间，这是职责过多的信号，而不是"还差几行"。

维护规则：
- 新增功能若让任一文件超过上限 → **不要加 ratchet 豁免**，先把一处**无状态职责**抽成独立模块。
- 抽取顺序按"纯函数 → 无状态分支 → 有状态协作"进行，避免一次动多个概念。
- 每次抽取后 `check`/`lint:budget`/`build`/`test` 必须全绿，行为不变（已有测试即回归网）。

## 2026-11-24 扫描（342 模块 / 67,894 行 / 0 环 / 0 方向违规）

| 模块 | 行数（抽取前） | 可抽出的职责 | 状态 |
| --- | --- | --- | --- |
| `src/provider/mapper/event-mapper.ts` | 599 | `formatRunningToolFallback`（纯函数） | **已抽出** → `running-tool-fallback.ts`（575 行） |
| `src/features/subagent/tracker.ts` | 599 | 日志尾部跟随与状态机可分离 | **已抽出** → `transcript-tail.ts`（540 行） |
| `src/features/background/watcher.ts` | 599 | 定时器调度与唤醒判定可分离 | 待办 |
| `src/features/acp/pool.ts` | 599 | 驱逐策略（`shouldEvict` 一族）可独立 | 待办 |
| `src/features/acp/client.ts` | 599 | JSON-RPC 帧收发可独立 | 待办 |
| `src/client/sections/AccountsPanel.ts` | 599 | 配额条 / 模型子列表渲染可分离 | 待办 |
| `src/host/adapter.ts` | 598 | 绑定（binding）读写可独立 | 待办 |
| `src/domain/credentials/slot.ts` | 598 | 平台差异分支可独立 | 待办 |

**为什么记下来而不是一次全抽**：这几处分别属于 ACP、凭证、宿主调度三条高风险链路；一次性大改会让回归范围失控。按上表逐个推进，每次只动一个概念。

## 2026-11-25 增量（区间修复顺带抽取）

- `adapter` 的一次性告警门 → `src/provider/warn-once.ts`；steer/lifecycle 判定（`promptIdentity` / `hasNewHumanTask`）→ `src/provider/prompt-identity.ts`（#205）。
- ACP 首事件门限与单行格式化 → `src/features/acp/turn-format.ts`；编排器设置落盘与空闲进程回收策略 → `src/features/acp/orchestrator-prep.ts`（#204）。
- `go-keyring` 信封 → `src/common/go-keyring.ts`（`domain/` 不再 import `runtime/`）；`settings.json` 原子合并 → `src/runtime/agy/settings-sync.ts`（#203/#204）。
- 结果：`adapter` 599、`run-attempt` 597、`prompt-text` 597、`pool` 598（均 < 600，无 ratchet）。

## 重复实现（比体积更该处理）

- **`delay(ms[, signal])` 收敛完成**：18 处纯 `new Promise(setTimeout)` 已统一到 `src/common/async.ts` 的 `delay(ms)`（含 `quota/sweep` 的本地 `sleep`、`subagent` 两条 JSONL tail 的重复读取循环 → `transcript-tail.ts`）。检查确认这些调用点全部不接受 `AbortSignal`；唯一带取消语义的 `abortableDelay` 仍留在 `src/provider/attempt.ts`，因为它需要 provider 专属的 `LlmError` 文案——不要把它折叠进 common。
  - 语义约定：`delay(ms)` 与原始 `setTimeout` 一致，`ms <= 0` 仍让出一个宏任务；同步重试等待（`domain/credentials/backup.ts` 的 `sleepMs`）不属于 Promise 睡眠，保持原样。
  - 优先级：已完成。

## 2026-12-01 dead code 清理（−约 1.9k 行）

- **死声明**：27 处「零导入 + 零本地引用」的导出被删除（`shouldRecoverResult`、`createPoolQuotaHooks`/`poolQuotaHopsFor`、`extractLiveRunProgress`、`agyConfigHome`、`deleteWindowsCredentialRaw`、`invalidateProxyCache`、`awaitAuthEmail`、`holdInstalledIdentity`、`updateCredentialBackup`/`withCredentialFileLock`、`accountHasQuotaBench`、`hasModelCooldown`、`SKIP_THOUGHT_SIGNATURE`、`JsonRpcRequest/Notification`、`RawReq`、`FullArgsResolver`、`AGY_SINGLE_MESSAGE_MAX_BYTES` 等）。判定口径：不是「没人 import」就算死，而是**导入链 resolve 之后仍无消费者且本文件不再引用**；barrel（`features/acp/index.ts`、`host/credential-backup.ts`、`domain/quota/buckets.ts`）的转发同步收窄。
- **未使用 import / 局部变量**：src 45 处 + test 40 处清零，并把 `noUnusedLocals: true` 写进 `tsconfig.json` 作为 ratchet（`npm run check` 从此会拦住新的死代码）。
- **重复实现**：卡片外壳（row / 折叠 / 右键 inspect / body 包裹）从 `mirror-view.ts` 与 `run-code-view.ts` 收敛到 `src/client/toolview/card-shell.ts`；`translate-context.ts` 不再自建 `require('react')` 与 `win`，统一走 `client/react.ts`、`client/api.ts`；`images.ts` 去掉与 scanner 重复的滚动门控副本。
- **工具链**：`scripts/fast-test.mjs` 的映射表剔除已删除的模块/测试（btw、warmup、translation、ecosystem、tsl-command、catalog-rows）；`scripts/smoke-translate.ts` 因 `src/host/translate.ts` 早已删除而成为坏文件，直接移除；`scripts/verify-credential-store.mts` 的 `parseCredentialDoc` 导入修到 `domain/credentials/docs.ts`。
- **测试**：删掉只为已删私有方法存在的那条用例（同行为由 `host-branches.test.ts` 覆盖）、`fix-review.test.ts` 里被 `mapper.test.ts` 更强版本覆盖的重复 round-trip 用例，以及 10 个测试内死 helper。
- 结果：`check` / `lint:arch` / `lint:budget` / `lint:coupling` / `build` / 全量 1551 用例全绿。
- **留待后续**：约 200 个「只在本文件内使用」的 `export` 可去掉 export 关键字进一步收窄模块表面（一次性大 diff，建议单独 PR）。

## 2026-12-02 dead code 与文档漂移清理（代码 −107 行、61 处死转发）

- **死转发（61 处）**：17 个 barrel（`host/credential-slot|mapper|mirror-tool|models|pool|quota|quota-cli-deps|recording|runner|adapter`、`client/images|locales|mermaid`、`domain/quota/buckets|tier`、`features/acp/index`、`transport/http/router`、`features/quota/http`）里「零导入 + 本文件不再引用」的 `export … from` 全部删除。判定口径升级：静态 import 之外还要覆盖 `await import()` 与 `import * as ns`（单测通过动态导入取内部符号，旧口径会把它们误判成死转发）。
- **重复实现**：`cleanString` / `parseInnerArgs` / `cleanResultText` 在 `client/toolview/args.ts` 与 `provider/mirror/args.ts` 逐字节重复——卡片渲染与镜像执行器必须用同一套拆包规则，收敛到 `src/common/tool-args.ts`（两侧各自保留语义不同的 `pick`/`resultText`）。函数体克隆扫描（去掉分号/空白后比较）现在 0 组重复。
- **死配置 / 死分支**：
  - `digestMaxChars` 从未被读取（摘要一律用 `contextTransferMaxChars`），从 `PluginConfig`、`defaultConfig()`、解析层、文档与两条用例里移除。
  - `/agy config quota-poll` 从未进过 `COMMAND_REGISTRY`，`handleConfig` 里那段永远不可达；删除并把文档/注释指向唯一活路（设置路由）。
  - `setPlanTierOverride` 随号池调度一起失去调用方（只剩用例在建它），删除 setter，保留 `resolveAccountPlanTier` 对旧 `pool.json` 里 pin 的读取。
- **冗余测试**：`test/plan-override.test.ts` 只留仍在生效的「pin 压过推断」用例；`mermaid` / `fix-review` / `mirror-tool` / `quota` 四条用例改从**拥有实现的模块**动态导入，不再依赖 barrel 转发。
- **漂移文档**：日期快照 `2026-08-18-…综合设计spec.md` 移出唯一事实源目录（→ `docs/archive/SPEC-v1-2026-08-18.md`）；`.spec` 里「账号池轮换 / 粘性指针 / 切号 / `poolQuotaHops` / `TranslationService` / `/agy plan|pool|config` / `src/runtime/agy/auto-updater.ts`」等已被单账号改造删除的概念逐条改写；`ARCHITECTURE.md` 的 `pool` 路由改 `account`、`runAttempt` 改 `runAgyAttempt`；`README.en.md` 的多账号快速上手与轮换描述改成单账号。
- **防回归**：`test/config-docs-sync.test.ts` 新增两条断言——文档列出的 `DSH_AGY_*` 必须被 `config.ts` 读取，`config.ts` 读取的必须出现在文档里（旧的 `DSH_AGY_REAP_ORPHAN_MCP` 正是这样漂移的）；离线 roster 与 `DEFAULT_FALLBACK_MODELS` 对齐。已用伪行反向验证会红。
- **留待后续**：约 350 个「只在本文件内使用」的 `export` 仍可去关键字收窄；`FailoverBudget` 的多账号预算（`enabledAccounts()-1`）在单账号下恒为 0，可整块移除，但会牵动失败分类用例，建议单独 PR。
