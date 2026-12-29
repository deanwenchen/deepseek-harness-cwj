# DeepSeek Harness (DSH) 自动化代码审查平台架构设计备忘

> 整理日期：2026-12-28
> 适用范围：C#（ASP.NET Core / `Leo.Core` / `LeoPower`）+ 自建 GitLab CE 8.3.4 + DeepSeek Harness (DSH)
> 文档定位：底层服务架构前期研讨总结，用于后续与负责人对齐边界及落地实施。

---

## 一、 项目背景与现实前提

### 1. 现有技术与基建现状
- **主力技术栈**：C# / .NET（ASP.NET Core 10.0，`Leo.Core` / `LeoPower` 自研数据访问框架）。
- **代码托管平台**：公司自建 **GitLab Community Edition 8.3.4**（`5916670`）。
  - 典型仓库体量轻量（示例项目 `AppConfigSolution` 约 `77.36 MB`、821 Commits）。
  - 协作流以**单分支直接 `git push`** 为主（`1 BRANCH`、`0 Merge Requests`）。
  - 支持 SSH（自定义端口 `10022`）及 HTTP 拉取。
- **核心 AI 审查引擎**：DeepSeek Harness (`dsh`)，采用“一切皆插件（Cordis）”架构，对外同时提供 **SDK 模式（stdio JSON-RPC）** 和 **原生插件模式（Cordis / TypeScript）**。
- **已有可复用规则资产（可直接作为首批 RulePack / Skill）**：
  - `parameterized-query`：参数化查询与 SQL 注入规范（精准覆盖 `ConditionWhere`、`DataParameter`、`ReadCondition`、`ToFieldValue()`、`FilterSql()`、`.Condition()`、`ConditionNotIn`、IN 三件套、空列表保护、`SortExpression` 白名单等）。
  - `xss-audit`：ASP.NET Core MVC + Vue XSS 数据流审计（`v-html` / `@Html.Raw` / `JsonSerialize`）。
  - `operation-log`：Controller 操作日志规范（`WriteOperationLog`）。
  - `leopower-url-signature`：后台地址签名验证规范（`IsCheckPower` / `IsCheckUrlSign`）。

### 2. GitLab CE 8.3.4 关键约束与避坑点
1. **Webhook 能力**：原生支持项目级 **Web hooks**（Push / MR 事件），管理员支持 `Raketasks` 批量配置 Webhook 及服务端 `Custom git hooks`。
2. **验签方式**：8.3.4 **没有 `X-Gitlab-Token`（Secret Token）字段**（8.5 才引入），需通过 **URL 参数密钥（`?token=xxx`）+ 内网 IP 白名单** 防伪造。
3. **API 版本与搜索限制**：仅支持老旧的 **API `v3`**（无 `v4`，市面主流 GitLab MCP / SDK 均不兼容），且 **无代码全文搜索 API**。
   - **架构结论**：**不采用“纯 MCP 调 GitLab API 查上下文”方案**（无法反向查 C# 调用方，且多轮网络调用慢、易限流）。
4. **拉取兼容**：老版本服务端不一定支持 `--filter=blob:none`，但最标准的 **`git clone --bare` + `git fetch` + `git worktree`** 100% 稳定兼容，配合 LRU 定期清理不活跃仓库即可控盘。

---

## 二、 两条架构路线深度对比（待对齐拍板）

核心分歧在于：**DSH 是作为“公司统一二次开发平台（`1 → 3`）”还是“被 C# 控制面调用的审查执行引擎（`1 → 2 → 3`）”？**

### 路线 A：基于 DSH 做二次开发框架（`1 → 3`，无独立 C# 中转服务）
- **机制**：利用 DSH 内置的 Cordis 插件体系、`@deepseek-ai/dsh-host-webserver`（`ctx.webServer`）及 `@deepseek-ai/dsh-webhook` 子系统：
  - **入口插件（TypeScript）**：直接在 DSH 注册自定义 HTTP 路由（如 `POST /webhook/gitlab`），纯代码验签、解析 GitLab Push JSON、过滤非 `.cs` 变更后丢入异步会话队列。
  - **出口插件（确定性 Post-Run Hook）**：监听 DSH 会话完成事件，直接落库并推送钉钉通知。
