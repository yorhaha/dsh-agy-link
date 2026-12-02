# 客户端可见性与渲染契约

> 本维度回答：**哪些 UI 元素可以隐藏、开关怎么从宿主传到渲染点、缺省语义是什么、窄屏如何降级**，
> 以及客户端渲染必须遵守的几条契约。

## 会话头状态徽标（已移除，2026-12-01）

`conversation.session.header.actions` 曾挂一个 AGY 状态徽标：显示本会话模型家族对应的账号、该家族
自己的配额百分比，点击弹出 Antigravity 控制台弹窗。整个功能已删除，连带移除：

- **配置面**：`showHeaderBadge`、`DSH_AGY_SHOW_HEADER_BADGE`、`/config` 白名单项、`/status` 的同名字段、
  `isUiVisible()`，以及设置面板「功能与界面 → 界面显示」那张卡片。
- **渲染面**：`sections/SessionStatus.ts`、`sections/VisibilityRows.ts`、`ui/Modal.ts`（含
  `agyModalStore` / `modalHostManager` / 弹窗宿主）、`session-view.ts` 客户端 hook、`.agy-modal-*`
  与 `.agy-session-status-*` 的 CSS（含 680px 窄屏规则）。
- **文案**：四语言的 `config.showHeaderBadge*`、`header.badgeTitle`、`header.badgeLoading`、
  `header.subagents`、`header.model`、`header.quotaStale`、`header.familyNoAccount`、`console.title`、
  `section.uiDisplay`、`account.predictedInUse`。

头部槽位仍然注册（id `agy-link-subagents`），现在只渲染子代理计数控件——那是另一项功能，见下文
「子代理可见性」。控制台入口不受影响：左侧边栏 `sidebar.panellist`（id `agy-link`）打开整页控制台，
原生设置里也有 Antigravity 区块；`GET /plugins/agy-link/session-view` 保留为只读的按会话账号/配额读数。

要重新引入一个会话头元素时的约束（与旧实现相同的单向数据流，别再出现第二份状态）：

```
设置面板 setCfg(key, value)
  → POST /plugins/agy-link/config（白名单校验）
  → runtime-overrides.json / resolveConfig
  → GET /plugins/agy-link/status（每 3s 轮询，字段直出）
  → useAgyStatus() 共享快照（statusCache）
  → 组件按字段决定渲染
```

- 配置定义：`src/common/types/config.ts`（类型 + 默认值），`src/common/config.ts`（各层读取 + 环境变量）。
- HTTP 面：`src/transport/http/routes/config.ts` 白名单 + `status.ts` 直出。
- 运行时切换无需刷新页面：状态轮询推送新快照，已挂载组件重渲染。

## 控制台视觉契约（2026-12-02 重设计）

侧栏整页（`sidebar.panellist` → `main`）与插件详情页卡片复用**同一套组件**，所以样式分层必须只有一套：

```
console-tokens.ts   --agy-* 语义令牌，每个值都是宿主 --dsw-alias-*（明暗由宿主切换）
global-css.ts       原语（.agy-btn/.agy-switch/.agy-check/.agy-seg/.agy-field/.agy-row/.agy-note/
                    .agy-bar/.agy-fam/.agy-acct/.agy-model…）＋ 680px 窄屏规则
popover-css.ts      会话顶栏浮层（.agy-popover/.agy-sub-*），插件唯一允许投影子的地方
console-app-css.ts  页面外壳（.agy2-top/.agy2-nav/.agy2-surface/.agy2-page/.agy2-section/.agy2-inline…）
```

契约要点（改动前先读，改完用测试兜住）：

- **只用令牌配色。** 组件里不得出现裸 hex（开关圆点是唯一例外）；令牌必须先在 `console-tokens.ts` 声明。`test/client-account-card-style.test.ts` 同时校验「用了必声明」与「声明值来自 `--dsw-`」。
- **一套结构。** 分区标题（11.5px 三级色）+ `.agy-rows` 细线行 + 控件在右。不允许卡片套卡片、不允许左色条、不允许给每张卡片加阴影（阴影只留给浮层：`.agy-popover`）。圆角只有两级：控件 6px、容器 10px。
- **控件即状态。** 布尔用 `.agy-switch`（`role="switch"` + `aria-checked`），多选用 `.agy-check`（`role="checkbox"`），枚举策略用原生下拉，少量短枚举用 `.agy-seg`。不要再出现「开启/关闭」药丸对或需要额外文字说明当前值的行。
- **文案上限。** 行说明保留一句（完整句子进 `title`）；页面副标题、分区导语、chips 提示段落这类「辅助说明」不写——布局本身要说清。新增键必须四语言齐全（`en` 不含中日韩字符）。
- **账号块顺序固定**：身份（圆点/名称/套餐/停用标签）→ 问题说明（最多两条：鉴权 + 配额刷新）→ 每个可用家族一行（5 小时 / 周 + 重置倒计时 + 冷却与清除）→ 模型明细折叠。可用家族**不再折叠**，因为「正在冷却的家族」正是用户要找的信息。
- **动作不依赖 hover。** 图标按钮带 `aria-label`，读屏器与检查 DOM 的 agent 与鼠标看到的是同一组动作。

调色与观感的验证方式是像素而不是代码：`npm run preview:console -- <dir>`（即 `scripts/preview-console.mts`）用真实组件（SSR + jsdom 点击）＋宿主令牌渲染独立 HTML，覆盖三个标签、明/暗、1440/430px 与连接面板/展开明细/空账号等状态。

## 窄屏降级（渐进增强，不是开关）

两条机制并存，缺一不可：

