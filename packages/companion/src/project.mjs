/** One explicit project and one explicit Host conversation, using existing Core. */
import { readFile, writeFile, mkdir, readdir, stat, realpath, rm } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import {
  DESIGN_INTERACTIVE_GUIDANCE, DesignProjectRegistry, reconstructionContractPrompt,
  DesignProjectManager, DesignFilesStore, DesignWriteSettlementError, GitVersioning, DesignJournalStorage, DesignExecutionHandoffJournal, nodeDesignProjectSpawn,
  openRegularFile, resolveConfinedFilePath, digestRegularFile, fingerprintRegularFile, readRegularFileBounded,
  PANEL_ARTIFACT_MAX_BYTES, applyPanelEdit, buildPanelSaveNote, parsePanelSaveInput, DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE, projectWorktreeDisplay, projectWorktreeDesign, validateSkillDesign, validatorFromSchemaYaml,
  deriveCurrentDesignExecutionGate, deriveDesignContinuation, pendingMustEditAuthorityForSave, latestRelevantChange, projectBundleExecutionOutcome,
  parseSchemaYaml, resolveAutoPanel, assertResolvedAutoPanelSave, retainResolvedAutoPanel,
  autoPanelGenerationPrompt, publishAutoPanelComponents,
  sameProjectContentPin, projectKitContentHash,
  ensureProjectKit,
  readDesignGit, projectKitResource, operateExperience,
  DesignRevisitJournal, parseDesignRevisitChange, designProjectRecordsRoot, commitDesignProjectRecords,
} from '../../core/lib/index.js'
import { createCompanionContentLibrary } from './content-library.mjs'
import { MAIN_DESIGN_RETURN_GUIDANCE } from './model-response.mjs'
import { createAutoPanelTickets } from './auto-panel-tickets.mjs'
import { nativeExecutionContract } from './native-execution-contract.mjs'
import { createSavedContinuation } from './saved-continuation.mjs'

const optionalRead = async (path, encoding) => {
  try { return await readFile(path, encoding) } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}
export const companionFs = {
  openRead: openRegularFile, digestFile: digestRegularFile, fingerprintFile:fingerprintRegularFile, readBytesBounded: readRegularFileBounded,
  readText: path => optionalRead(path, 'utf8'), readBytes: path => optionalRead(path),
  readResource: async path => {
    const bytes = await optionalRead(path)
    return bytes === undefined ? undefined : projectKitResource(path, bytes)
  },
  writeText: (path, text) => writeFile(path, text, 'utf8'), writeBytes: writeFile,
  ensureDir: path => mkdir(path, { recursive: true }), removeFile: path => rm(path),
  listDir: readdir, isDirectory: async path => (await stat(path)).isDirectory(),
  realPath: realpath,
}
const gitSpawn = nodeDesignProjectSpawn

// Reconstruction changes the handoff for this invocation, never the pinned Bundle or its placement.
const executionFor = (skill, reconstruct = false) => ({
  ...skill.execution, mode: skill.execution.mode ?? 'subagent', ...(reconstruct ? { handoff: 'none' } : {}),
})

// One projection of the actual project-owned Kit for native discovery and
// project entry. Methods and manifests remain available through their owners.
export function projectKitInteractionContext(kit, kitRoot, { entry = false } = {}) {
  return { mindset: kit.name, version: kit.version, kitContentHash: projectKitContentHash(kit), runMode: kit.runMode,
    interactionGuidance: kit.runMode === 'interactive' ? DESIGN_INTERACTIVE_GUIDANCE : undefined,
    mindsetMethod: kit.sourceLocation?.mindsetPath ?? join(kit.sourceRoot ?? kitRoot, 'mindset.md'),
    ...(entry ? { mindsetContent: kit.mindset } : {}),
    skills: kit.skills.map(skill => ({ id: skill.name, description: skill.description,
      ...(entry ? { title: skill.title, label: skill.label } : { manifest: skill.metadata.skillManifest }),
      execution: executionFor(skill) })) }
}