- **优点**：链路最短（`1 → 3`），无额外中转层，Skill / MCP / 触发器全部收拢在一个底座内。
- **风险**：
  - 必须使用 **TypeScript / Node.js（Cordis 规范）** 开发插件；
  - DSH 当前仍处早期 RC 阶段（`0.3.0-rc.2` / `0.4.0-rc.1`），内部插件与 `dsh-webhook` API 随版本迭代存在破坏性变更风险；
  - 复用公司现有 C# 类库、MySQL/Redis 基础设施及钉钉体系成本较高。

### 路线 B：C# 控制面 + DSH 执行引擎（`1 → 2 → 3`，控制面与执行面解耦）
- **机制**：
  - **C# 控制面（.NET 10 WebAPI）**：负责收 GitLab Webhook、幂等防抖、项目-规则配置、缺陷指纹与误报白名单、钉钉互动卡片、治理看板；通过固定 HTTP API 调执行节点（**回调为主 + 查询接口兜底**）。
  - **Python DSH 执行节点（极薄壳）**：基于 `deepseek-harness-sdk`（stdio JSON-RPC，接口固定），只负责 `Prepare → 跑 DSH Skill → 返回严格 JSON → Cleanup`。
- **优点**：
  - 核心平台资产 100% 沉淀在团队最擅长的 **C# 生态**，直接复用公司基础设施；
  - DSH 作为黑盒算子被彻底隔离，未来 DSH 升级或替换/叠加其他分析引擎（如 Roslyn / Semgrep / 其他模型）不影响主干；
  - 易于横向扩容 Worker 池和做企业级多项目治理。
- **缺点**：比路线 A 多维护一个极薄的 Python 执行节点（约百行级封装）。

### 路线 C：集成至“公司二开版 DSH 桌面端”（零改原生代码的外挂插件模式）
- **核心思路（基于 DSH 源码实证）**：
  - 无需在外面另写独立的第二个守护进程！DSH 桌面版原生已内置 **`DesktopTray`（托盘常驻 + 关闭窗口隐藏后台运行）** 和 **`ctx.webServer`（支持隔离端口监听）**。
  - 只需以 **外挂 Cordis 插件** 形式接入同事二开版 DSH（**零修改 DSH 原生源码，不影响后续同步官方最新代码**），复用软件现成的登录账号、项目组、费用明细和内置 Skill。
- **精准捕获与零垃圾文件设计（贴合你们“单主分支 + 只抓 `push`”场景）**：
  - **只抓主分支 `push`**：通过全局 `pre-push` 钩子（5 行代码，异步向 `http://127.0.0.1:3081/local-git` 发 POST 立刻 `exit 0` 放行，耗时 < 20ms 不卡 VS），完全避开 `pull / commit / checkout` 噪音；
  - **零垃圾文件**：单主分支不切临时 `worktree`，本机直接内存跑 `git diff remote_sha...local_sha -- "*.cs"` 拿精准改动 + DSH 只读模式直接读本机工作目录查上下文。
- **左侧会话列表是否显示 —— 100% 精确可控（源码实证）**：
  - DSH 内部 `ctx.agents.create(...)` 创建的会话**默认在左侧列表完全隐身**，只有调用 `workspace.attachSession(sessionId)` 时才会显示在左侧工作区列表里。
  - 外挂插件可按需选 3 种展示策略（均零修改原生代码）：
    1. **🔥 推荐（静默运行，仅高危才挂出）**：后台跑完审查，安全直接 `handle.dispose()`（左侧 0 刷屏）；**只有查出高危漏洞才调 `attachSession` 挂进左侧列表 + 弹通知气泡**，点击直接查看并辅助修复；
    2. **完全独立展示页**：全程不调 `attachSession`，审完结构化 JSON 直接写入独立「代码审查记录」页，与左侧聊天彻底隔离；
    3. **单仓库固定复用 1 条会话**：每个项目左侧只留 1 条固定会话，有新问题用 `followup()` 追加。
