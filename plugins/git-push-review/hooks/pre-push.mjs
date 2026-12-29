/**
 * Git pre-push hook helper.
 * Reads "<local_ref> <local_sha> <remote_ref> <remote_sha>" lines from stdin
 * and asynchronously notifies the local DSH git-push-review plugin.
 * Always exits 0 so it never blocks a developer's git push.
 */

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const ENDPOINT = process.env.DSH_GIT_REVIEW_URL || 'http://127.0.0.1:3081/local-git-push'
const TIMEOUT_MS = Number(process.env.DSH_GIT_REVIEW_HOOK_TIMEOUT_MS || 1500)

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

  for (const line of lines) {
    const [localRef, localSha, remoteRef, remoteSha] = line.split(/\s+/)
    if (!localSha || !remoteRef) continue

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          repoPath,
          branch: remoteRef || localRef,
          remoteSha: remoteSha || '0000000000000000000000000000000000000000',
          localSha,
        }),
        signal: controller.signal,
      })
      if (res.ok) {
        const data = await res.json().catch(() => ({}))
        console.log(`[dsh-git-review] queued review task ${data.taskId ?? ''} for ${remoteRef} (${localSha.slice(0, 7)})`)
      }
    } catch (_fetchError) {
      // DSH not running or unreachable -> fail open, never block push.
    } finally {
      clearTimeout(timer)
    }
  }
}

await main()
