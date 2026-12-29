/**
 * Git pre-push hook helper.
 * Reads "<local_ref> <local_sha> <remote_ref> <remote_sha>" lines from stdin,
 * logs trigger events to stdout and logs/git-review.log, and asynchronously
 * notifies the local DSH git-push-review plugin.
 * Always exits 0 so it never blocks a developer's git push.
 */

import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ENDPOINT = process.env.DSH_GIT_REVIEW_URL || 'http://127.0.0.1:3081/local-git-push'
const TIMEOUT_MS = Number(process.env.DSH_GIT_REVIEW_HOOK_TIMEOUT_MS || 1500)
const HOOK_DIR = dirname(fileURLToPath(import.meta.url))
const LOG_FILE = join(HOOK_DIR, '..', 'logs', 'git-review.log')

function formatLocalTimestamp(date = new Date()) {
  const pad = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function logHook(level, message) {
  const line = `[${formatLocalTimestamp()}] [${level}] [HOOK_PRE_PUSH] ${message}`
  console.log(line)
  try {
    mkdirSync(dirname(LOG_FILE), { recursive: true })
    appendFileSync(LOG_FILE, `${line}\n`, 'utf8')
  } catch (_logError) {
    // Never block git push on log write failure.
  }
}

async function main() {
  let stdinText = ''
  try {
    stdinText = readFileSync(0, 'utf8')
  } catch (_stdinError) {
    return
  }

  const lines = stdinText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)

  if (lines.length === 0) return

  let repoPath = process.cwd()
  try {
    repoPath = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  } catch (_gitError) {
    // Fallback to cwd if git top-level cannot be resolved.
  }

  const repoName = basename(repoPath)

  for (const line of lines) {
    const [localRef, localSha, remoteRef, remoteSha] = line.split(/\s+/)
    if (!localSha || !remoteRef) continue

    const safeRemote = remoteSha || '0000000000000000000000000000000000000000'
    const shortRange = `${safeRemote.slice(0, 7)}..${localSha.slice(0, 7)}`
    logHook('INFO', `捕获到 git push | repo=${repoName} | branch=${remoteRef} | sha=${shortRange}`)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          repoPath,
          branch: remoteRef || localRef,
          remoteSha: safeRemote,
          localSha,
        }),
        signal: controller.signal,
      })
      if (res.ok) {
        const data = await res.json().catch(() => ({}))
        logHook('INFO', `已投递给 DSH 插件 | taskId=${data.taskId ?? ''} | coalesced=${Boolean(data.coalesced)}`)
      } else {
        logHook('WARN', `DSH 插件返回异常状态码 HTTP ${res.status}（不阻塞本次推送）`)
      }
    } catch (_fetchError) {
      logHook('WARN', `未检测到运行中的 DSH 插件 (${ENDPOINT})，已跳过审查并放行推送`)
    } finally {
      clearTimeout(timer)
    }
  }
}

await main()