- **优缺点与兜底**：
  - ✅ **优势**：完全融入二开软件（共用账号/项目组/费用/Skill）、零改原生代码、不跨进程折腾鉴权、0 垃圾文件、零 GitLab 8.3.4 适配成本、开发体验最佳。
  - ⚠️ **局限**：需通过团队推广确保全员安装且保持托盘常驻；若要求绝对 0 遗漏，可在二期于服务端挂 GitLab 8.3.4 去重兜底（客户端已上报审过的 SHA 服务端跳过，未审的补审发钉钉）。

### 路线 C 可实施性深度评估（去理想化现实核查）
在收敛为“只抓主分支 `push` + 不建 `worktree` + 托盘内置插件”后，技术复杂度已大幅降低，但落地前仍需正视以下现实因素：
1. **Git 捕获边界**：`--global core.hooksPath` 需兼容转发已有 `.git/hooks/pre-push`，且会被前端 Husky 的局部 `core.hooksPath` 覆盖；需在团队实际使用的 Visual Studio 版本上实测确认 `pre-push` 稳定触发。
2. **本机资源与并发**：后端开发机（如 16GB 内存跑 VS + 浏览器 + 钉钉）资源偏紧，后台必须做单并发队列 + L1 零费用预筛（没碰 SQL/XSS 不唤起大模型），避免卡顿引起抵触。
3. **跨团队发版与管理覆盖率**：插件打包/更新需与二开同事协同；无法 100% 防止个别开发手动退出托盘导致漏审。

> **选型建议**：
> - 若主打 **“融入同事二开客户端 + 开发本机即时反馈 + 快速验证落地”** → 选 **路线 C（托盘内置外挂插件 + 高危才挂出列表）**，最快出效果；
> - 若主打 **“公司级强制全覆盖治理平台 + 零客户端安装 + 钉钉告警与老板数据看板”** → 选 **路线 B（C# 控制面 + DSH SDK）**（或路线 C + 服务端去重兜底）。

### 三路线决策对比表

| 维度 | 路线 A：服务端 DSH 插件二开（`1 → 3`） | 路线 B：C# 控制面 + DSH 引擎（`1 → 2 → 3`） | 路线 C：二开桌面端 + 本机守护进程 |
|---|---|---|---|
| **触发方式** | 服务端 GitLab 8.3 Webhook | 服务端 GitLab 8.3 Webhook | 本机全局 Hook / `.git/logs/HEAD` |
| **依赖开发装软件？** | ❌ 零安装、零绕过 | ❌ 零安装、零绕过 | ✅ 需全员安装并保持托盘常驻 |
| **支持 commit 阶段拦截？** | ❌ 仅 push 后 | ❌ 仅 push 后 | ✅ **commit 阶段即可本机拦住** |
| **复用同事二开软件** | 需服务端二开 | 仅复用模型网关/看板 | ⭐⭐⭐⭐⭐ **原生完全融入（账号/费用/Skill/UI）** |
| **GitLab 8.3.4 改造成本** | 需配 Webhook + 只读账号 | 需配 Webhook + 只读账号 | **0 成本**（直接读本机仓库） |
| **防漏审能力** | ✅ 100% 强制全覆盖 | ✅ 100% 强制全覆盖 | ⚠️ 需靠管理推行，或二期加服务端去重兜底 |

---

## 三、 两条路线共享的核心执行流水线（代码 & Diff 获取定位）

