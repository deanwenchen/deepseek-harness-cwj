# Git Push Code Review Extension for DeepSeek Harness

Zero-modification Cordis plugin and overlay for automated C# SQL-injection / parameterized-query review on `git push`.

## Architecture

- **Upstream Isolation**: All custom code lives under `plugins/git-push-review/` on branch `custom/git-review`, leaving upstream `deepseek-harness` files untouched for conflict-free upstream sync.
- **Privacy & Safety**: `cordis.yml` disables `@deepseek-ai/dsh-session-log-deepseek` and `otel` telemetry, adds a non-blocking `review-readonly` preset (`sandbox: read-only`, `approval: never`), and binds an isolated loopback server on `127.0.0.1:3081`.
- **Two-Stage Pipeline**:
  1. **L1 Zero-Token Pre-Filter**: In-memory `git diff` (no worktree temp files) scanning added C# lines for `Leo.Core` / SQL risk signals (`ConditionWhere`, `ToFieldValue`, `FilterSql`, `.Condition(`, `SortExpression`, `SqlCommand`, `FromSqlRaw`, etc.).
  2. **L2 Invisible Read-Only DSH Review**: Runs `ctx.agents.create()` without attaching to the sidebar (`sidebarPolicy: high-only`). Clean reviews dispose silently; only `HIGH`/`CRITICAL` findings call `workspace.attachSession(sessionId)` to surface in the sidebar.

## Quick Start

```powershell
# 1. Start DSH Web + Git Review plugin (UI: 3080, Review Ingress: 3081)
powershell -ExecutionPolicy Bypass -File .\plugins\git-push-review\start-dsh-review.ps1 -OpenBrowser

# 2. Check plugin health & review history
Invoke-RestMethod http://127.0.0.1:3081/health
Invoke-RestMethod http://127.0.0.1:3081/reviews

# 3. Wire pre-push hook on a target C# repository
git -C <your-csharp-repo> config core.hooksPath "D:/GitCode/deepseek-harness/plugins/git-push-review/hooks"
```

## Syncing Upstream Updates

```powershell
powershell -ExecutionPolicy Bypass -File .\plugins\git-push-review\sync-upstream.ps1 -PushOrigin
```

## Architecture & Design Notes

- [HANDOFF.md](./HANDOFF.md) — full dev context, Windows build env (`tsrs`), verified status & next TODOs for new sessions.
- [docs/architecture.md](./docs/architecture.md) — complete architecture analysis, GitLab 8.3.4 constraints & roadmap.
