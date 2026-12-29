# 开发交接与验证上下文（`plugins/git-push-review`）

> 在 `D:\GitCode\deepseek-harness` 开启新会话时，请先阅读本文件与 [docs/architecture.md](./docs/architecture.md)，即可无缝承接全部背景、环境配置与下一步验证任务。

---

## 1. Git 仓库与分支规范

- **当前仓库路径**：`D:\GitCode\deepseek-harness`
- **双 Remote 配置**：
  - `origin`：`https://github.com/deanwenchen/deepseek-harness-cwj.git`（个人 Fork，推送目标，已配仓库级代理 `http.proxy = http://127.0.0.1:17890`，`gh` CLI 已登录 `deanwenchen`）
  - `upstream`：`https://github.com/deepseek-ai/deepseek-harness.git`（官方源头，已锁死 `push = no_push` 防误推）
- **分支策略（严禁改动官方原有源码）**：
  - `master`：保持纯净，仅用于同步 `upstream/master`；
  - `custom/git-review`：当前开发分支，所有定制代码严格收敛在根目录 `plugins/` 下；
  - **一键同步官方源头更新**：
    ```powershell
    powershell -ExecutionPolicy Bypass -File .\plugins\git-push-review\sync-upstream.ps1 -PushOrigin
    ```

---

## 2. 本机编译与运行环境（必看避坑！）

本机（Win11 64位 / 16GB RAM）已完成全量 476 个子包依赖安装与 `build:artifacts` 编译，**后续执行任何 `pnpm` / `git push` 命令前务必带上以下环境变量**：

```powershell
$env:PATH = "D:\Tools\node-v24.24.0-win-x64;$env:PATH"
$env:DSH_TYPESCRIPT_COMPILER = "tsrs"
$env:DSH_GATE_CONCURRENCY = "1"
```

原因：
1. 仓库要求 `node ^24.22.3 || >=26.13.1` 与 `pnpm@11.28.5`，系统全局 Node 为旧版 `24.14.1`，已将便携版 **Node `v24.24.0` + `pnpm 11.28.5`** 装在 `D:\Tools\node-v24.24.0-win-x64`（pnpm 缓存位于 `D:\Tools\pnpm-store`）。
2. `git push` 会触发 `lefthook pre-push` 执行 `pnpm run typecheck`；必须设 `DSH_TYPESCRIPT_COMPILER=tsrs` + `DSH_GATE_CONCURRENCY=1`（约 30~50 秒通过），否则默认 `typescript6` 峰值占 8~12GB 内存易卡死。
3. `lefthook pre-commit` 会检查 `oxlint` 和行尾空白/文件末尾换行符（`git diff --cached --check`）。

---

## 3. 已实现插件结构（`plugins/git-push-review/`）

| 文件 | 职责 |
|---|---|
| `cordis.yml` | DSH Overlay：禁用 `session-log-deepseek` 与 `otel` 遥测；新增非阻塞只读预设 `review-readonly`（`sandbox: read-only`, `approval: never`）；在隔离端口 `127.0.0.1:3081` 挂载插件 |
| `git-push-review-plugin.mjs` | 零外部依赖 Cordis 插件：<br>• 接口：`POST /local-git-push`、`GET /health`、`GET /reviews`、`GET /logs`<br>• 主分支过滤、单并发防重合并队列、边界全 0 SHA 处理、超大 Diff 截断<br>• 内存级 `git diff`（0 垃圾文件，支持中文路径与 UTF-8/GB18030 回退）<br>• L1 零 Token SQL/Leo.Core 关键词预筛<br>• L2 隐身创建只读 Agent（`ctx.agents.create()`），加载 `parameterized-query/SKILL.md`；默认 `sidebarPolicy: high-only`（安全直接 `dispose()` 不刷屏，仅 `HIGH`/`CRITICAL` 才调 `workspace.attachSession()` 挂出到左侧列表）<br>• 全链路本地时间戳中文日志（控制台 + `logs/git-review.log`） |
| `hooks/pre-push` & `hooks/pre-push.mjs` | 非阻塞 Git `pre-push` 钩子：异步 POST 到 `127.0.0.1:3081/local-git-push`，并写日志到 `logs/git-review.log`，无论 DSH 是否运行均 `exit 0` 不阻塞推送 |
| `start-dsh-review.ps1` | 一键启动脚本：拉起 `dsh web`（UI `3080` + 插件 `3081`）并打印健康检查/日志地址 |
| `sync-upstream.ps1` | 一键从 `upstream/master` 同步并合入 `custom/git-review` |
| `logs/.gitignore` | 忽略运行时生成的 `*.log` |
| `docs/architecture.md` | 完整前期架构探讨（含公司 GitLab CE 8.3.4 约束、A/B/C 三路线对比、7 大排雷清单） |