**核心原则**：
1. **Webhook 入口绝不碰 Git**：GitLab Webhook 超时短，入口只做毫秒级验签和基于 JSON `commits` 文件名列表的粗过滤（无 `.cs` 直接返回 `200`）。
2. **禁止让 C# 拉一遍、DSH 再拉一遍**：拉代码与提 Diff 必须贴着 DSH 执行进程放在同一台执行机上。
3. **禁止让 AI 大模型自己执行 `git fetch` / `git diff`**：既防止 Git 凭证暴露给 Agent 终端（防范 Prompt Injection），又省去无意义的工具调用 Token。
4. **禁止把“落库/发钉钉”完全交给大模型自主决定是否调用 MCP**：有副作用的输出动作必须由**确定性代码**（Callback 或框架后置钩子）执行。

### 标准 4 阶段执行流

```text
【阶段 0：Webhook 接入（毫秒级，零 Git 操作）】
  • 校验 URL token / 内网 IP
  • 检查 Push JSON 的 commits[].added / modified：无目标代码文件变更直接 200 跳过
  • 幂等去重 + 短时间滑动防抖（合并同一分支连续多次 push）
  • 立刻响应 GitLab 200/202，投递轻量元数据 { repoUrl, baseSha, headSha, author, rules }
                        │
                        ▼  （落到 DSH 所在执行机）
【阶段 1：Prepare 代码准备 —— 纯确定性代码、0 Token】
  1. git fetch --prune 更新本机只读 Bare Mirror 缓存（<1s）
  2. git worktree add --detach /tmp/review-<taskId> <headSha>（切出独立隔离目录作为 cwd）
  3. git diff <baseSha>..<headSha> -- "*.cs"（提取本次增量 Diff）
  4. L1 特征预筛（纯代码扫 Diff 新增/修改行）：
     • 未命中任何敏感/规则特征词（如 ConditionWhere / ToFieldValue / v-html 等）
       ──▶ 销毁 worktree，标记 SKIPPED_CLEAN，0 Token 直接结束！
     • 命中可疑点 ──▶ 将【隔离目录 cwd】+【精准 Diff】+【可疑文件/行号】送入阶段 2
                        │
                        ▼
【阶段 2：DSH Agent 深度语义审计】
  • DSH 以隔离目录为 cwd，强制只读沙箱（禁用写文件与高危终端，不暴露 Git 凭证）
  • 动态注入本次命中的 RulePack Skill（如 parameterized-query/SKILL.md）
  • 跨文件追踪调用链（Controller → Service → Context/DTO），利用 C# 强类型降噪：
    - int / long / decimal / Guid / bool / enum / 硬编码常量 ──▶ 判定安全
    - 外部可控 string 且未经白名单校验进入危险拼接 ──▶ 报 High 并生成规范修复代码
  • 通过 Pydantic / JSON Schema 强校验输出结构化 AuditFinding[]
                        │
                        ▼
【阶段 3：Cleanup & Output —— 纯确定性代码】
  • finally 强制删除临时 worktree 目录
  • 缺陷指纹去重（过滤已存在未修老问题 & 历史已标记误报）
  • 记录任务耗时、Token 消耗、命中规则
  • 按治理模式分发：Shadow（仅落库） / Notify（钉钉互动卡片 + 可选 GitLab v3 评论） / Gate（阻断）
```

---

## 四、 底层框架思维：统一领域模型与五大扩展点

为避免做成“写死 SQL 注入的一次性脚本”，框架层抽象 3 个统一契约和 5 个可插拔扩展点：

### 1. 三个统一领域契约
- **`AuditEvent`**：屏蔽触发源差异（GitLab 8.3.4 / 新版 GitLab / `post-receive` / 定时巡检 / 本地 CLI），统一转换为标准工单。
- **`RulePack`**：声明式规则插件包（元数据 + 文件匹配 + L1 特征词 + 对应 `SKILL.md`）。后续新增 XSS、操作日志、签名校验、硬编码密钥等审查，只需新增 RulePack，**零框架代码改动**。
- **`AuditFinding`**：统一缺陷模型（含 `Fingerprint` 缺陷指纹、`Severity`、`FilePath`、`LineRange`、`TaintTrace` 调用链、`SuggestedFix`），支持追踪缺陷生命周期：`OPEN` → `FIXED` / `FALSE_POSITIVE`（误报自动抑制）/ `WAIVED`。