- **按测量宽度重排页面外壳。** `ConsolePage` 测量自身宽度并在 `.agy2-root` 上写 `data-narrow`（阈值 640px），因为主列可能远窄于视口（开侧栏、分栏、手机）。`console-app-css.ts` 用 `.agy2-root[data-narrow="true"]` 收紧顶栏、标签条与内容边距。
- **按视口重排共享原语。** 插件详情页卡片没有可测量的页面外壳，所以行、分段控件、输入框、配额列、账号块的 680px 规则放在 `global-css.ts` 的 `@media (max-width: 680px)`，且**不能**依赖 `.agy2-root` 祖先。配额行在窄屏改成三行网格：标签＋百分比＋重置在上，进度槽独占一行。

## 文件链接必须在右侧边栏预览而不是系统程序（issue #141）

`openInRightSidebar()` 只在「宿主确实注册了文档预览标签」时才走侧边栏，否则回退系统程序。这个判断必须按 DSH 的真实契约做：

- `sidebarRightTabs.get()` 以标签 **kind**（`'text'`）为键，**不是**类型 id；用 `@deepseek-ai/dsh-client-ui-sidebar-documentpreview` 去 `get()` 永远是 `undefined`，于是所有点击都落到系统程序。
- 正确顺序：先在 `entries()` 里按 `id` 查；没有 `entries()` 时回退 `get('text')`，**并核对其返回的 `id`**，避免把别的 text 标签当成预览。
- `normalizeLocalPath()` 必须**先**拆掉 `?#` 后缀再 `decodeURIComponent`（否则名字里的 `%3F` 会被当作查询串），解码失败保留原值；随后统一 `\` → `/`。否则被编码的 href 与会话 cwd 对不上，地址还会被二次编码。
- 客户端测试的 mock 必须模拟真实契约（`get(kind)` + `entries()` 带 id）。用 id 键 mock `get()` 会让这段 bug 通过 CI。
- 锚点：`test/issue141-sidebar-preview.test.ts`、`test/client-dom.test.ts`。

## 客户端文案必须走 locale，注入文本尤其（issue #153）

插件的客户端模块（decision chips、toolview、mermaid、compaction、lightbox、账号面板…）面向用户的所有文案都必须来自 `locale` 服务，**不得硬编码**。

- 最严重的一类不是标题而是**写进用户输入框的文本**：决策芯片点击后会把选中项插入 composer，硬编码中文会让英文宿主把中文前缀当作**用户自己写的 prompt** 发给模型。
- 形态：模块级 `activeTranslate`（`install*` 时由 `ctx.locale.bind(NS)` 注入），并提供英文兜底，使无 locale 服务的宿主（SSR/测试）仍可用。
- 新增键必须四个语言齐全（`en`/`zh`/`es`/`ptBR`），英文值不得含中日韩字符。
- 测试要锁两件事：源码里不再出现该文案的字面量；四个 locale 都定义了对应键。
- **统一入口**：`src/client/i18n-bridge.ts` 的 `translateOr(key, englishFallback, params)`。客户端 DOM 增强器（图片 chip、灯箱、mermaid、压缩卡片、问题卡片、决策芯片）不是 React 组件，多数没有自己的 `ctx`，全部读 `index.ts` 里一次性 `bindTranslator(ctx)` 建立的绑定；没有绑定（SSR/测试）时输出英文兜底，**绝不输出裸 key**。
- **不要翻译用于「识别」的文本**：例如 mermaid 里 `代码块` 是 DSH 的占位 banner 文案，用来判断 banner 是否携带真实语言标签；翻译它等于破坏检测逻辑。
- **不要用 `document.documentElement.lang` 代替 locale 绑定**：那是 DSH 页面语言，与插件 locale 可能不一致。
- 锚点：`test/issue153-decision-locale.test.ts`、`test/issue153-client-locale.test.ts`（源码无中文字面量 + 四语言键齐全 + 兜底语义）、`test/client-dom.test.ts`（插入 payload 已本地化）。

## 子代理可见性：顶栏下拉，复用 job 面板的「外观」而非 job 账本（2026-11-23）

agy 的协同专员（`Builder N`、`Concept Artist` 等）此前只能作为滚动中的思考行出现。现在在会话顶栏提供一个紧凑计数控件，展开即见**运行中**的子代理：角色 · 类型、当前动作、已运行时长。已结束的不出现——agy 的描述文件永久保留，历史分区会变成一块常驻的噪音。

- **数据源**：`SubagentTracker.snapshot()`（读 agy 会话目录 `.system_generated/subagents/*.json`）→ `features/subagent/live.ts` 按 DSH session 注册 → `/status.subagents` → 顶栏按注入的 `sessionId` 只显示本会话。
- **为什么不注册成 DSH job**（虽然 `dsh-client-ui-jobs` 本来就是这么显示子代理的）：
  1. `dsh-jobs-local` 的 `maxConcurrentJobsPerOwner` 默认 **10**，且 **bash 后台任务与它共用**该额度；agy 一次可并发 10 个子代理（2026-11-23 实测），注册必然 `JOB_LIMIT_REACHED`。
  2. 每个 owned job 结算会向「该会话的 agent」发 `background job <id> (<kind>: <label>) finished …` —— 这里 agent 就是 agy，会给它注入一条它没发起过的通知，并按 `user/message` 记进会话。
  3. 换成 unowned 虽无通知，但所有会话共享可见、任何会话可停止，反而更糟。
- **结论**：复用 DSH 的**视觉与交互**（计数控件 + 分区 + 耗时），不复用 job 注册通道 → 零通知、零聊天气泡、无 10 个上限、按会话精确。
- 锚点：`test/subagent-panel.test.ts`（分组、耗时格式、分区/折叠/空态渲染）、`test/subagent-live.test.ts`（按会话注册与聚合）。