export async function openCompanionProject({ projectRoot, kitRoot, stateRoot, connection, getConnectionPath, statusEntryPath, trustedContentSources, workbuddyProducer = false, getMainAssessmentContext, nativeCwd, transcriptPath, onPublished, onHandoffConsumed }) {
  const manager = new DesignProjectManager()
  let project = await manager.open(projectRoot)
  const fs = companionFs
  const contentLibrary = createCompanionContentLibrary({ fs, kitRoot, stateRoot, trustedContentSources })
  // Identity errors remain fatal even when a project's editable Kit is broken.
  const refreshIdentity = async (displayOnly = false) => {
    const current = displayOnly ? await manager.readMetadata(projectRoot) : await manager.open(projectRoot)
    if (current.metadata.id !== project.metadata.id) throw new Error('Project identity changed. Reopen the Companion explicitly.')
    return current
  }
  let definition, kitReload, access
  let projection, displayProjection, fingerprintJob, fingerprintFailure, continuationCache, publishedSnapshot
  const observeDefinition = async (current, displayOnly) => {
    const pin = current.metadata.kit
    let resolved, error
    if (pin) {
      try {
        resolved = await ensureProjectKit(projectRoot, {
          previous: definition, displayOnly,
          loadSource: () => {
            if (displayOnly) throw new Error('Project design_kit is missing. Restore its files or initialize the Kit before use.')
            return contentLibrary.resolveExactProject(pin)
          },
        })
        if (resolved.kit.name !== pin.name) throw new Error(`Expected Kit ${pin.name}, found ${resolved.kit.name} in design_kit.`)
      } catch (cause) {
        resolved = undefined
        error = String(cause.message ?? cause)
      }
    }
    if (resolved?.revision !== definition?.revision || !sameProjectContentPin(pin, project.metadata.kit)) {
      projection = displayProjection = continuationCache = publishedSnapshot = fingerprintFailure = undefined
    }
    project = current
    definition = resolved
    if (error !== undefined) kitReload = { status: 'rejected', error }
    else if (!kitReload || kitReload.revision !== resolved?.revision || kitReload.status === 'rejected') {
      kitReload = { status: 'ready', revision: resolved?.revision }
    }
    access = !pin ? { mode: 'unconfigured', writable: false }
      : { mode: resolved ? 'writable' : 'recovery', writable: !!resolved, kit: { ...pin } }
    return access
  }
  await observeDefinition(project, false)
  const assertWritable = () => {
    if (access.writable) return definition.kit
    throw new Error(access.mode === 'unconfigured'
      ? 'No Kit is active. Select a mindset in the native Design command before starting Bundle work; this Panel can remain open.'
      : `The project's Kit ${access.kit.name} is unavailable. ${kitReload.error}`)
  }
  const refreshAccess = async (displayOnly = false) => observeDefinition(await refreshIdentity(displayOnly), displayOnly)
  const requireWritable = async () => { await refreshAccess(); return assertWritable() }
  const scope = new AsyncLocalStorage()
  let tail = Promise.resolve()
  const mutate = operation => {
    if (scope.getStore()) return operation()
    const result = tail.then(() => scope.run(true, operation))
    tail = result.then(() => {}, () => {})
    return result
  }
  const store = new DesignFilesStore(fs, new GitVersioning(nodeDesignProjectSpawn, project.root, 'design_files'), project.designFilesRoot, {
    read: operation => operation(), mutate,
  })
  const journal = new DesignJournalStorage(join(stateRoot, project.metadata.id))
  const revisit = new DesignRevisitJournal(new DesignJournalStorage(join(designProjectRecordsRoot(project.root), 'journal'), {}, {
    projectRoot: project.root,
    afterAppend: file => commitDesignProjectRecords({ projectRoot: project.root,
      paths: [relative(project.root, file).replaceAll('\\', '/')], message: 'Record project revisit agreement' }),
  }))
  const handoffs = new DesignExecutionHandoffJournal(journal)
  const journalId = `${connection.host ?? 'codex'}:${connection.threadId}`
  // A replay returns the previous receipt without appending a second fact.
  // Start background work outside the writer's reentrant mutation scope.
  const recordDesignChange = async (data, expectedRevision) => {
    const result = await journal.atomicMutate(journalId, current =>
      expectedRevision === undefined || current.revision === expectedRevision
        ? { type: 'design/changed', data } : undefined)
    if (result.changed && !data.historicalPanel) scope.exit(() => onPublished?.(data.commit))
    return result
  }
  const readLifetime = new AbortController()
  const pendingDiffs = new Map()
  const savedContinuation = createSavedContinuation({ stateRoot, projectId: project.metadata.id, projectRoot: project.root,
    host: connection.host ?? 'codex', threadId: connection.threadId, nativeCwd, transcriptPath })
  const notificationKitHash = (current = project) => createHash('sha256').update(JSON.stringify(current.metadata.kit ?? null)).digest('hex')
  const saves = new Map()
  const requireSkill = (kit, name) => {
    const skill = kit.skills.find(item => item.name === name)
    if (!skill) throw new Error('Unknown Bundle in the project Kit.')
    return skill
  }
  const requireArtifact = path => {
    if (typeof path !== 'string' || !path.includes('/')) throw new Error('Expected a Bundle-owned relative path.')
    return path // Core read/write confinement validates traversal and symlinks.
  }
  const autoContext = (kit, workspace, skill) => ({
    kit: kit.name, kitVersion: String(kit.version), bundle: skill.name, bundleVersion: String(skill.version),
    schema: parseSchemaYaml(skill.metadata.schemaYaml), state: workspace.design[skill.name]?.state,
    artifacts: Object.fromEntries(Object.entries(workspace.artifactFiles).filter(([path]) => path.startsWith(`${skill.name}/`)
      && path !== `${skill.name}/${skill.name}.json` && !path.includes('/attachments/')).slice(0, 30)),
  })
  const autoRoots = () => ({ definitionRoot: project.root, cacheRoot: join(stateRoot, project.metadata.id) })
  const autoTickets = createAutoPanelTickets({
    session: journalId, mutate, prompt: autoPanelGenerationPrompt,
    inspect: async name => {
      const workspace = await api.readWorkspace()
      const kit = assertWritable()
      const skill = requireSkill(kit, name)
      if (skill.metadata.skillManifest?.presentation?.mode !== 'auto' || skill.metadata.skillManifest.runtime !== undefined) {
        throw new Error('auto panel: generation is unavailable for this Bundle')
      }
      if (workspace.access.mode !== 'writable') throw new Error('auto panel: project is read-only')
      const context = autoContext(kit, workspace, skill)
      if (!context.state || typeof context.state !== 'object' || Array.isArray(context.state)) throw new Error('auto panel: saved state unavailable')
      return { projectId: project.metadata.id, definitionRevision: definition.revision,
        sourceRevision: workspace.worktreeRevision, context, resolved: await resolveAutoPanel(autoRoots(), context) }
    },
    publish: (current, components) => publishAutoPanelComponents(autoRoots().cacheRoot, current.context, components),
  })
  const api = {
    inlineMainState: connection.inlineMainState === true,
    get publicationSource() { return journalId },
    readDesignJournal() { return journal.read(journalId) },
    // Read after the Panel mutation, including its authoritative handoff consumption.
    pendingReviewHandoff(invocationId) {
      if (!invocationId) return
      return mutate(async () => {
        const { records, snapshot } = await journal.read(journalId)
        const change = records.findLast(row => row.type === 'design/changed' && row.data.origin === 'agent'
          && row.data.execution?.invocationId === invocationId)?.data
        if (!change?.commit || !definition || change.kit !== definition.kit.name
          || change.version !== definition.kit.version || change.execution.stateStatus !== 'pending') return
        const { handoff } = change.execution
        if (handoff === 'must_edit' && snapshot.consumedExecutionHandoffs.some(item =>
          item.invocationId === invocationId && item.pin.stateRevision === change.commit)) return
        return handoff
      })
    },
    async projectRevisit(params = {}) {
      if (params.action === 'read') {
        await refreshIdentity(true)
        const state = await revisit.read()
        await refreshIdentity(true)
        return state
      }
      const change = parseDesignRevisitChange(params)
      return mutate(async () => {
        const current = await new DesignProjectManager().open(projectRoot)
        if (current.metadata.id !== project.metadata.id) throw new Error('The selected Design Project changed before saving the revisit agreement.')
        return change.action === 'remember' ? revisit.remember(change.agreement) : revisit.resolve(change)
      })
    },
    get project() { return project }, get installedKit() { return definition?.kit }, get kit() { return assertWritable() }, store, refreshIdentity, refreshAccess, requireWritable, contentLibrary,
    get definitionRevision() { return definition?.revision },
    mutateKnowledge: mutate,
    mutateAssessment: mutate,
    closeReads() { readLifetime.abort(new Error('Project reader closed.')) },
    retryResourceVerification() { if (readLifetime.signal.aborted) throw Error('Project reader closed.'); fingerprintFailure = undefined; return { pending: true } },
    async readGit(params, signal) {
      signal?.throwIfAborted()
      const opened = await refreshIdentity()
      const result = await readDesignGit({
        git: new GitVersioning(gitSpawn, opened.root),
        projectId: opened.metadata.id,
        status: currentSignal => new DesignProjectManager().status(opened, currentSignal),
      }, params, signal)
      await refreshIdentity()
      signal?.throwIfAborted()
      return result
    },
    prepareAutoPanel: request => autoTickets.prepare(request),
    submitAutoPanel: request => autoTickets.submit(request),
    async reloadKit() {
      return mutate(async () => {
        const previous = definition?.revision
        await refreshAccess()
        if (kitReload.status !== 'rejected') kitReload = { status: previous !== definition?.revision ? 'updated' : 'unchanged', revision: definition?.revision }
        return { ...kitReload }
      })
    },
    async experience(params) {
      return mutate(async () => {
        await requireWritable()
        return { ...await operateExperience(store, params), designFiles: project.designFilesRoot }
      })
    },
    async prepareBundle({ skill: name, reconstruct = false, reconstruction_source_root: source }) {
      if (typeof reconstruct !== 'boolean') throw new Error('reconstruct must be a boolean.')
      if (reconstruct && (typeof source !== 'string' || !source.trim())) throw new Error('reconstruct=true requires reconstruction_source_root.')
      if (!reconstruct && source !== undefined) throw new Error('reconstruction_source_root requires reconstruct=true.')
      const evidence = reconstruct
        ? await new DesignProjectRegistry({ stateRoot: join(stateRoot, 'project-management', 'registry'), manager }).inspectReconstructionSource(source)
        : undefined
      const kit = await requireWritable()
      const skill = requireSkill(kit, name)
      const execution = executionFor(skill, reconstruct)
      const executionContract = nativeExecutionContract({ host: connection.host ?? 'codex', mode: execution.mode, inlineMainState: api.inlineMainState,
        skill: name, projectRoot: project.root, designFiles: project.designFilesRoot, kitRoot: kit.sourceRoot, stateRoot, cliEntry: statusEntryPath })
      const method = evidence ? [
        `Read-only reconstruction evidence: ${JSON.stringify(evidence.sourceRoot)}. Keep this exact boundary for delegated work.`,
        `Pass reconstruct=true to ${execution.mode === 'main' ? 'design_begin_main_bundle' : 'design_register_run for this Producer'}. This invocation has no ordinary handoff. Use completion validation for publication and report real blockers through the existing failure path.`,
        'Use native file operations for copy within the supplied source and Bundle ownership boundaries. Only run referenced Bundle scripts, never evidence code.',
        reconstructionContractPrompt(skill, kit.resources),
      ].join('\n\n') : `# Current project Bundle method (unaltered)\n\n${skill.content}`
      return { skill: name, version: skill.version, kit: { name: kit.name, version: kit.version },
        designFiles: project.designFilesRoot, resources: skill.resourceRoot ?? join(kitRoot, 'skills', name),
        mindset: kit.sourceLocation?.mindsetPath ?? join(kit.sourceRoot ?? kitRoot, 'mindset.md'), executionContract,
        definitionRevision: definition.revision,
        ...(evidence ? { reconstruct: true, reconstruction_source_root: evidence.sourceRoot } : {}),
        method: `${executionContract.instructions}\n\n${method}`,
        host: `${connection.host ?? 'codex'}-native`,
        execution,
      }
    },
    async settleBundle({ skill: name, invocationId, scope = 'completion', outcome, definitionRevision, recover = false, reconstruct, stateBase, designState }) {
      return mutate(async () => {
        const kit = await requireWritable()
        const skill = requireSkill(kit, name)
        if (typeof invocationId !== 'string' || !/^[\w.-]{1,128}$/.test(invocationId)) throw new Error('Exact invocation ID required.')
        const audit = ['failed', 'cancelled', 'no-progress'].includes(outcome)
        const expectedHead = recover || !audit ? await store.head() : undefined
        // Only an interrupted native finish needs discovery. The Git record
        // owns the result even when the local binding or Journal write failed.
        const prior = recover && expectedHead && await store.readLatestInvocationOutcomeForSkillAt(expectedHead, { skill: name, invocationId })
        if (prior && prior.outcome !== (outcome ?? (scope === 'state' ? 'pause' : 'complete'))) {
          throw new Error('Bundle invocation already settled with another outcome.')
        }
        const restoreDiff = async receipt => {
          try {
            const diff = await store.diffCommit(receipt.commit)
            return audit ? { ...receipt, change: diff.length ? 'changed' : 'unchanged' } : { ...receipt, diff }
          } catch (error) {
            throw new DesignWriteSettlementError(receipt, error, 'diff')
          }
        }
        if (audit) return prior ? restoreDiff({ commit: prior.commit }) : store.auditInvocation(name, { eventId: invocationId, outcome })
        const checkDefinition = () => {
          if (definitionRevision !== undefined && definitionRevision !== definition.revision) throw new Error('The project Bundle definitions changed during this invocation. Re-read the current method and repair the existing files before starting another invocation.')
        }
        checkDefinition()
        if (!['state', 'completion'].includes(scope)) throw new Error('Invalid validation scope.')
        // A state-only executor publication is a user handoff. Panel edits use savePanel.
        const { handoff } = executionFor(skill, reconstruct)
        if (scope === 'state' && handoff === 'none') {
          throw new Error(reconstruct ? 'Reconstruction has no human handoff and cannot pause.' : 'This Bundle has no manifest handoff and cannot pause.')
        }
        const canonical = `${name}/${name}.json`
        const publication = { skill: name, bundleVersion: skill.version, invocationId,
          stateStatus: scope === 'state' ? 'pending' : 'complete', handoff: scope === 'state' ? handoff : 'none', outcome: scope === 'state' ? 'pause' : 'complete' }
        const settleEvent = async event => {
          const history = await journal.read(journalId)
          const recorded = event.commit && history.records.find(record => record.type === 'design/changed'
            && record.data?.commit === event.commit && record.data?.skill === name && record.data?.origin === 'agent')
          if (recorded) {
            if (!isDeepStrictEqual(recorded.data.state, event.state)) throw new Error('Committed design event was reused with different facts.')
            return
          }
          if (prior && !await store.isCurrentPublicationAt(event.commit, expectedHead, name)) {
            return { stage: 'journal', state: 'superseded',
              message: 'A newer project revision superseded this commit. Its missing Journal entry was not applied.' }
          }
          await recordDesignChange({
            kit: kit.name, version: kit.version, skill: name, state: event.state, origin: 'agent',
            execution: { invocationId, stateStatus: publication.stateStatus, handoff: publication.handoff },
            ...(event.commit ? { commit: event.commit } : {}), panelYaml: skill.metadata.panelYaml, skillManifest: skill.metadata.skillManifest,
          })
        }
        if (prior) {
          const { commit } = prior
          const saved = await store.readPublishedExecutionAt(commit)
          if (!isDeepStrictEqual(saved, publication)) throw new Error('Committed publication does not match the original execution.')
          const receipt = { commit, state: JSON.parse(await store.readTextAt(commit, canonical)) }
          if (designState !== undefined && !isDeepStrictEqual(designState, receipt.state)) throw new Error('Committed publication has different Design state.')
          try {
            const recovery = await settleEvent(receipt)
            if (recovery) return { ...receipt, publication, recovery }
          } catch (error) { throw new DesignWriteSettlementError(receipt, error) }
          return { ...await restoreDiff(receipt), publication }
        }
        // Only the bound main Bundle can supply its own JSON. Leave native artifacts
        // alone and never overwrite a draft or a newer Panel edit.
        const inline = designState !== undefined
        const original = await store.readWorktreeText(canonical)
        if (inline && (!api.inlineMainState || !stateBase || original !== await store.readTextAt(stateBase, canonical))) {
          throw new Error('Design state changed or has unpublished edits. Re-read the current Bundle before publishing.')
        }
        const canonicalText = inline ? JSON.stringify(designState, null, 2) + '\n' : original
        const state = canonicalText && JSON.parse(canonicalText)
        if (!state) throw new Error('Canonical Design JSON is missing.')
        const artifacts = Object.create(null)
        for (const path of await store.listWorktreePaths()) {
          if (path.startsWith(`${name}/`) && path !== canonical) artifacts[path] = await store.readWorktreeBytes(path)
        }
        const files = { canonicalText, artifacts, ownedArtifacts: Object.keys(artifacts) }
        const issues = await validateSkillDesign(skill, state, {
          scopes: scope === 'state' ? ['state'] : ['state', 'completion'],
          files,
          artifactText: path => store.readWorktreeText(path),
          sourceTextAt: (revision, path) => store.readTextAt(revision, path),
        })
        if (issues.length) throw new Error(JSON.stringify(issues))
        await requireWritable()
        checkDefinition()
        const settlement = await store.write(name, state, { origin: 'agent', ...files, publication,
          expectedHead: inline ? stateBase : expectedHead, syncPreparedBytesToWorktree: inline, settleEvent,
          ...(inline ? { worktreeSource: new Map([...Object.entries(artifacts), [canonical, original]]) } : {}),
        })
        return { ...settlement, publication }
      })
    },
    async readWorkspace({ displayOnly = false, presentationOnly = false } = {}) {
      return mutate(async () => {
      const currentAccess = await refreshAccess(displayOnly)
      const kit = definition?.kit
      const kitRevision = definition?.revision
      const skills = currentAccess.writable ? kit.skills : []
      const accessKey = JSON.stringify(currentAccess)
      let checkpoint, publicationError
      try { checkpoint = displayOnly ? await store.pollHead() : await store.head() }
      catch (error) {
        if (!displayOnly) throw error
        publicationError = String(error.message ?? error)
      }
      const history = await journal.read(journalId)
      let publication = publishedSnapshot
      try {
        if (!publication || checkpoint !== publication.checkpoint) {
          const states = {}
          const experienceFiles = {}
          let totalBytes = 0, count = 0
          if (checkpoint) for (const path of await store.projectFiles().listPathsAt(checkpoint)) {
            if (path.startsWith('scenarios/')) experienceFiles[path] = checkpoint
          }
          if (checkpoint) for (const path of await store.listPathsAt(checkpoint)) {
            const parts = path.split('/')
            if (parts.length !== 2 || parts[1] !== `${parts[0]}.json`) continue
            const text = await store.readBytesAt(checkpoint, path, undefined, 1024 * 1024).then(bytes => bytes === undefined ? undefined : Buffer.from(bytes).toString('utf8'))
            const bytes = Buffer.byteLength(text ?? '')
            totalBytes += bytes
            if (++count > 128 || bytes > 1024 * 1024 || totalBytes > 8 * 1024 * 1024) throw new Error('Published Bundle snapshot exceeds display limits')
            const state = JSON.parse(text)
            if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Invalid published Bundle state')
            states[parts[0]] = { state, origin: 'agent' }
          }
          // A review or score can advance Git without changing the published
          // Bundle states used by the file projection. Keep the real checkpoint
          // for journal, scenario and evidence checks.
          const stateRevision = isDeepStrictEqual(publication?.states, states) ? publication.stateRevision : checkpoint
          publication = { checkpoint, stateRevision, states, experienceFiles }
        }
      } catch (error) {
        if (!displayOnly) throw error
        publicationError = String(error.message ?? error)
        checkpoint = undefined
      }
      const baseRevision = `${publicationError ? '' : publication.stateRevision ?? ''}\u0000${kitRevision}`
      const display = presentationOnly ? await projectWorktreeDisplay(store, publicationError ? {} : publication.states,
        skills, baseRevision, displayProjection?.accessKey === accessKey ? displayProjection : undefined, readLifetime.signal) : undefined
      if (display) displayProjection = { ...display, accessKey }
      const exactCached = display && projection?.kind === 'exact' && projection.accessKey === accessKey
        && projection.baseRevision === baseRevision && projection.metadataFingerprint === display.metadataFingerprint
      const nextProjection = presentationOnly ? exactCached ? projection : display : await projectWorktreeDesign(store,
        publicationError ? {} : publication.states, skills, baseRevision, projection?.accessKey === accessKey ? projection : undefined, readLifetime.signal)
      const verificationKey = `${accessKey}:${baseRevision}:${nextProjection.metadataFingerprint}`
      if (presentationOnly && !exactCached && !fingerprintJob && fingerprintFailure?.key !== verificationKey && !readLifetime.signal.aborted) {
        // First paint never waits for media hashing. One task per project, no
        // mutation fence held; the next read verifies the complete metadata key.
        const job = { key: verificationKey }
        fingerprintJob = job
        setImmediate(async () => {
          try {
            const result = await projectWorktreeDesign(store, publicationError ? {} : publication.states, skills,
              baseRevision, projection?.accessKey === accessKey ? projection : undefined, readLifetime.signal)
            if (!readLifetime.signal.aborted && result.metadataFingerprint === nextProjection.metadataFingerprint) {
              projection = { ...result, accessKey }
              fingerprintFailure = undefined
            }
          } catch (error) {
            if (!readLifetime.signal.aborted) fingerprintFailure = { key: verificationKey, error: String(error.message ?? error) }
          } finally { if (fingerprintJob === job) fingerprintJob = undefined }
        })
      }
      const artifactFiles = Object.fromEntries([...nextProjection.fileDigests].map(([path, digest]) => [path, digest.sha256]))
      const autoPanelManifests = {}, autoPanelDefinitions = {}
      for (const skill of skills) {
        if (skill.metadata.skillManifest?.presentation?.mode !== 'auto' || nextProjection.kind !== 'exact') continue
        const state = nextProjection.design[skill.name]?.state
        if (!state || typeof state !== 'object' || Array.isArray(state)) continue
        const context = {
          kit: kit.name, kitVersion: String(kit.version), bundle: skill.name, bundleVersion: String(skill.version),
          schema: parseSchemaYaml(skill.metadata.schemaYaml), state,
          artifacts: Object.fromEntries(Object.entries(artifactFiles).filter(([path]) => path.startsWith(`${skill.name}/`)
            && path !== `${skill.name}/${skill.name}.json` && !path.includes('/attachments/')).slice(0, 30)),
        }
        const resolved = await resolveAutoPanel({ definitionRoot: project.root, cacheRoot: join(stateRoot, project.metadata.id) }, context)
        if (resolved.status === 'ready') {
          autoPanelManifests[skill.name] = JSON.stringify(resolved.manifest)
          autoPanelDefinitions[skill.name] = { origin: resolved.origin, definitionRevision: resolved.definitionRevision, sourceChanged: resolved.sourceChanged }
        } else if (resolved.status === 'incompatible') autoPanelDefinitions[skill.name] = { error: resolved.reason }
      }
      const key = `${accessKey}:${checkpoint}:${history.snapshot.revision}:${kitRevision}`
      let continuations = !publicationError && continuationCache?.key === key ? continuationCache.value : undefined
      if (continuations === undefined) {
        continuations = []
        try {
          if (!publicationError && checkpoint) for (const skill of skills) {
            const gate = await deriveCurrentDesignExecutionGate({ projectId: project.metadata.id, records: history.records,
              kit, skill, stateRevision: checkpoint, state: publication.states[skill.name]?.state,
              store, signal: new AbortController().signal })
            if (gate?.kind === 'user_continue') {
              // The published invocation owns the action. Only edits to this
              // Bundle can update its display order and invalidate old choices.
              const owner = latestRelevantChange(history.records, kit, skill, 'agent')
              const journalRevision = owner?.data.execution?.invocationId === gate.invocationId
                ? latestRelevantChange(history.records, kit, skill)?.revision : undefined
              continuations.push(deriveDesignContinuation({ gate, title: skill.title, journalRevision }))
            }
          }
        } catch (error) {
          if (!displayOnly) throw error
          publicationError = String(error.message ?? error)
          continuations = []
        }
      }
      if (JSON.stringify(await refreshAccess(displayOnly)) !== accessKey || kitRevision !== definition?.revision) throw new Error('Project Kit changed while reading workspace')
      // No partially assembled shared arrays across await boundaries. A late
      // older read may replace a cache hint, but never another response's facts.
      if (nextProjection.kind === 'exact') projection = { ...nextProjection, accessKey }
      if (!publicationError) {
        publishedSnapshot = publication
        continuationCache = { key, value: continuations }
      }
      let savedContinuations = [], savedNotificationError
      try { savedContinuations = await savedContinuation.snapshot({ kitHash: notificationKitHash() }) }
      catch { savedNotificationError = '保存后的通知状态不可读；设计文件仍以 Git/DesignJournal 为准，请在原会话核对，不要盲目重发。' }
      return {
        projectId: project.metadata.id, projectName: project.metadata.name, projectPath: project.root,
        kitReload: { ...kitReload },
        checkpoint: checkpoint ?? null, worktreeRevision: nextProjection.kind === 'exact' ? nextProjection.revision : null,
        ...(presentationOnly ? {
          displayRevision: display.revision, artifactVersions: display.fileVersions,
          resourceErrors: display.displayErrors,
          evidenceVerification: exactCached ? 'ready' : fingerprintFailure?.key === verificationKey ? 'unavailable' : 'pending',
          ...(fingerprintFailure?.key === verificationKey ? { evidenceVerificationError: fingerprintFailure.error } : {}),
        } : {}),
        experienceFiles: publicationError ? {} : publication.experienceFiles,
        ...(nextProjection.kind === 'exact' ? { evidenceWorktreeRevision: nextProjection.evidenceRevision } : {}),
        artifactFiles, autoPanelManifests, autoPanelDefinitions, autoPanelStates: autoTickets.states(),
        executionRevision: 0, executionAttempts: [],
        access: publicationError && currentAccess.writable
          ? { mode: 'recovery', writable: false, kit: currentAccess.kit } : currentAccess,
        ...(publicationError ? { publicationError } : {}),
        journalRevision: history.snapshot.revision ?? 0, design: nextProjection.design,
        continuations, savedContinuations, ...(savedNotificationError ? { savedNotificationError } : {}), clarity: { assessment: null, needsReassessment: false },
      }
      })
    },
    async retainAutoPanel({ projectId, skill: name, sourceRevision, definitionRevision }) {
      return mutate(async () => {
        if (projectId !== project.metadata.id) throw new Error('auto panel: project changed')
        const workspace = await this.readWorkspace()
        const kit = assertWritable()
        if (workspace.access.mode !== 'writable' || workspace.worktreeRevision !== sourceRevision) {
          throw new Error('auto panel: source changed or project is read-only')
        }
        const skill = requireSkill(kit, name)
        const manifest = skill.metadata.skillManifest
        if (manifest?.presentation?.mode !== 'auto' || manifest.runtime !== undefined) {
          throw new Error('auto panel: retention is unavailable for this Bundle')
        }
        const state = workspace.design[name]?.state
        if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('auto panel: current state is unavailable')
        return retainResolvedAutoPanel({
          roots: { definitionRoot: project.root, cacheRoot: join(stateRoot, project.metadata.id) },
          context: {
            kit: kit.name, kitVersion: String(kit.version), bundle: name, bundleVersion: String(skill.version),
            schema: parseSchemaYaml(skill.metadata.schemaYaml), state,
            artifacts: Object.fromEntries(Object.entries(workspace.artifactFiles).filter(([path]) => path.startsWith(`${name}/`)
              && path !== `${name}/${name}.json` && !path.includes('/attachments/')).slice(0, 30)),
          },
          definitionRevision,
        })
      })
    },
    async savePanel({ skill: name, state, artifacts = [], eventId }) {
      if (typeof eventId !== 'string' || !/^[\w-]{1,128}$/.test(eventId)) throw new Error('A stable save event ID is required.')
      const payload = JSON.stringify({ name, state, artifacts })
      const prior = saves.get(eventId)
      if (prior) {
        await refreshIdentity(true)
        if (prior.payload !== payload) throw new Error('Save event ID reused with different content.')
        return prior.promise
      }
      const promise = mutate(async () => {
        const kit = await requireWritable()
        const skill = requireSkill(kit, name)
        const auto = skill.metadata.skillManifest?.presentation?.mode === 'auto'
        if (auto) {
          if (skill.metadata.skillManifest?.runtime !== undefined) throw new Error('auto panel: unsupported runtime save contract')
          if (!artifacts || typeof artifacts !== 'object' || Array.isArray(artifacts)
            || Object.keys(artifacts).some(key => !['autoBefore', 'definitionRevision'].includes(key))
            || !Object.hasOwn(artifacts, 'autoBefore') || typeof artifacts.definitionRevision !== 'string') {
            throw new Error('auto panel: original state and retained definition revision are required')
          }
          const priorState = await store.readPublished(name)
          if (priorState === undefined) throw new Error('auto panel: published state unavailable')
          const history = await journal.read(journalId)
          const visible = await projectWorktreeDesign(store, history.snapshot.design ?? {}, kit.skills, await store.head() ?? '')
          // Exact retry is safe and delegated to the existing save-event audit.
          if (!isDeepStrictEqual(priorState, state) || !await store.hasPanelSaveAudit(name, eventId)) await assertResolvedAutoPanelSave({
            roots: { definitionRoot: project.root, cacheRoot: join(stateRoot, project.metadata.id) },
            context: { kit: kit.name, kitVersion: String(kit.version), bundle: name, bundleVersion: String(skill.version),
              schema: parseSchemaYaml(skill.metadata.schemaYaml), state: priorState,
              artifacts: Object.fromEntries([...visible.fileDigests].filter(([path]) => path.startsWith(`${name}/`)
                && path !== `${name}/${name}.json` && !path.includes('/attachments/')).slice(0, 30).map(([path, digest]) => [path, digest.sha256])),
            }, before: artifacts.autoBefore, visibleState: visible.design[name]?.state, after: state,
            definitionRevision: artifacts.definitionRevision,
          })
          artifacts = []
        }
        const panelInput = parsePanelSaveInput(name, artifacts)
        const prepared = panelInput.artifacts ?? {}
        for (const path of Object.keys(prepared)) {
          if (!path.startsWith(`${name}/`) || path === `${name}/${name}.json`) throw new Error('Invalid owned artifact.')
        }
        const issues = await validateSkillDesign(skill, state, {
          scopes: ['state'],
          files: { artifacts: prepared },
          artifactText: path => store.readWorktreeText(path),
        })
        if (issues.length) throw new Error(JSON.stringify(issues))
        const handoffAt = (records, head) => pendingMustEditAuthorityForSave(records,
          kit.name, kit.version, name, head, commit => store.diffCommit(commit),
          (commit, head) => store.isCurrentPublicationAt(commit, head, name, undefined, 'handoff'),
          commit => store.hasPublishedStateAt(commit, name),
          commit => store.panelParentAt(commit))
        const pendingHandoff = skill.execution.handoff === 'must_edit'
          ? await handoffAt((await journal.read(journalId)).records, await store.head()) : undefined
        let authority
        let superseded = false
        let notificationPrepared = true
        try { await savedContinuation.prepare({ eventId, skill: name, payloadHash: createHash('sha256').update(payload).digest('hex'), kitHash: notificationKitHash() }) }
        catch (error) {
          if (error.code === 'CONTINUATION_CONFLICT') throw error
          notificationPrepared = false
        }
        const result = await applyPanelEdit(store, { skill: name, state,
          ...(Object.hasOwn(panelInput, 'before') ? { before: panelInput.before, beforeCheckpoint: panelInput.beforeCheckpoint } : {}),
        }, async event => {
          // Another connection can finish while we inspect Git. Re-evaluate
          // only the Journal decision once, without repeating the file save.
          let history = await journal.read(journalId)
          for (let attempt = 0; attempt < 2; attempt++) {
            const position = event.commit
              ? await store.panelSavePositionAt(event.commit, await store.head(), name) : 'current'
            if (position === 'superseded') { authority = undefined; superseded = true; return }
            authority = pendingHandoff
            if (event.commit && history.records.some(record => record.type === 'design/changed'
              && record.data?.commit === event.commit && record.data?.skill === name
              && record.data?.origin === 'panel')) return
            if (event.panelReplay && !authority && skill.execution.handoff === 'must_edit') {
              authority = await handoffAt(history.records, await store.panelParentAt(event.commit))
            }
            const saved = await recordDesignChange({
              ...(position === 'historical' ? { historicalPanel: true } : {}),
              kit: kit.name, version: kit.version, skill: name, state: event.state, origin: 'panel',
              ...(event.commit ? { commit: event.commit } : {}),
              panelYaml: skill.metadata.panelYaml, skillManifest: skill.metadata.skillManifest,
            }, history.revision)
            if (saved.changed) return
            history = saved.read
          }
          throw new Error('Design Journal changed during settlement. Retry the same event.')
        }, validatorFromSchemaYaml(skill.metadata.schemaYaml), prepared, undefined, undefined, { eventId, kind: 'panel-save' }).catch(async error => {
          if (error.code === 'PANEL_SAVE_CONFLICT' && notificationPrepared) {
            // Core rejected before writing, so this event has no uncertain save
            // to recover. Other failures retain their existing receipt state.
            try { await savedContinuation.discardPreparing(eventId) } catch { /* Preserve the canonical conflict. */ }
          }
          throw error
        })
        // Replay the earliest real edit on uncertain saves; audit-only commits
        // never become release authority merely because Git HEAD advanced.
        const releasedPanelRevision = authority?.panelStateRevision ?? (result.diff.trim() === '' ? undefined : result.commit)
        if (authority && releasedPanelRevision) {
          await handoffs.consume(journalId, { invocationId: authority.invocationId,
            pin: { invocationId: authority.invocationId, projectId: project.metadata.id,
              kitName: kit.name, kitVersion: kit.version, skillName: name, bundleVersion: skill.version,
              stateRevision: authority.stateRevision }, panelStateRevision: releasedPanelRevision })
          // An exact retry can consume a saved edit without publishing again.
          scope.exit(() => onHandoffConsumed?.())
        }
        const receipt = { commit: result.commit }
        if (superseded || result.superseded) receipt.superseded = true
        else pendingDiffs.set(eventId, result.diff)
        // The content publication is already durable. A delivery-metadata IO
        // error must not turn that success into a false "not saved" response.
        try { if (!notificationPrepared) throw Error('Notification metadata unavailable.'); await savedContinuation.saved(eventId, result.commit) }
        catch { return { ...receipt, notificationPersistence: 'unavailable' } }
        return receipt
      })
      // Coalesce concurrent calls only. A completed save may since have been
      // replaced by another window. The Git audit owns subsequent replays.
      saves.set(eventId, { payload, promise })
      try { return await promise } finally { saves.delete(eventId) }
    },
    async openMediaArtifact(path, signal) {
      await refreshIdentity(true)
      const relative = requireArtifact(path)
      const absolute = await resolveConfinedFilePath(project.designFilesRoot, relative)
      const file = await fs.openRead(absolute, signal)
      if (!file) return undefined
      const verify = async () => {
        await resolveConfinedFilePath(project.designFilesRoot, relative)
        await file.verify()
        await resolveConfinedFilePath(project.designFilesRoot, relative)
      }
      return { ...file, verify, async withDescriptor(operation) {
        await verify()
        const value = await file.withDescriptor(operation)
        await verify()
        return value
      }, async *chunks(start, end) {
        for await (const chunk of file.chunks(start, end)) {
          signal?.throwIfAborted()
          await resolveConfinedFilePath(project.designFilesRoot, relative)
          yield chunk
        }
      } }
    },
    async readBundleExecutionOutcome({ skill }) {
      await refreshAccess(true)
      requireSkill(assertWritable(), skill)
      const checkpoint = await store.head(readLifetime.signal)
      const latest = checkpoint && await store.readLatestInvocationOutcomeForSkillAt(checkpoint, skill, readLifetime.signal)
      return projectBundleExecutionOutcome(project.metadata.id, skill, checkpoint ?? null, latest, [])
    },
    async readArtifact({ path, revision, scope = 'design-files' }) {
      if (scope !== 'design-files' && scope !== 'scenarios') throw new Error('Unknown artifact scope')
      if (scope === 'scenarios' && !path?.startsWith('scenarios/')) throw new Error('Scenario path must be below scenarios/')
      const files = scope === 'scenarios' ? store.projectFiles() : store
      const worktree = revision === undefined || revision.startsWith('worktree:')
      await refreshIdentity(worktree)
      const content = worktree
        ? await files.readWorktreeText(requireArtifact(path), PANEL_ARTIFACT_MAX_BYTES)
        : await files.readBytesAt(revision, requireArtifact(path), undefined, PANEL_ARTIFACT_MAX_BYTES).then(bytes => bytes === undefined ? undefined : Buffer.from(bytes).toString('utf8'))
      return { found: content !== undefined, content: content ?? '' }
    },
    async readBinaryArtifact({ path, revision, scope = 'design-files' }) {
      if (scope !== 'design-files' && scope !== 'scenarios') throw new Error('Unknown artifact scope')
      if (scope === 'scenarios' && !path?.startsWith('scenarios/')) throw new Error('Scenario path must be below scenarios/')
      const files = scope === 'scenarios' ? store.projectFiles() : store
      const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' }
      const mediaType = types[path?.split('.').pop()?.toLowerCase()]
      if (!mediaType) throw new Error('Unsupported binary preview format.')
      const worktree = revision === undefined || revision.startsWith('worktree:')
      await refreshIdentity(worktree)
      const bytes = worktree
        ? await files.readWorktreeBytes(requireArtifact(path), 10 * 1024 * 1024)
        : await files.readBytesAt(revision, requireArtifact(path), undefined, 10 * 1024 * 1024)
      if (bytes?.length > 10 * 1024 * 1024) throw new Error('Preview exceeds 10 MiB.')
      return { found: bytes !== undefined, mediaType, base64: bytes ? Buffer.from(bytes).toString('base64') : '', byteLength: bytes?.length ?? 0 }
    },
    async sendPrompt({ text, requestId, saved, studio, verifyStudio }) {
      const initial = await refreshIdentity()
      if (typeof text !== 'string' || !text.trim()) throw new Error('Message is required.')
      if (/^\/(?:yugoo|design)(?:\s|$)/u.test(text)) throw new Error('Project management commands are not connected in this first companion slice. Use the bound project.')
      const kitHash = notificationKitHash(initial)
      const attempt = await savedContinuation.begin({ text, requestId, saved: studio ? [] : saved, kitHash })
      if (attempt.prior) return attempt.prior
      const notes = []
      let result, dispatched = false
      try {
      const kit = sameProjectContentPin(initial.metadata.kit, project.metadata.kit) ? definition?.kit : undefined
      // A real user_continue publication remains pending when its Panel is
      // edited. Reconstruct this at delivery time (including a reopen) from
      // the original owner's lifecycle rather than from business JSON.
      const continuationSkills = new Map((kit?.skills ?? []).filter(skill => skill.execution.handoff === 'user_continue')
        .map(skill => [skill.name, skill]))
      const awaiting = new Set()
      const affected = [...new Set(attempt.entries.map(entry => entry.skill))].filter(name => continuationSkills.has(name))
      if (affected.length) {
        try {
          const head = await store.head()
          let records
          for (const name of affected) {
            const skill = continuationSkills.get(name)
            const published = head ? await store.readLatestPublishedExecutionForSkillAt(head, name) : undefined
            const execution = published?.execution ?? latestRelevantChange(records ??= (await journal.read(journalId)).records, kit, skill, 'agent')?.data.execution
            if (execution?.stateStatus === 'pending' && execution.handoff === 'user_continue'
                && (!published || published.execution.bundleVersion === skill.version)) awaiting.add(name)
          }
        } catch { /* An unavailable lifecycle read must not prevent the saved-edit notification. */ }
      }
      for (const entry of attempt.entries) {
        const diff = pendingDiffs.get(entry.eventId) ?? (entry.commit ? await store.diffCommit(entry.commit) : '')
        const source = entry.commit && diff.trim() ? {
          project: initial.metadata.id, checkpoint: entry.commit, subsequent: notes.length > 0,
        } : undefined
        notes.push([entry.eventId, buildPanelSaveNote(entry.skill, diff, undefined, awaiting.has(entry.skill), source), diff])
      }
      // Resolve only when notifying: the server creates its private connection
      // file after opening the project. Never discover a latest/global binding.
      const connectionPath = getConnectionPath?.()
      const compactCliContext = ['codex', 'claude-code', 'qoder'].includes(connection.host) && connection.inputMode !== 'desktop'
      const assessment = getMainAssessmentContext && attempt.entries.length ? await getMainAssessmentContext(attempt.entries) : undefined
      const notificationProject = await refreshIdentity()
      if (notificationKitHash(notificationProject) !== kitHash) throw Error('Project Kit changed before notification. Reopen the current project.')
      if (studio) {
        if (typeof verifyStudio !== 'function') throw Error('Studio context must be verified by the bound service.')
        await verifyStudio()
      }
      dispatched = true
      const studioPrompt = studio ? [
        'Studio Kit/Bundle customization in this exact main conversation. This request concerns reusable authoring source, not the running Design Project or its Design Files.',
        `Working-copy target: ${JSON.stringify({ id: studio.id, expectedRevision: studio.expectedRevision, kind: studio.kind, title: studio.title, ...(studio.bundle ? { bundle: studio.bundle } : {}) })}. Read this exact copy with design_studio_customize before proposing changes; a changed revision or preview pin requires reopening, never guessing another target. For a Kit, include the exact selected preview Bundle pin only when this request has one. Kit-owned source authoring may omit it; never select a first or latest mount to fill an absent pin.`,
        ...(studio.context ? [`Current editing intent: ${JSON.stringify(studio.context)}. This is editor focus, not additional file/save authority. Read the current saved file through the exact working-copy tools; preserve human edits and ask for clarification if their intended scope is unclear.`] : []),
        'Read the installed design-bundle-creator skill for Bundle changes or design-kit-creator for Kit changes; use design-skill-creator when revising professional methods and output contracts. These are authoring methods; the working copy\'s SKILL.md describes execution of that Bundle and is not a substitute. Read relevant saved methods/contracts through the exact working-copy file list instead of guessing paths. For Panel/component changes, use design-component and design_list_panel_components to discover the actual installed vocabulary, then its exact name with reference=contract/docs/examples for parameters and guidance. If a required tool or authoring method is unavailable, report that limit rather than inventing APIs or component parameters.',
        `Use design_studio_customize with action prepareChanges and top-level authoringRequestId ${JSON.stringify(attempt.requestId)} so the same S2 candidate can be reviewed in Studio. Preparation does not save. Save only when the user explicitly authorizes it, using the same request and digest through saveChanges. Do not publish, install, edit the running Design Files, launch a Bundle/GRA, or create another model/session.`,
        ...(connectionPath ? [`Exact Companion connection file: ${JSON.stringify(connectionPath)}. Pass only this path to the tool; never read or expose its contents or choose a latest connection.`] : []),
        'If the customization tool is unavailable in this host, report that limitation. Message acceptance is not proof that authoring or saving completed.',
        text,
      ] : undefined
      result = await connection.send(studioPrompt ? studioPrompt.join('\n\n') : [
        ...(compactCliContext ? [
          `<yugoo-context>\nProject: ${notificationProject.metadata.name}\nDesign Files: ${notificationProject.designFilesRoot}\nKit: ${notificationProject.metadata.kit ? `${notificationProject.metadata.kit.name}@${notificationProject.metadata.kit.version}` : 'not selected'}; Access: ${access.mode}\n${connectionPath ? `Exact Companion connection file: ${JSON.stringify(connectionPath)}. Pass the path only; do not read its contents or discover another connection.` : ''}\nFor design work, follow installed Yugoo native-execution guidance for Bundle mode, saved files, U/S/T and GRA. Automatic GRA must not block foreground work; synchronous GRA requires the user's informed choice.\n</yugoo-context>`,
          ...(!access.writable ? ['Select an available Kit for an unconfigured project, or restore the exact pinned Kit for recovery. Do not start Bundle generation or reviews until workspace access is writable.'] : []),
        ] : [
        `Design Project: ${notificationProject.metadata.name}\nDesign Files: ${notificationProject.designFilesRoot}\nKit: ${notificationProject.metadata.kit ? `${notificationProject.metadata.kit.name}@${notificationProject.metadata.kit.version}` : 'not selected'}\nAccess: ${access.mode}`,
        ...(!access.writable ? ['Select an available Kit for an unconfigured project, or restore the exact pinned Kit for recovery. Do not start Bundle generation or reviews until workspace access is writable.'] : []),
        connection.host === 'workbuddy' && workbuddyProducer ? 'WorkBuddy supports serial foreground native Producers through its yugoo Skill bootstrap/register/resume sequence. Follow the exact declared Bundle execution mode. Workers remain unsupported; GRA follows the shared execution choice, not Bundle placement. Do not launch replacement models.' : connection.host === 'workbuddy' ? 'WorkBuddy adapter currently supports explicitly main-mode Bundles only. Native Producer/Worker execution is unavailable; do not launch replacements or change Bundle execution mode. Use the exact connection for main Bundle prepare/begin/finish and saved-state readback. GRA follows the separate shared execution choice.' : connection.host === 'qwenwork' ? 'Follow the QwenWork native-execution reference for the declared foreground Bundle path and GRA. Read this exact connection\'s design_status.hostCapabilities and reviewPolicy; only current ready capability and an authorized dispatch reference permit a background launch.' : 'Use the Design Panel plugin native-execution reference for Bundle work: native Producer/Worker subagents, not DSH-only tool names. GRA is never a prerequisite for foreground design work.',
        'Only for an explicit review request, if background GRA is unavailable or occupies this Host\'s main conversation, offer the user a choice: turn off automatic GRA while retaining manual checks, or accept this manual synchronous check here with a warning that it temporarily occupies the conversation. Until the user chooses, keep requests and policy unchanged. For explicit synchronous acceptance, follow design_recheck_reviews with executionMode="foreground" in the shared reference; do not require a native child or background proof. Manual checks remain available while automatic GRA is off. Never run synchronous GRA automatically.',
        ]),
        ...(saved === undefined && notes.length ? ['Each resumed panel shows only its last edit. Read the current saved panel for earlier decisions that still apply.'] : []),
        ...notes.map(([, note]) => note),
        ...(assessment ? [assessment] : []),
        ...(connectionPath && !compactCliContext ? [
          `Exact Companion connection file: ${JSON.stringify(connectionPath)}. Pass the path only; do not read, print, or copy its token or file contents. Never search for a latest/global connection.`,
          ...(statusEntryPath ? [`If design_status is not available in this host, use the existing installed CLI: node ${JSON.stringify(statusEntryPath)} call --connection ${JSON.stringify(connectionPath)} --request /absolute/temporary-status-request.json. The temporary request must contain {"method":"readWorkspace","params":{}}; inspect reviews and reviewPolicy once. Do not install tools or scan unrelated connections.`] : []),
        ] : []),
        ...(notes.length ? [...(assessment ? [] : [DESIGN_PANEL_SAVE_ASSESSMENT_GUIDANCE]), MAIN_DESIGN_RETURN_GUIDANCE,
          'Read design_status only when current review or Host capability evidence is needed. A due review is not an instruction to start another review or repeatedly ask for consent. Do not wait for background GRA, busy-poll, or automatically retry failed reviews.'] : []),
        ...(!compactCliContext ? ['Read the current Design Files when this notification has no save diff (for example after restarting the companion). File bytes are authoritative; do not reapply already saved edits.'] : []),
        text,
      ].join('\n\n'), { requestId: attempt.requestId, messageText: text, saved: attempt.entries.map(({ eventId, commit }) => ({ eventId, commit })) })
      } catch (error) {
        if (attempt.entries.length) await savedContinuation.settle(attempt.requestId, { accepted: false, status: 'unknown', notSubmitted: !dispatched || error?.notSubmitted === true })
        throw error
      }
      if (attempt.entries.length) await savedContinuation.settle(attempt.requestId, result)
      // A native transport may return held/refused/unknown without throwing.
      // Explicit queue acceptance retires this pending note, not an Agent turn.
      if (result?.accepted === true) {
        for (const [id, , diff] of notes) if (pendingDiffs.get(id) === diff) pendingDiffs.delete(id)
      }
      return result
    },
    async listSkills() {
      if ((await refreshAccess()).mode === 'unconfigured') return { skills: [] }
      return projectKitInteractionContext(assertWritable(), kitRoot)
    },
    async listProjects() {
      const current = await refreshIdentity()
      // An unavailable catalog must not hide the project being repaired.
      const available = definition && sameProjectContentPin(current.metadata.kit, project.metadata.kit)
        ? definition.kit : await contentLibrary.loadInstalled().catch(() => undefined)
      return { currentProjectId: current.metadata.id,
        projects: [{ projectId: current.metadata.id, name: current.metadata.name, root: current.root, updatedAt: current.metadata.createdAt, kit: current.metadata.kit }],
        mindsets: available ? [{ name: available.name, version: available.version }] : [] }
    },
  }
  return api
}