### 2. 五大可插拔扩展层
1. **触发接入层（`IAuditTrigger`）**：GitLab 8.3.4 Webhook、服务端 Git Hook、未来本地 CLI。
2. **调度治理层**：幂等防抖、项目-规则注册表、异步队列与超时熔断、治理模式分级（`Shadow` → `Notify` → `Gate`）。
3. **分析管线层（`IAnalyzerPipeline`）**：L1 零 Token 预筛 + 可扩展分析器（一期全量走 DSH；后期可按需扩展 Roslyn 确定性静态检查降低 Token 消耗）。
4. **结果与反馈闭环层**：缺陷指纹去重、成本账本（耗时/Token）、接收研发一键反馈（已修复 / 误报+原因）反哺 Skill 迭代。
5. **通知与看板层（`INotificationSink`）**：钉钉互动卡片（带反馈按钮）、GitLab v3 Commit 评论、面向管理层的治理看板（覆盖率、高危拦截数、误报率趋势、Token ROI）。

---

## 五、 安全与合规红线

1. **强制关闭 DSH 会话日志上传**
   - 已通过 `dsh --profile sdk --dump-default-config` 实测确认：`@deepseek-ai/dsh-session-log-deepseek` 在默认配置中处于启用状态。
   - 上线前必须通过 DSH `--patch` 配置显式禁用，并通过**代理/抓包实测请求体**确认无 `dsh_session_log` 外发。
2. **确认模型出口合规**
   - 明确公司代码是否允许调用公网 DeepSeek 官方 API，或必须指向**公司内网私有化部署的模型网关**（通过 `DEEPSEEK_BASE_URL` / provider 配置切换）。
3. **最小权限与只读沙箱**
   - Git 拉取使用专用只读账号（GitLab Reporter 角色），绝不赋予写权限；
   - DSH 运行时禁用文件写入和任意 Shell 执行，防止恶意代码注释触发 Prompt Injection；
   - 每次任务使用隔离 `DSH_HOME` / 会话上下文及用完即毁的 `worktree`，防止多仓库源码串味。

---

## 六、 当前本机环境状态

已在本机 `D:\DeekSeekProject\GitListenning` 完成基础环境验证（硬件：Win11 64位 / Ultra 5 225U / 16GB RAM / Python 3.13.13 / .NET 10.0.401 / Git 2.53.0）：

- [x] 已创建隔离虚拟环境：`D:\DeekSeekProject\GitListenning\.venv`
- [x] 已安装 `deepseek-harness-sdk 0.3.0rc2` + `deepseek-harness-runtime-bin 0.3.0rc2` + `pydantic 2.14.4`
- [x] 已验证内置 `dsh.exe --version` → `0.3.0-rc.2`（需显式指定 `DSH_HOME`）
- [x] 已离线验证 Python `DeepSeekHarness` 子进程 stdio JSON-RPC `start()` / `initialize()` / `close()` 握手通过
- [ ] 待配置模型 API Key / Base URL 并完成首次真实代码审查闭环测试

---

## 七、 后续待确认事项 & 分阶段演进计划

### 待与老大对齐的 3 个拍板问题
1. **底座归属**：DSH 底层框架是由上级统一提供底座，还是由本任务独立承建？
2. **架构路线**：选 **路线 A（TypeScript 二开 DSH 插件，`1 → 3`）** 还是 **路线 B（C# 控制面 + DSH 黑盒引擎，`1 → 2 → 3`）**？
3. **模型与权限**：模型走公网 API 还是内网网关？测试/生产阶段由谁协助配 GitLab 8.3.4 Webhook 及只读账号？

