/** Rule admission for hosts whose reviewer launch remains owned by the native Agent.
 * Delivery acceptance is NOT reviewer execution. Never blindly replay a delivery.
 */
import { takeReviewPublication } from './reviews.mjs'
import { randomUUID } from 'node:crypto'
import { DesignContinuousReviewClock } from '../../core/lib/index.js'
import { REVIEW_REQUEST_READ_GUIDANCE } from './review-request-context.mjs'
export function createNativeReviewScheduler({ reviews, project, connection, getConnectionPath, getPolicy, canDispatch = async () => true,
  getFeedback = async () => ({}), onError = () => {} }) {
  let timer, closed = false, draining = false, tail = Promise.resolve()
  const reduce = operation => reviews.publicationQueue(operation)
  const clock = new DesignContinuousReviewClock(async () => {
    if (closed || draining || (await getPolicy()).mode !== 'continuous' || !await canDispatch()) return
    const queued=await pending()
    if ((await reviews.readReviewStatus()).some(row=>['prepared','running'].includes(row.status))) return
    if (queued.size) return
    if (!(await project.refreshAccess()).writable) return
    const workspace = await project.readWorkspace()
    if (!workspace.checkpoint || closed || (await getPolicy()).mode !== 'continuous') return
    const revision = await reviews.publishedRevision(workspace.checkpoint)
    await drain({checkpoint:workspace.checkpoint,revision,context:'',exactPublication:true,
      dispatchSource:'automatic-publication',cycleId:`periodic-${randomUUID()}`})
  }, onError)
  function schedule(delay) {
    clearTimeout(timer)
    timer = setTimeout(() => void drain().catch(onError), Math.min(2_147_483_647,Math.max(0,delay)))
    timer.unref?.()
  }
  async function pending() {
    const policy = await getPolicy()
    await reviews.reconcileAutomaticReviews?.()
    clock.configure(policy)
    return reduce((queue, state) => {
      queue.configure(policy)
      if ((policy.mode === 'off' || policy.mode!=='continuous'&&state.nativeDelivery?.target?.cycleId)
        && state.nativeDelivery?.status === 'prepared-unavailable') state.nativeDelivery.status = 'cancelled-policy'
      const retry = state.nativeDelivery?.status === 'prepared-unavailable'
      return { size: queue.size + (retry ? 1 : 0), delay: retry ? 0 : queue.delay(Date.now()), lastReviewAt:queue.feedbackAnchorAt, target:retry?state.nativeDelivery.target:queue.snapshot().pending[0]?.target }
    })
  }
  async function schedulePending() {
    clearTimeout(timer)
    const next=await pending()
    if(closed || !next.size || !await canDispatch())return
    try {
      const feedback=await getFeedback({manual:!!next.target?.manualRequestId&&!next.target.periodic,
        policy:await getPolicy(),lastReviewAt:next.lastReviewAt})
      if(!feedback.waitForChange)schedule(Math.max(next.delay,(feedback.notBefore??0)-Date.now(),0))
    }catch(error){onError(error)}
  }
  async function drain(periodicTarget) {
    if (closed || draining) return
    draining = true
    let inputUnavailable = false
    let feedback, unsent
    try {
      const policy = await getPolicy()
      // Keep the existing queue intact while native background readiness is
      // unknown. Never test a synchronous fallback with a real review prompt.
      if (periodicTarget && policy.mode !== 'continuous' || !await canDispatch()) return
      const queued = await reduce((queue,state)=>({ size:queue.size,
        lastReviewAt:queue.feedbackAnchorAt,target:periodicTarget ?? (state.nativeDelivery?.status==='prepared-unavailable' ? state.nativeDelivery.target : undefined)
          ?? queue.snapshot().pending[0]?.target }))
      if (!queued.target && !queued.size) return
      feedback = await getFeedback({manual:!!queued.target?.manualRequestId&&!queued.target.periodic,policy,lastReviewAt:queued.lastReviewAt})
      if (feedback.waitForChange || feedback.notBefore>Date.now()) {
        // Continuous admission has no publication FIFO. Retain its one exact,
        // unsubmitted target in the existing delivery slot, not a second queue.
        if (periodicTarget) await reduce((_queue,state)=>{
          state.nativeDelivery={checkpoint:periodicTarget.checkpoint,target:periodicTarget,status:'prepared-unavailable'}
        })
        return
      }
      const pendingDelivery = await reduce((queue, state) => {
        queue.configure(policy)
        const prior = state.nativeDelivery
        const target = periodicTarget ?? (prior?.status === 'prepared-unavailable' ? prior.target : undefined) ?? takeReviewPublication(queue)
        if (target) state.nativeDelivery = { checkpoint: target.checkpoint, target, status: 'preparing' }
        return { target, refs: prior?.status === 'prepared-unavailable' && prior.checkpoint === target?.checkpoint ? prior.requests : undefined }
      })
      const { target } = pendingDelivery
      if (!target) return
      unsent = { checkpoint: target.checkpoint, target, status: 'prepared-unavailable', requests: pendingDelivery.refs }
      if (closed) return
      if (!(await project.refreshAccess()).writable) throw new Error('Project Kit is not writable')
      const refs = pendingDelivery.refs ?? (await reviews.preparePublicationReviews({...target, reuseUnchanged:target.reuseUnchanged===true})).requests.filter(item => item.dispatch)
      unsent.requests = refs
      const latestPolicy = await getPolicy()
      if (!refs.length || latestPolicy.mode === 'off' || (target.cycleId && latestPolicy.mode !== 'continuous')) {
        await reduce((_queue, state) => { delete state.nativeDelivery })
        unsent = undefined
        return
      }
      if (closed || !await canDispatch()) {
        inputUnavailable = true
        return
      }
      // Persist the attempt BEFORE entering a transport that may accept a
      // message and then throw. Restart cannot safely infer non-delivery.
      await reduce((_queue, state) => { state.nativeDelivery = { checkpoint: target.checkpoint, status: 'delivery-unknown', requests: refs } })
      unsent = undefined
      const result = await (connection.sendEvent ?? connection.send)([
        `Design Project: ${project.project.metadata.name}\nDesign Files: ${project.project.designFilesRoot}`,
        `Background GRA rule notice; connection: ${getConnectionPath()}. Published checkpoint: ${target.checkpoint}.`,
        `Exact prepared review references: ${JSON.stringify(refs)}.`,
        REVIEW_REQUEST_READ_GUIDANCE,
        'Read the project GRA policy first. If off, do not launch these automatic reviews. Immediately before each actual native spawn, including after a capacity wait or failed launch, read design_read_review with view="status" once for that exact reviewId. For dispatchSource="automatic-publication", do not spawn if revisionChanged or superseded is true, the request is settled, or nativeRun already exists; report that status without preparing a replacement or retrying in a loop. Otherwise follow the plugin native-execution reference to launch independent native background reviewers for these exact IDs and bind their actual launches. Each child first reads its full request and stops before investigation or binding if that new unbound automatic request is already obsolete. Immutable checkpoint pins never authorize switching to current files. Explicit manual historical reviews and already bound reviewers retain their normal execution and settlement. Do not prepare another batch, wait for reviews, busy-poll, or block the user task. If the host cannot spawn native children, report that capability limitation; a queued notice is not a running reviewer.',
      ].join('\n\n'))
      inputUnavailable = result?.accepted !== true && result?.notSubmitted === true
      await reduce((_queue, state) => {
        state.nativeDelivery = inputUnavailable
          ? { checkpoint: target.checkpoint, target, status: 'prepared-unavailable', requests: refs }
          : { checkpoint: target.checkpoint, status: result?.accepted === true ? 'queued' : 'delivery-unknown', requests: refs }
      })
    } catch (error) { inputUnavailable=true; onError(error) }
    finally {
      try {
        // Before the attempt, an access or preparation failure is known not
        // to have delivered anything. Resume only on a later lifecycle event.
        if (unsent) await reduce((_queue, state) => {
          if (state.nativeDelivery?.status === 'preparing' && state.nativeDelivery.checkpoint === unsent.checkpoint) state.nativeDelivery = unsent
        })
        // The final queue read still owns storage. Keep close() joined until
        // every drain operation is done, not merely the transport callback.
        // A definite setup failure waits for an ordinary later lifecycle trigger;
        // do not turn prepared-unavailable's zero delay into a retry loop.
        if (!closed && !inputUnavailable && !feedback?.waitForChange) {
          const next = await pending()
          if (!closed && next.size && await canDispatch()) schedule(Math.max(next.delay,(feedback?.notBefore??0)-Date.now(),0))
        }
      } finally { draining = false }
    }
  }
  return {
    notify(_context = '', workspace) {
      const next = tail.then(async () => {
        if (closed || !workspace?.checkpoint || !(await project.refreshAccess()).writable) return
        await reviews.reconcileAutomaticReviews?.()
        const policy = await getPolicy()
        const revision = await reviews.publishedRevision(workspace.checkpoint)
        const admitted = await reduce(queue => {
          queue.configure(policy)
          // Provenance belongs to admission, not the policy at later drain or
          // retry time. The existing queue persists this exact target unchanged.
          return queue.publish({ checkpoint: workspace.checkpoint, revision, context: '', exactPublication: true,
            ...(policy.mode==='auto'?{dispatchSource:'automatic-publication'}:{}) }, Date.now())
        })
        if (!closed && admitted) await schedulePending()
      })
      tail = next.catch(() => {})
      return next
    },
    async configure() { await schedulePending() },
    async resumePending() { await schedulePending() },
    async resumeAutomatic() { await schedulePending() },
    async close() {
      closed = true; clearTimeout(timer)
      clock.close()
      await tail
      while (draining) await new Promise(resolve => setTimeout(resolve, 10))
    },
  }
}