---

## 4. 公司业务背景与现成 Skill 资产

- **目标代码栈**：ASP.NET Core 10.0 / `Leo.Core` / `LeoPower`（常见高危点：`ToFieldValue()`、`FilterSql()`、`.Condition()`、`ConditionNotIn()`、`ConditionWhere.AddCondition($"...")`、`CreateInParameterPlace` 漏空列表保护、动态 `SortExpression`）。
- **团队 Git 现状**：公司自建 GitLab CE 8.3.4，以单主分支（`master`）直推为主。
- **本机已有可复用规范 Skill**（后续可扩展为多 Skill 路由）：
  - `C:\Users\babybus\.gemini\config\skills\parameterized-query\SKILL.md`（✅ 已接入）
  - `C:\Users\babybus\.gemini\config\skills\xss-audit\SKILL.md`（待接入）
  - `C:\Users\babybus\.gemini\config\skills\operation-log\SKILL.md`（待接入）
  - `C:\Users\babybus\.gemini\config\skills\leopower-url-signature\SKILL.md`（待接入）

---

## 5. 已验证状态 & 下一步开发验证清单

### 已完成验证
- [x] `pnpm dsh --profile web --patch plugins/git-push-review/cordis.yml --dump-config` 校验通过
- [x] 真实 `git push` 测试通过 3 种场景（本地模拟测试仓库位于 `D:\DeekSeekProject\GitListenning\demo-csharp-repo`，`core.hooksPath` 已指向本插件 `hooks/`）：
  1. 非 `.cs` 文件改动 → `SKIPPED_NO_CS`（~47ms，0 Token）
  2. 普通 `.cs` 无 SQL 特征 → `SKIPPED_L1_CLEAN`（~110ms，0 Token）
  3. 含 `ConditionWhere($"...")` + `ToFieldValue()` → L1 精准命中行号 → 成功拉起隐身只读 DSH Agent（因尚未配置 `DEEPSEEK_API_KEY` 准确捕获鉴权错误并记录，无挂起、无左侧列表污染）
- [x] 全链路日志（控制台 + `logs/git-review.log` + `GET /logs`）已验证

### 下一步待办（新会话直接从这里开始）
1. **配置模型 API Key 完成真 AI 端到端实审**：
   - 运行 `powershell -ExecutionPolicy Bypass -File .\plugins\git-push-review\start-dsh-review.ps1 -OpenBrowser`
   - 在 Web UI `Settings → Models` 配置模型 Key（或注入 `DEEPSEEK_API_KEY` / 自定义 `DEEPSEEK_BASE_URL`）
   - 推送一段含真 SQL 注入和一段安全 `int` 拼接的 C# 代码，验证：① 安全提交 0 误报且左侧不留痕；② 高危注入准确输出结构化 JSON + 自动挂载到左侧列表
2. **在 Visual Studio 中实测 `pre-push` 触发**：验证团队实际使用的 VS 版本在点击推送时稳定触发 `hooks/pre-push`
3. **准确率基准调优**：抽取 15~20 个真实业务正反例做基线评测（目标：误报率 <15%、漏报接近 0%）
4. **Electron 桌面客户端联调**：测试 `pnpm run start:desktop` 挂载本插件，验证关闭窗口最小化到 `DesktopTray` 后后台持续审查
5. **功能增强**：高危结果触发 Windows Toast / 钉钉告警；扩展多 Skill 路由（接入 `xss-audit`、`operation-log`、`leopower-url-signature`）