### 推荐分阶段里程碑（M1 → M3）
- **M1（核心审查引擎打通）**：配置模型 Key，跑通 `Prepare（Worktree + Diff + L1 预筛）+ DSH（禁用日志 + 只读沙箱 + parameterized-query Skill）+ 严格 JSON 输出`，用正反例把准确率调稳。
- **M2（接通 GitLab 8.3.4 与多规则验证）**：接入真实测试仓库 Webhook 与钉钉互动卡片（含误报反馈），零框架改动扩展接入 `xss-audit` / `operation-log`，以 `Shadow → Notify` 模式试跑。
- **M3（平台化治理与推广）**：接入生产队列与数据库（Redis/MySQL）、Docker 化扩容、上线缺陷指纹生命周期与治理度量看板，逐步推广至核心业务仓库。

---

## 八、 本机 `pre-push` + 后台守护方案落地前技术排雷清单

在明确“只抓主分支 `push` + 不建 `worktree` 零垃圾文件”后，真正工程落地前还必须逐一解决以下 7 个底层实操问题：

1. **`pre-push` 边界 SHA 与超大提交熔断**
   - 首次推新分支（`remote_sha` 为 40 个 `0`）、删分支（`local_sha` 为 40 个 `0`）、`force push` 需特判，diff 统一用三点语法 `remote_sha...local_sha`；
   - 对单次改动超阈值（如 >30 个 `.cs` 或 >3000 行 diff）做截断/仅保留 L1 命中片段，严防单次提交烧爆 Token。
2. **Windows 中文路径、GBK 编码与 CRLF 兼容**
   - 执行 git 命令强制加 `-c core.quotepath=false` 防止中文文件名被八进制转义；
   - 读取老 `.cs` 文件/diff 需支持 `UTF-8` 失败自动回退 `GB18030`；
   - Hook 传参全程走 JSON（严禁命令行字符串拼接，避免路径含空格/中文出错）。
3. **本机单并发队列 + 同仓库任务合并**
   - 守护进程强制 `concurrency = 1`，防止连推两个仓库同时拉起多个 DSH 吃光内存；
   - 队列中同一仓库若有新 push 到达，自动合并为 `旧remote_sha..新local_sha`，丢弃过期中间任务。
4. **DSH 后台静默卡死与僵尸进程防护**
   - 审查会话必须禁用用户反问与交互式授权弹窗（自动放行只读文件/搜索，自动拒绝写文件与危险 Shell），防止后台永久挂死；
   - 加硬超时（如 120~180s）与 Windows 进程树强杀（`taskkill /T /F` / Job Object），防休眠/断网残留僵尸进程。
5. **登录态过期 / 断网 / 余额不足的可观测性**
   - 严禁静默吞掉 401/网络异常导致“假安全感”；必须区分“已审无风险”与“未完成审查”，异常时托盘明确弱提醒重新登录并记录状态。
6. **源码外泄遥测彻底核查（基于 DSH 实测发现）**
   - 核实二开软件已彻底禁用默认启用的 `@deepseek-ai/dsh-session-log-deepseek` 以及指向 `https://dsh-otel-collector.deepseeksvc.com/v1/logs` 的默认 OTEL 遥测配置，并做好本地历史缓存滚动清理。
7. **准确率与误报率基线验收（上线生死线）**
   - 动工集成前，先用真实业务代码构造 15~20 个正反例（含真注入 vs `int/long/Guid` 安全拼接 / `SetField` 自动参数化），调教 `SKILL.md` 将误报率压至 <15%、漏报接近 0%。

---

## 九、 DSH 源码实证参考与端到端完整流程总览

### 1. 已在官方源码（`D:\GitCode\deepseek-harness` `0.4.0-alpha.1`）中核实的关键文件
- **系统托盘与隐藏窗口常驻**：`apps/desktop/src/tray.ts`（`DesktopTray`）
- **官方 Webhook 运行时与会话创建**：`packages/experimental/webhook/src/session.ts`、`packages/experimental/webhook/README.zh.md`
  - *官方明牌限制*：仅内存 fire-and-forget（无持久化队列）、无内置去重、无完成结果回调。
- **官方代码评审插件示例（35 行配置 + 67 行规则）**：
  - `packages/experimental/webhook-github/examples/github-review/cordis.yml`（隔离端口 `127.0.0.1:3081`、`permissionPreset: read-only`）
  - `packages/experimental/webhook-github/examples/github-review/github-ready-review-rule.mjs`
  - `docs/user/guide/github-review.zh.md`
