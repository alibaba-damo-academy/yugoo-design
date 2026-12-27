import { createCodexTranscript } from './codex-transcript.mjs'
/** Composition only: native receipt formats remain owned by their Host adapter. */
import { createWorkBuddyReviewTranscript, readWorkBuddyBackgroundReadiness, verifyWorkBuddyChild } from './workbuddy-native.mjs'
import { workBuddyBackgroundProtocol } from './workbuddy-background.mjs'
import { createQwenWorkBackgroundTranscript, qwenWorkBackgroundProtocol, readQwenWorkBackgroundReadiness, verifyQwenWorkBackgroundChild } from './qwenwork-background.mjs'
import { createCodexDesktopExecutionAdapter } from './codex-desktop-execution.mjs'
import { codexDesktopBackgroundProtocol, desktopReviewerBinding } from './codex-desktop-background.mjs'
import { createCodexHistoryBackgroundAdapter } from './codex-paginated-background.mjs'

// This is capability, not project policy or a promise to launch a native task.
// Both desktop adapters rely on cooperative Agent calls; neither owns a public
// programmatic detached-spawn API. Native receipt parsing stays in each adapter.
function capability(readiness) {
  const ready = readiness.state === 'ready'
  return { ...readiness, state: ready ? 'ready' : 'unverified', canDispatch: ready,
    executionMode: ready ? 'cooperative-background' : 'unavailable',
    reasonCode: readiness.reasonCode ?? (ready ? 'native-background-ready' : 'native-background-unverified'),
    observedMode: readiness.observedMode ?? (ready ? 'background' : 'unknown'),
    diagnostics: readiness.diagnostics ?? { issues: [] } }
}

export function createNativeBackgroundAdapter({ host, sessionId, projectRoot, mainTranscriptPath, readinessSince, codexDesktop = false, desktopExecutionAdapter, codexHistory }) {
  const context = { sessionId, projectRoot, mainTranscriptPath }
  if (host === 'codex' && codexDesktop) {
    const history = createCodexHistoryBackgroundAdapter({ sessionId, codexHistory })
    return {
      reviewerBindingInstruction: desktopReviewerBinding,
      protocol: codexDesktopBackgroundProtocol,
      retainActiveRuns: history.retainActiveRuns,
      async resolveReviewer(input, createdAt) {
        const since = Math.max(readinessSince, createdAt)
        if (!Number.isFinite(since)) throw Error('Exact review creation boundary is required.')
        if (input.parentRunId !== undefined && input.parentRunId !== sessionId) throw Error('Reviewer must be a native child of the bound main conversation.')
        let lookup = input
        if (mainTranscriptPath) {
          let nativeRun
          try {
            const local = desktopExecutionAdapter ?? await createCodexDesktopExecutionAdapter({ ...context, startedAt: readinessSince })
            nativeRun = await local.resolveRun(input, since)
            await local.verifyChild(nativeRun)
            return { nativeRun }
          } catch (error) {
            // Missing local records permit an exact official lookup. Never
            // reinterpret an identity, cwd, time or ambiguity rejection.
            if (!['ENOENT', 'NATIVE_LAUNCH_MISSING', 'NATIVE_TRANSCRIPT_MISSING', 'DESIGN_TRANSCRIPT_PENDING', 'NATIVE_TRANSCRIPT_CONTEXT_UNAVAILABLE'].includes(error.code)) throw error
            // A path-only launch can already have yielded a UUID before
            // discovering its file is absent. Keep that exact identity.
            const runId = nativeRun?.runId ?? error.runId
            if (runId) lookup = { ...input, runId }
          }
        }
        return { nativeRun: await history.resolveRun(lookup, since), nativeHistory: 'paginated' }
      },
      createObserver(input) {
        if (input.nativeHistory === 'paginated') return history.createObserver(input)
        // Older bindings store an absolute native locator without the history
        // source. Only a missing file allows observation through the same UUID.
        const local = createCodexTranscript(input)
        let official
        return { async read() {
          const value = await local.read()
          if (!value.missing) return value
          official ??= history.createObserver(input)
          return official.read()
        } }
      },
    }
  }
  if (host === 'workbuddy') return {
    readReadiness: async () => capability(await readWorkBuddyBackgroundReadiness({ ...context, readinessSince })),
    protocol: workBuddyBackgroundProtocol,
    verifyChild: input => verifyWorkBuddyChild({ ...input, ...context, requireBackground: true }),
    verifyNewChild: (input, { reviewId, notBefore }) => verifyWorkBuddyChild({ ...input, ...context,
      requireBackground: true, reviewId, notBefore: Math.max(readinessSince, notBefore) }),
    createObserver: input => createWorkBuddyReviewTranscript({ ...input, ...context }),
  }
  if (host === 'qwenwork') return {
    readReadiness: async () => capability(await readQwenWorkBackgroundReadiness({ ...context, readinessSince })),
    protocol: qwenWorkBackgroundProtocol,
    // Current-service readiness controls NEW dispatch. Already bound genuine
    // reviews retain readable native evidence after the Companion reopens;
    // exact session/parent/call/task/paths are still verified independently.
    verifyChild: input => verifyQwenWorkBackgroundChild({ ...input, ...context, readinessSince: 0 }),
    verifyNewChild: (input, { reviewId, notBefore }) => verifyQwenWorkBackgroundChild({ ...input, ...context,
      reviewId, readinessSince: Math.max(readinessSince, notBefore) }),
    createObserver: input => createQwenWorkBackgroundTranscript({ ...input, ...context, readinessSince: 0 }),
  }
  // Existing Codex/Qoder/Claude routes keep their own verified contracts.
  return undefined
}