- **左侧会话列表显示控制机制**：`packages/workspace/workspace/src/entity.ts`（`workspace.attachSession(sessionId)` 决定是否显示在左侧工作区列表；未调用则全程隐身）。

### 2. 完整流程总览 A：本机二开客户端外挂插件模式（路线 C，零改原生源码）

```text
[1. 研发正常在 VS / 文件夹点击 git push 主分支]
        │
        ▼  全局 pre-push 钩子（异步 POST 本机 JSON，耗时 <20ms 立即 exit 0 放行）
[2. 二开软件托盘常驻后台（独立隔离端口 127.0.0.1:3081，主窗口可关闭隐藏）]
        │
        ▼  外挂 Cordis 插件入单并发队列（同仓库合并最新 SHA，特判全0 SHA 与超大提交熔断）
[3. 本地 Prepare + L1 零费用预筛（纯代码、0 Token、0 垃圾文件）]
        ├── git -c core.quotepath=false diff remote_sha...local_sha -- "*.cs"
        ├── 编码兼容（UTF-8 / GB18030）扫描新增/修改行
        └── 未命中 SQL/XSS 等敏感特征 ──▶ 直接结束（0 费用、0 弹窗、左侧 0 记录）
        │
        ▼  命中可疑改动
[4. DSH 后台隐身只读审计（不调用 attachSession，左侧列表保持干净）]
        ├── ctx.agents.create() + permissionPreset='read-only' + 禁用反问 + 180s 硬超时
        ├── 加载内置 RulePack Skill（parameterized-query / xss-audit 等），本地跨文件追调用链
        └── 校验结构化 JSON 结论（区分“安全 / 高危 / 鉴权异常”）
        │
        ▼
[5. 结果分流处理]
        ├── 结论安全 ──▶ handle.dispose() 销毁释放（全程无打扰、左侧不留痕）
        ├── 鉴权/网络异常 ──▶ 托盘弱提示重新登录（杜绝静默罢工）
        └── 发现高危漏洞 ──▶ 可选调用 workspace.attachSession() 挂出该条会话（或写入独立审查页）
                           + 弹 Windows 通知气泡 + 上报 Commit SHA 与结果至公司后台
                           ──▶ 开发点击气泡拉起窗口查看调用链 & 一键辅助修复
```

### 3. 完整流程总览 B：公司级服务端治理平台模式（路线 B，100% 强制防漏审）

```text
[1. 研发任意工具 push 到 GitLab 8.3.4（零客户端安装、零本机负载）]
        │
        ▼  GitLab 8.3.4 Push Web Hook（URL Token + 内网 IP 验签）
[2. C# .NET 10 控制面 WebAPI（毫秒级秒回 200）]
        ├── 按 Webhook commits 文件名列表过滤非 .cs 提交
        ├── 幂等去重 + 滑动窗口防抖 + 查项目-规则配置表 → 推入异步任务队列
        │
        ▼  下发任务至执行节点（回调 Callback 为主 + GET 查询兜底）
[3. Python DSH 薄壳执行节点（Bare Mirror + Worktree 隔离 + L1 零 Token 预筛）]
        ├── 禁用 session-log-deepseek & 遥测 + 锁死只读沙箱 + 加载对应 Skill
        ├── 跨文件污点追踪 → Pydantic 严格 JSON 校验 → finally 销毁 worktree
        │
        ▼  回调结构化 AuditFinding[] + 耗时/Token 指标
[4. C# 控制面结果闭环]
        ├── 缺陷指纹去重 & 过滤历史误报白名单 → 落库记账
        ├── Shadow（静默试跑） / Notify（钉钉互动卡片带「已修复/误报」按钮 + 可选 GitLab v3 评论）
        └── 输出管理看板（覆盖率、高危拦截数、误报率趋势、Token ROI）
```
