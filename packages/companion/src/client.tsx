import { CONVERSATION_ACTIVITY_CSS } from '../../studio-ui/src/ConversationActivity.tsx'
import { Context } from '@deepseek-ai/cordis'
import { browserRandomUuid } from '../../panel/src/browser-uuid.ts'
import { alignConversationHeader } from './header-alignment.mjs'
import { browserTransport, companionView } from './browser-access.mjs'
import { CanvasFontRoot } from '../../panel/src/use-canvas-ui-font.mjs'
import { createRoot } from 'react-dom/client'
import { useCallback, useEffect, useState, useRef, useSyncExternalStore, type CSSProperties, type ReactElement } from 'react'
import { DesignWorkspace, ReviewPolicyControl, type DesignRuntime, type DesignWorkspaceControls } from '../../panel/src/client/workspace.tsx'
import { Button } from '../../panel/src/client/ported/ui/button.tsx'
import { createTrialPanelBridge, type TrialPanelBinding } from './trial-panel-bridge.ts'
import { NativePanelRegistry } from '../../panel/src/client/native-panel-registry.ts'
import { registerWebAppNativePanels } from '../../provider-web-app/src/client/packs/web-app.tsx'
import { DesignProjectSidebarEntry } from '../../panel/src/client/design-project-sidebar-entry.tsx'
import { DesignContinuationBar, designContinuationOf, continuationDismissKey } from '../../panel/src/client/design-continuation-bar.tsx'
import { CurrentProjectSidebarEntry } from '../../panel/src/client/current-project-sidebar-entry.tsx'
import { DesignWorkspacePreferenceControls } from '../../panel/src/client/workspace-preferences.tsx'
import { subscribeLivePoll, requestLivePoll } from '../../panel/src/client/live-poll.ts'
import { createWorkspacePollReader } from '../../panel/src/client/workspace-poll-reader.ts'
import { equalWorkspaceEmission, type DesignPanelWorkspaceRead, type DesignProjectCatalogRead } from '../../panel/src/client/types.ts'
import { DOCK_CSS } from '../../panel/src/client/styles.ts'
import { panelStore, setSaving } from '../../panel/src/client/store.ts'
import { Conversation, type RecordedConversation } from './conversation.tsx'
import { BackgroundReviewPanel, type BackgroundReviews } from './background-reviews.tsx'
import { requireNotificationAccepted } from './notification-result.mjs'
import { notificationDeliveryReceipt } from './notification-delivery.mjs'
import { ConversationResize, savedChatWidth, DEFAULT_CHAT_WIDTH } from './conversation-resize.tsx'
import { StudioWorkspace } from '../../studio-ui/src/StudioWorkspace.tsx'
import { StudioConversationLayout } from './studio-conversation.tsx'
import { StudioEntryFeedback } from './studio-feedback.tsx'
import { studioConversationHandoff } from './studio-conversation.mjs'
import { PanelSelect } from '../../panel/src/panel-select.tsx'
import { PanelFieldCaption } from '../../panel/src/panel-workspace.tsx'
import { PanelContentState } from '../../panel/src/panel-content-state.tsx'
import type { StudioManagementClient } from '../../studio-ui/src/types.ts'
import type { StudioContentClient } from '../../studio-ui/src/content-transfer.ts'
import type { StudioAuthoring } from '../../studio-ui/src/authoring.ts'
import { checkStudioTrialConnection, type StudioTrialClient } from '../../studio-ui/src/trial-controller.ts'
import { StudioRuntimePreview } from './studio-preview.tsx'
import { studioComponentLibrary } from './studio-components.tsx'
import { AdvisorySidebarEntry } from '../../panel/src/client/advisory-sidebar-entry.tsx'
import { bindDesignHostLocale, useCurrentLanguage } from '../../panel/src/client/ported/host.ts'
import { createCompanionLocale, applyCompanionAppearance, resolveCompanionAppearance, companionChromeText, companionChromeMessages, companionDocumentLanguage, type CompanionChromeKey, type CompanionLanguage } from './locale.ts'
import { AdvisoryReviewCard, selectPendingAdvisories, type AdvisoryReviewEntry, type AdvisoryAcceptanceAuthority } from '../../panel/src/client/ported/design/AdvisoryReviewCard.tsx'
import '../../panel/src/client/owned-styles.ts'
import '../../panel/src/client/generated/design.tw.css'
import '../../panel/src/client/ported/iconfont.css'
import '../../provider-web-app/src/client/generated/design.tw.css'
import '../../provider-web-app/src/client/ported/design/panel-shared.css'

let entryStorage: Storage | undefined
try { entryStorage = sessionStorage } catch { /* Some host webviews disable storage. */ }
const transport = browserTransport(location, entryStorage)
// An explicit per-page view overrides the adapter's presentation default.
// Neither is a host capability or a persisted preference.
// Keep the query when removing the credential so reload keeps this layout.
const designOnly = companionView(new URLSearchParams(location.search).get('view'),
  document.querySelector<HTMLMetaElement>('meta[name="design-companion-default-view"]')?.content) === 'panel-only'
if (transport.removeFragment) history.replaceState(null, '', location.pathname + location.search)
const studioPage = new URLSearchParams(location.search).get('view') === 'studio'
const trialPanelPage = new URLSearchParams(location.search).get('view') === 'trial-panel'
let onNotificationError = (_message: string) => {}
let onNotice = (_message: string) => {}
let lastNotificationFailure: string | undefined
type SavedContinuation = { eventId: string; commit?: string; status: string; retryable: boolean }
async function rpc<T>(method: string, params = {}, requestedSignal?: AbortSignal): Promise<T> {
  // A browser deadline abandons local reads without stopping their server work.
  const response = await fetch(transport.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', ...transport.headers }, body: JSON.stringify({ method, params }), signal: requestedSignal })
  const result = await response.json()
  if (!response.ok) throw Object.assign(new Error(result.error ?? 'Companion request failed'), notificationDeliveryReceipt(result) ?? {})
  return result as T
}
const context = new Context()
let languageStorage: Storage | undefined
try { languageStorage = localStorage } catch { /* Storage may be unavailable. */ }
const companionLocale = createCompanionLocale(languageStorage, navigator.language)
const studioClient: StudioManagementClient = {
  readKitFiles: input => rpc('studioKitFiles', input), readKitFile: input => rpc('studioKitFile', input),
  workspace: query => rpc('studioWorkspace', { query }), readKitWorkspace: (name, version) => rpc('studioKit', { name, version }),
  readBundleWorkspace: (name, version) => rpc('studioBundle', { name, version }), readBundleFile: input => rpc('studioFile', input),
}
const studioContentClient: StudioContentClient = {
  export: input => rpc('studioContentExport', input),
  readArchive: input => rpc('studioContentReadArchive', input),
}
const studioInstances: import('../../studio-ui/src/InstanceWorkbench.tsx').StudioInstanceClient = {
  create: input => rpc('studioInstanceCreate', input),
  importSources: input => rpc('studioInstanceImportSources', input),
  list: input => rpc('studioInstanceList', input), read: input => rpc('studioInstanceRead', input),
  editCurrent: input => rpc('studioInstanceEditCurrent', input),
  copy: input => rpc('studioInstanceCopy', input), rename: input => rpc('studioInstanceRename', input),
  remove: input => rpc('studioInstanceRemove', input), readFile: input => rpc('studioInstanceFile', input),
  saveFile: input => rpc('studioInstanceSave', input), preview: input => rpc('studioInstancePreview', input),
  updateMounts: input => rpc('studioInstanceMounts', input),
  prepareChanges: input => rpc('studioInstancePrepareChanges', input),
  saveChanges: input => rpc('studioInstanceSaveChanges', input),
}
const nativePanels = new NativePanelRegistry(context)
const studioTrials: StudioTrialClient = {
  checkConnection: () => rpc('studioTrialAvailability'),
  panelUrl: record => { if (!record.resultUrl) return undefined; const url = new URL(record.resultUrl); url.searchParams.set('view', 'trial-panel'); return url.href },
  start: input => rpc('studioTrialStart', input),
  list: () => rpc('studioTrialList'),
  read: id => rpc('studioTrialRead', { id }),
  stop: id => rpc('studioTrialStop', { id }),
  remove: id => rpc('studioTrialRemove', { id }),
}
const studioAuthoring: StudioAuthoring = {
  client: {
    previewInstalled: input => rpc('studioInstalledPreview', input),
  },
  renderPreview: (preview, adoptSample, options) => <StudioRuntimePreview key={`${preview.kit?.name ?? 'standalone'}:${preview.bundle.name}:${preview.revision}`} preview={preview} adoptSample={adoptSample} readOnly={options.readOnly} toolbarTarget={options.toolbarTarget} />,
}
let nativeHostLabel = ''
const currentHostLabel = () => nativeHostLabel || companionChromeText('nativeAgent', companionLocale.getSnapshot().active)
const currentChrome = (key: CompanionChromeKey, values?: Record<string, string | number>) => companionChromeText(key, companionLocale.getSnapshot().active, values)
const readConversation = createWorkspacePollReader<{ conversation: RecordedConversation; backgroundRows: RecordedConversation['rows'] }>(
  (_session, knownRevision) => rpc('readConversation', { knownRevision }),
)
const readBackgroundRows = createWorkspacePollReader<{ backgroundRows: RecordedConversation['rows']; available: boolean; error?: string }>(
  (_session, knownRevision) => rpc('readConversation', { knownRevision, includeConversation: false }),
)
const runtime: DesignRuntime = {
  nativePanels,
  readReviewPolicy: () => rpc('readReviewPolicy'),
  updateReviewPolicy: (_session, policy) => rpc('updateReviewPolicy', {policy}),
  readWorkspace: createWorkspacePollReader((_session, knownRevision) => rpc('readWorkspace', { knownRevision, includeConversation: false, presentationOnly: true })),
  readGraph: () => rpc('readGraph'),
  readKnowledgeStatus: () => rpc('knowledgeStatus'),
  retryKnowledge: () => rpc('retryKnowledge'),
  queryKnowledge: (_session, args) => rpc('queryKnowledge', args),
  retainAutoPanel: async (_session, request) => {
    const result = await rpc<{ retained: true }>('retainAutoPanel', request)
    requestLivePoll()
    return result
  },
  requestAutoPanel: async (session, skill) => {
    await runtime.sendPrompt(session, `Generate the auto Panel for saved Bundle ${JSON.stringify(skill)} in the current project. Use design_prepare_auto_panel with the exact active Companion connection, follow its prompt, then submit via design_submit_auto_panel; at most one repair. Ready means no work. Do not modify Design Files or retained panel definitions, or launch another model process. This is a UI-only request.`)
    requestLivePoll()
  },
  savePanel: async (_session, skill, state, artifacts, eventId) => {
    const result = await rpc<{commit?: string}>('savePanel', { skill, state, artifacts, eventId: eventId ?? browserRandomUuid(), includeDerivedStatus:false })
    onNotice(currentChrome('filesSavedNotifying', { host: currentHostLabel() }))
    requestLivePoll()
    return result
  },
  readArtifact: (_session, path, revision, scope) => rpc('readArtifact', { path, revision, scope }),
  readBinaryArtifact: (_session, path, revision, scope) => rpc('readBinaryArtifact', { path, revision, scope }),
  resolveMediaArtifact: (_session, path, revision, signal) => rpc('resolveMediaArtifact', { path, revision }, signal),
  readExecutionLog: (_session, runId, afterSeq, target) => rpc('readExecutionLog', { runId, afterSeq, ...target }),
  sendPrompt: async (_session, text, requestId, saved) => {
    const savedNotification = saved !== undefined
    if (savedNotification) onNotice(currentChrome('sendingToHost', { host: currentHostLabel() }))
    try {
      const result = await rpc<{ accepted?: boolean; status?: string }>('sendPrompt', { text, requestId, saved })
      const notice = requireNotificationAccepted(result, currentHostLabel(), companionChromeMessages(companionLocale.getSnapshot().active))
      if (savedNotification) {
        // Clear only this acknowledged notification, never another save error.
        const panel = panelStore.getSnapshot()
        if (!panel.saving && lastNotificationFailure !== undefined && panel.error === lastNotificationFailure) setSaving(false)
        lastNotificationFailure = undefined
        onNotificationError('')
      }
      onNotice(notice)
      requestLivePoll()
    } catch (error) {
      if (savedNotification) {
        // The conversation owns this send's failure feedback; clear its pending notice.
        onNotice('')
        lastNotificationFailure = error instanceof Error ? error.message : String(error)
        onNotificationError(lastNotificationFailure)
      }
      throw error
    }
  },
  cancelPendingNextStepQuestion: async () => false,
  listSkills: () => rpc('listSkills'),
  listProjects: () => rpc('listProjects'),
  listAdvisories: () => rpc('listAdvisories'),
  decideAdvisory: (_session, advisoryId, decision) => rpc('decideAdvisory', { advisoryId, decision }),
}

const CONVERSATION_CSS = `
      .companion-icon-button{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:6px;flex-shrink:0;color:var(--ds-text-secondary,CanvasText)}
      .companion-icon-button:hover,.companion-sidebar-action:hover{background:var(--ds-fill-3,ButtonFace)}
      .companion-icon-button:focus-visible,.companion-sidebar-action:focus-visible{outline:2px solid var(--ds-brand-bg-default,Highlight);outline-offset:2px}
      .companion-icon-button svg,.companion-sidebar-action svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
      .companion-conversation{width:var(--chat-width,30%);min-width:0;flex-shrink:0;display:flex;flex-direction:column;font-size:14px;line-height:1.5}
      .companion-resize{width:6px;flex-shrink:0;cursor:col-resize;touch-action:none;background:var(--ds-fill-2,Canvas)}
      .companion-resize:hover,.companion-resize:focus-visible{background:var(--ds-brand-light-bg-default,Highlight);outline:none}
      .companion-conversation[hidden]{display:none}
      .companion-conversation>header{gap:8px;justify-content:space-between}
      .companion-conversation-heading{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:0}
      .companion-conversation-title{display:flex;align-items:center;gap:6px;min-width:0}
      .companion-conversation-heading>span,.companion-conversation-hint{font-size:12px;color:var(--ds-text-secondary,CanvasText)}
      .companion-conversation .companion-conversation-hint{padding:8px 16px;margin:0}
      .companion-sync-status{display:flex;align-items:center;gap:6px;background:var(--ds-fill-2,Canvas);border-bottom:1px solid var(--ds-border-default,ButtonBorder);flex-shrink:0}
      .companion-sync-status .companion-spinner{margin-right:0;flex-shrink:0}
      .companion-prose{min-width:0;line-height:1.65;overflow-wrap:break-word}
      .companion-prose>:first-child{margin-top:0}.companion-prose>:last-child{margin-bottom:0}
      .companion-prose p,.companion-prose ul,.companion-prose ol,.companion-prose blockquote,.companion-prose pre,.companion-table-scroll{margin:0 0 .8em}
      .companion-prose :is(h1,h2,h3,h4,h5,h6){margin:1em 0 .45em;line-height:1.35;color:var(--ds-text-primary)}
      .companion-prose h1{font-size:1.35em}.companion-prose h2{font-size:1.2em}.companion-prose h3{font-size:1.08em}
      .companion-prose ul,.companion-prose ol{padding-inline-start:1.65em}.companion-prose li+li{margin-top:.25em}
      .companion-prose a{color:var(--ds-notice-text-primary,LinkText);text-decoration:underline}
      .companion-prose blockquote{padding-inline-start:.9em;border-inline-start:3px solid var(--ds-border-default);color:var(--ds-text-secondary)}
      .companion-prose code{font-family:var(--ds-font-code,monospace);font-size:.9em;border-radius:4px;background:var(--ds-fill-2);padding:.1em .3em}
      .companion-prose pre{max-width:100%;overflow:auto;padding:.8em 1em;border:1px solid var(--ds-border-default);border-radius:6px;background:var(--ds-fill-2)}
      .companion-prose pre code{background:none;padding:0;white-space:pre}.companion-prose img{max-width:100%}
      .companion-table-scroll{max-width:100%;overflow-x:auto;border:1px solid var(--ds-border-default);border-radius:6px}
      .companion-prose table{border-collapse:collapse;width:100%;text-align:start;overflow-wrap:normal}
      .companion-prose :is(th,td){padding:.45em .7em;vertical-align:top;border-bottom:1px solid var(--ds-border-default);line-height:1.5}
      .companion-prose th{text-align:inherit;background:var(--ds-fill-2);font-weight:600}
      .companion-prose tr:last-child td{border-bottom:0}
      .companion-part{margin:.35em 0;padding:.55em .8em;border:1px solid var(--ds-border-default);border-radius:6px;font-size:13px;overflow-wrap:anywhere}
      .companion-custom-disclosure>summary{list-style:none}.companion-custom-disclosure>summary::-webkit-details-marker{display:none}
      .companion-disclosure-icon{display:inline-block;vertical-align:-2px;margin-right:6px;transform:rotate(-90deg)}.companion-custom-disclosure[open]>summary>.companion-disclosure-icon{transform:rotate(0deg)}
      .companion-part summary{cursor:pointer}.companion-tool-command-summary{font-family:var(--ds-font-code,monospace);display:inline-block;max-width:calc(100% - 1em);vertical-align:bottom;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-inline:.5em;color:var(--ds-text-secondary)}.companion-tool-details section+section{margin-top:.75em}.companion-tool-details strong{font-weight:500}.companion-tool-details pre{max-height:20em;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:.35em 0 0;padding:.5em;background:var(--ds-fill-2,Canvas);border-radius:4px;font:12px/1.5 var(--ds-font-code,monospace)}.companion-tool-details p{margin:.35em 0;color:var(--ds-text-secondary)}.companion-tool-row,.companion-document header{display:flex;align-items:baseline;justify-content:space-between;gap:.75em}
      .companion-part small{color:var(--ds-text-secondary)}.companion-part small[data-outcome=failed]{color:var(--ds-danger)}
      .companion-part-body{margin-top:.5em;white-space:pre-wrap}.companion-document button{font:inherit;color:var(--ds-notice-text-primary,LinkText);cursor:pointer}
      .companion-thinking{display:flex;flex:none;align-items:center;gap:6px;margin:0;padding:8px 16px;color:var(--ds-text-secondary,CanvasText);font-size:12px}
      .companion-thinking .companion-spinner{margin:0}
      .companion-conversation-history{flex:1;min-height:0;overflow:auto;padding:0 16px;overflow-anchor:none}
      .companion-message-deliveries{padding:8px 16px;border-top:1px solid var(--ds-border-default);flex-shrink:0;font-size:12px;line-height:1.5}
      .companion-message-deliveries>strong{font-weight:500}
      .companion-message-deliveries>ul{list-style:none;margin:4px 0 0;padding:0;max-height:136px;overflow:auto}
      .companion-message-deliveries li+li{margin-top:8px}
      .companion-delivery-text{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
      .companion-delivery-states{display:flex;flex-wrap:wrap;gap:4px 12px;color:var(--ds-text-secondary)}
      ${CONVERSATION_ACTIVITY_CSS}
      .companion-native-question{border:1px solid var(--ds-border-default,ButtonBorder);border-radius:8px;padding:12px;margin:10px 0;background:var(--ds-bg-white,Canvas);color:var(--ds-text-primary,CanvasText)}
      .companion-native-question ul{padding-left:20px;margin:10px 0}
      .companion-native-question li{margin:8px 0}
      .companion-native-question li p{color:var(--ds-text-secondary,GrayText);margin:3px 0;font-size:12px}
      .companion-native-question small{display:block;color:var(--ds-text-secondary,GrayText);line-height:1.5}
      .companion-conversation form{padding:12px var(--ds-space-4,16px);border-top:1px solid var(--ds-border-default,ButtonBorder);display:flex;flex-direction:column;gap:8px}
      .companion-input-shell{border:1px solid var(--ds-border-default,ButtonBorder);border-radius:12px;padding:10px 12px;background:var(--ds-bg-white,Canvas);display:flex;flex-direction:column;gap:8px;min-width:0;transition:border-color .15s,box-shadow .15s}
      .companion-input-shell:focus-within{border-color:var(--ds-brand-bg-default,Highlight);box-shadow:0 0 0 2px color-mix(in srgb,var(--ds-brand-bg-default,Highlight) 7%,transparent)}
      .companion-conversation textarea{resize:none;box-sizing:border-box;width:100%;border:0;border-radius:0;padding:2px 0;background:transparent;color:var(--ds-text-primary,CanvasText);font:inherit;font-size:var(--ygd-panel-text-size,14px);line-height:1.6;outline:none}
      .companion-composer-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}
      .companion-composer-actions button{min-height:32px;border:1px solid var(--ds-border-default,ButtonBorder);border-radius:6px;padding:6px 10px;font-size:12px;line-height:18px}
      .companion-conversation button[type=submit]{flex-shrink:0;background:var(--ds-brand-bg-default,Highlight);border-color:var(--ds-brand-bg-default,Highlight);color:var(--ds-static-white,#fff)}
      .companion-composer-actions button:focus-visible{outline:2px solid var(--ds-brand-bg-default,Highlight);outline-offset:2px}
      .companion-send-group{display:inline-flex;align-items:stretch;position:relative;max-width:100%}
      .companion-send-group button[type=submit]{border-radius:6px 0 0 6px}
      .companion-send-menu{position:relative;flex-shrink:0}
      .companion-send-menu>summary{list-style:none;display:flex;align-items:center;justify-content:center;width:28px;height:32px;box-sizing:border-box;background:var(--ds-brand-bg-default,Highlight);color:var(--ds-static-white,#fff);border-left:1px solid color-mix(in srgb,currentColor 30%,transparent);border-radius:0 6px 6px 0;cursor:pointer}
      .companion-send-menu>summary::-webkit-details-marker{display:none}
      .companion-send-menu>summary svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.5}
      .companion-send-menu>summary:focus-visible{outline:2px solid var(--ds-brand-bg-default,Highlight);outline-offset:2px}
      .companion-send-options{position:absolute;right:0;bottom:calc(100% + 8px);width:max-content;max-width:280px;padding:4px;background:var(--ds-bg-white,Canvas);border:1px solid var(--ds-border-default,ButtonBorder);border-radius:8px;box-shadow:0 4px 16px #0002;z-index:20}
      .companion-composer-actions .companion-send-options button{width:100%;border:0;text-align:left;justify-content:flex-start}
      .companion-send-options button:hover:not(:disabled){background:var(--ds-fill-3,ButtonFace)}
      .companion-conversation button:disabled{opacity:.5;cursor:default}
      .companion-connection{position:relative;font-size:12px;color:var(--ds-text-secondary,CanvasText);overflow:visible}
      .companion-connection>button{cursor:pointer;display:flex;align-items:center;justify-content:center;width:24px;height:24px;border:0;padding:0;border-radius:6px;background:transparent;color:inherit}
      .companion-connection>button svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5}
      .companion-connection>button:hover{background:var(--ds-fill-3,ButtonFace)}
      .companion-connection>button:focus-visible{outline:2px solid var(--ds-brand-bg-default,Highlight);outline-offset:2px}
      .companion-connection-popover{display:none;position:absolute;top:calc(100% + 6px);left:-80px;width:260px;max-width:calc(100vw - 48px);padding:10px 12px;background:var(--ds-bg-white,Canvas);border:1px solid var(--ds-border-default,ButtonBorder);border-radius:8px;box-shadow:0 4px 16px #0002;z-index:30;overflow-wrap:anywhere}
      .companion-connection[data-open]>.companion-connection-popover,.companion-connection:hover>.companion-connection-popover,.companion-connection:focus-within>.companion-connection-popover{display:block}
      .companion-connection-popover p{margin:0 0 6px}
      .companion-connection-popover p:last-child{margin-bottom:0}
      .companion-notify{min-width:0;color:var(--ds-text-secondary,CanvasText);background:var(--ds-bg-white,Canvas);text-align:left;overflow-wrap:anywhere}
`

function App() {
  const trialBridge = useRef<ReturnType<typeof createTrialPanelBridge>>()
  const trialControls = useRef<DesignWorkspaceControls>()
  const publishTrialControls = useCallback((value: DesignWorkspaceControls | undefined) => {
    trialControls.current = value
    trialBridge.current?.update(value)
  }, [])
  useEffect(() => registerWebAppNativePanels(nativePanels), [])
  const shellRoot = useRef<HTMLDivElement>(null)
  useEffect(() => !designOnly && shellRoot.current ? alignConversationHeader(shellRoot.current) : undefined, [])
  const [workspace, setWorkspace] = useState<DesignPanelWorkspaceRead>()
  const [panelSaving, setPanelSaving] = useState(false)
  const [panelDirty, setPanelDirty] = useState(false)
  const [panelControlsReady, setPanelControlsReady] = useState(false)
  const publishControls = useCallback((value: DesignWorkspaceControls | undefined) => {
    publishTrialControls(value)
    setPanelSaving(value?.saving ?? false)
    setPanelDirty(value?.dirty ?? false)
    setPanelControlsReady(value !== undefined)
  }, [publishTrialControls])
  const [conversation, setConversation] = useState<RecordedConversation>()
  const [backgroundReviews, setBackgroundReviews] = useState<BackgroundReviews>()
  const reviewDialog = useRef<HTMLDialogElement>(null)
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false)
  const [reviewLogError, setReviewLogError] = useState('')
  const [catalog, setCatalog] = useState<DesignProjectCatalogRead>()
  const [thread, setThread] = useState<string>()
  const [error, setError] = useState('')
  const [settingsFeedback, setSettingsFeedback] = useState<{ failed: boolean; detail?: string }>()
  const kitReloadPending = useRef(false)
  const lastKitReloadError = useRef<string>()
  const [pollError, setPollError] = useState('')
  const [notificationError, setNotificationError] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(!designOnly)
  const [conversationOpen, setConversationOpen] = useState(!designOnly)
  const conversationVisible = !trialPanelPage && !designOnly && conversationOpen
  const [notice, setNotice] = useState('')
  const [advisories, setAdvisories] = useState<AdvisoryReviewEntry[]>([])
  const [advisoriesOpen, setAdvisoriesOpen] = useState(false)
  const [advisoryOpeningTarget, setAdvisoryOpeningTarget] = useState<string>()
  const seenAdvisories = useRef(new Set<string>())
  const pendingAdvisories = selectPendingAdvisories(advisories, new Set())
  useEffect(() => {
    // Reopen for newly arrived actionable results, not every polling emission.
    // A manually collapsed/deferred card stays collapsed until a new ID arrives.
    const fresh = pendingAdvisories.find(entry => !seenAdvisories.current.has(entry.id))
    for (const entry of pendingAdvisories) seenAdvisories.current.add(entry.id)
    if (fresh && !advisoriesOpen) {
      setAdvisoryOpeningTarget(fresh.id); setAdvisoriesOpen(true)
      if (!designOnly) setConversationOpen(true)
    }
  }, [advisories])
  const [maxSuggestions, setMaxSuggestions] = useState('')
  const [chatWidth, setChatWidth] = useState(savedChatWidth)
  const settingsDialog = useRef<HTMLDialogElement>(null)
  const locale = useCurrentLanguage()
  const chrome = (key: CompanionChromeKey, values?: Record<string, string | number>) => companionChromeText(key, locale, values)
  const continuation = designContinuationOf(workspace?.continuations)
  const continuationKey = continuation && thread && workspace?.projectId
    ? JSON.stringify([thread, workspace.projectId, continuationDismissKey(continuation)]) : undefined
  const [laterContinuation, setLaterContinuation] = useState<string>()
  const [continuationAttempt, setContinuationAttempt] = useState<{ key: string; sending: boolean }>()
  const attemptedContinuation = useRef<string>()
  const continuationStatus = pollError || !panelControlsReady
    ? (locale === 'zh_CN' ? '正在核对设计工作区，请稍后。' : 'Checking the design workspace. Please wait.')
    : !workspace?.access.writable
      ? (locale === 'zh_CN' ? '当前项目只读，不能继续执行。' : 'This project is read-only. Execution cannot continue.')
      : panelDirty
        ? (locale === 'zh_CN' ? '请先保存或撤回面板修改，再继续。' : 'Save or discard the Panel edits before continuing.')
        : panelSaving
          ? (locale === 'zh_CN' ? '请等待当前保存或通知完成。' : 'Wait for the current save or notification to finish.')
            : continuationAttempt?.key === continuationKey && continuationAttempt?.sending
              ? (locale === 'zh_CN' ? '正在发送继续请求…' : 'Sending the continuation request…')
              : continuationAttempt?.key === continuationKey
                ? (locale === 'zh_CN' ? '已尝试提交，请在原会话核对；不会自动重发。' : 'Submission attempted. Check the original conversation; it will not be replayed automatically.')
                : undefined
  // This is one Host entry for a Runtime descriptor, never a Bundle stage guess.
  // Keep local dismissal/submission across conversation hide/show and polling.
  const continuationBar = !trialPanelPage && continuation && continuationKey && laterContinuation !== continuationKey
    ? <DesignContinuationBar key={continuationKey} descriptor={continuation} disabled={!!continuationStatus} status={continuationStatus}
        onLater={() => setLaterContinuation(continuationKey)}
        onAdjust={conversationVisible ? () => shellRoot.current?.querySelector<HTMLTextAreaElement>('[data-composer-card] textarea')?.focus() : undefined}
        onContinue={label => {
          const controls = trialControls.current
          if (!thread || continuationStatus || !controls || controls.dirty || controls.saving
            || panelStore.getSnapshot().saving || attemptedContinuation.current === continuationKey) return
          attemptedContinuation.current = continuationKey
          setContinuationAttempt({ key: continuationKey, sending: true })
          // Reuse the ordinary one-shot native submission and its exact feedback.
          // A resolved receipt is not proof of consumption; an error is not a retry.
          void runtime.sendPrompt(thread, label, browserRandomUuid()).catch(error => setError(error instanceof Error ? error.message : String(error))).finally(() => {
            setContinuationAttempt(current => current?.key === continuationKey ? { ...current, sending: false } : current)
          })
        }} /> : null

  useEffect(() => { document.documentElement.lang = companionDocumentLanguage(locale) }, [locale])
  const [language, setLanguage] = useState(companionLocale.getPreference)
  const appearance = useSyncExternalStore(companionLocale.subscribe, () => companionLocale.getSnapshot().appearance)
  const [effectiveAppearance, setEffectiveAppearance] = useState(() => resolveCompanionAppearance(appearance, window.matchMedia('(prefers-color-scheme: dark)').matches))
  const preferenceWrites = useRef<Promise<unknown>>(Promise.resolve())
  const failedPreferences = useRef<{ language?: CompanionLanguage; appearance?: 'system' | 'light' | 'dark' }>()
  const [preferenceError, setPreferenceError] = useState('')
  useEffect(() => {
    if (trialPanelPage) return
    return applyCompanionAppearance(document, appearance, window.matchMedia('(prefers-color-scheme: dark)'), setEffectiveAppearance)
  }, [appearance])
  const savePreferences = (patch: { language?: CompanionLanguage; appearance?: 'system' | 'light' | 'dark' }): Promise<void> => {
    // Persist the two current UI choices together, so a later successful choice
    // also repairs a previously failed UI preference without touching other settings.
    setPreferenceError('')
    const desired = { ...patch, language: companionLocale.getPreference(), appearance: companionLocale.getSnapshot().appearance }
    const saved = preferenceWrites.current.then(() => rpc('updateSettings', desired))
    preferenceWrites.current = saved.catch(() => {})
    return saved.then(() => { failedPreferences.current = undefined; setPreferenceError('') }, () => {
      failedPreferences.current = desired
      const message = currentChrome('interfacePreferencesSaveFailed')
      setPreferenceError(message)
      if (designOnly) setSidebarOpen(true)
      throw new Error(message)
    })
  }
  const changeLanguage = (value: CompanionLanguage) => {
    companionLocale.setPreference(value, false)
    setLanguage(value)
    return savePreferences({ language: value })
  }
  const changeAppearance = (value: 'system' | 'light' | 'dark') => {
    companionLocale.setAppearance(value)
    return savePreferences({ appearance: value })
  }
  const preferences = trialPanelPage ? undefined : {
    language: locale === 'zh_CN' ? 'zh' as const : 'en' as const, effectiveAppearance,
    onLanguageChange: changeLanguage, onAppearanceChange: changeAppearance,
  }

  useEffect(() => bindDesignHostLocale(companionLocale), [])
  const resizeChat = (value: number) => { setChatWidth(value); try { localStorage.setItem('design-companion-chat-width', String(value)) } catch { /* Layout remains usable without storage. */ } }
  useEffect(() => {
    let disposed = false
    let busy = false
    let lastSnapshot: DesignPanelWorkspaceRead | undefined
    onNotificationError = setNotificationError
    let noticeTimer: ReturnType<typeof setTimeout> | undefined
    onNotice = message => {
      clearTimeout(noticeTimer)
      setNotice(message)
      if (message) noticeTimer = setTimeout(() => setNotice(''), 5000)
    }
    const poll = async () => {
      if (busy || disposed) return
      busy = true
      try {
        const next = await runtime.readWorkspace('bound') as DesignPanelWorkspaceRead & { conversation?: RecordedConversation; advisories?: AdvisoryReviewEntry[]; backgroundReviews?:BackgroundReviews; savedContinuations?: SavedContinuation[]; savedNotificationError?: string }
        if (!disposed) {
          setPollError('')
          if (next === lastSnapshot) return
          lastSnapshot = next
          setWorkspace(prior => prior && equalWorkspaceEmission(prior, next)
            && JSON.stringify(prior.access) === JSON.stringify(next.access) ? prior : next)
          // History has its own reader; a late workspace response must not
          // replace newer native records or background rows with an older copy.
          setBackgroundReviews(prior => {
            const value = next.backgroundReviews && { ...next.backgroundReviews, rows: prior?.rows ?? [] }
            return JSON.stringify(prior) === JSON.stringify(value) ? prior : value
          })
          setAdvisories(prior => JSON.stringify(prior) === JSON.stringify(next.advisories ?? []) ? prior : next.advisories ?? [])
        }
      } catch (error) {
        if (!disposed) {
          lastSnapshot = undefined
          setPollError(String(error))
        }
      }
      finally { busy = false }
    }
    void Promise.all([rpc<{threadId:string;host?:string;trialPanel?:TrialPanelBinding}>('info'), rpc<DesignProjectCatalogRead>('listProjects')])
      .then(([info, projects]) => { if (!disposed) {
        nativeHostLabel = info.host === 'workbuddy' ? 'WorkBuddy' : info.host === 'qwenwork' ? 'QwenWork' : info.host === 'qoder' ? 'Qoder CLI' : info.host === 'claude-code' ? 'Claude Code' : info.host === 'codex' ? 'Codex' : ''
        if (trialPanelPage && info.trialPanel && window.parent !== window) {
          if (info.trialPanel.locale) companionLocale.setPreference(info.trialPanel.locale === 'zh-CN' ? 'zh' : 'en', false)
          trialBridge.current = createTrialPanelBridge(window, info.trialPanel)
          trialBridge.current.update(trialControls.current)
        }
        setThread(info.threadId); setCatalog(projects)
      } })
      .catch(error => { if (!disposed) setError(String(error)) })
    void poll()
    const preferenceBeforeRead = companionLocale.getSnapshot()
    void rpc<{ maxSuggestions: number; language?: CompanionLanguage; appearance?: 'system' | 'light' | 'dark' }>('readSettings').then(value => {
      if (disposed) return
      setMaxSuggestions(String(value.maxSuggestions))
      // A delayed initial read must never override a choice made in this window.
      if (!trialPanelPage && companionLocale.getSnapshot() === preferenceBeforeRead) {
        if (value.language) { companionLocale.setPreference(value.language, false); setLanguage(value.language) }
        if (value.appearance) companionLocale.setAppearance(value.appearance)
      }
    }).catch(error => { if (!disposed) setError(String(error)) })
    const unsubscribe = subscribeLivePoll(() => { void poll() })
    return () => { disposed = true; trialBridge.current?.dispose(); trialBridge.current = undefined; clearTimeout(noticeTimer); unsubscribe(); onNotificationError = () => {}; onNotice = () => {} }
  }, [])
  useEffect(() => {
    if (!conversationVisible) return
    let disposed = false, busy = false
    const poll = async () => {
      if (disposed || busy) return
      busy = true
      try {
        const next = await readConversation('bound')
        if (!disposed) {
          setReviewLogError(next.conversation.available ? '' : next.conversation.error ?? currentChrome('reviewActivityUnreadable'))
          setConversation(prior => JSON.stringify(prior) === JSON.stringify(next.conversation) ? prior : next.conversation)
          setBackgroundReviews(prior => {
            const value = { ...prior, reviews: prior?.reviews ?? [], rows: next.backgroundRows }
            return JSON.stringify(prior) === JSON.stringify(value) ? prior : value
          })
        }
      } catch {
        if (!disposed) {
          setReviewLogError(currentChrome('reviewActivityLastReceived'))
          setConversation(prior => ({ ...prior, available: false, recordedStatus: 'unknown', catchingUp: false,
            rows: prior?.rows ?? [], omitted: prior?.omitted ?? 0, error: currentChrome('conversationSyncRetrying') }))
        }
      } finally { busy = false }
    }
    void poll()
    const unsubscribe = subscribeLivePoll(() => { void poll() })
    return () => { disposed = true; unsubscribe() }
  }, [conversationVisible])
  useEffect(() => {
    // The visible conversation already supplies these rows when it is open.
    if (!reviewDialogOpen || conversationVisible) return
    let disposed = false, busy = false
    const poll = async () => {
      if (disposed || busy) return
      busy = true
      try {
        const next = await readBackgroundRows('bound')
        if (!disposed) {
          setReviewLogError(next.available ? '' : next.error ?? currentChrome('reviewActivityUnreadable'))
          setBackgroundReviews(prior => {
            const value = { ...prior, reviews: prior?.reviews ?? [], rows: next.backgroundRows }
            return JSON.stringify(prior) === JSON.stringify(value) ? prior : value
          })
        }
      } catch {
        if (!disposed) setReviewLogError(currentChrome('reviewActivityLastReceived'))
      } finally { busy = false }
    }
    void poll()
    const unsubscribe = subscribeLivePoll(() => { void poll() })
    return () => { disposed = true; unsubscribe() }
  }, [reviewDialogOpen, conversationVisible])
  const closeAdvisories = () => {
    setAdvisoriesOpen(false)
    if (designOnly) shellRoot.current?.querySelector<HTMLButtonElement>('.companion-sidebar .dsh-advisory-sidebar-trigger')?.focus({ preventScroll: true })
  }
  const advisoryInbox = advisoriesOpen && workspace?.projectId && thread && <section id="dsh-advisory-composer-inbox" className="dsh-advisory-inbox" aria-label={chrome('designInbox')}>
        <div className="dsh-advisory-inbox-heading">
          <div className="dsh-advisory-inbox-title"><span>{chrome('designSuggestions')}</span>
            <ReviewPolicyControl key={`${thread}:${workspace.projectId}`} sessionId={thread} runtime={runtime} />
          </div>
          <button type="button" className="dsh-advisory-inbox-close" aria-label={chrome('collapseDesignSuggestions')} onClick={closeAdvisories}>×</button>
        </div>
        <AdvisoryReviewCard entries={advisories} emptyText={chrome('designSuggestionsEmpty')}
          key={`${thread}:${workspace.projectId}`} readingScope={`${thread}:${workspace.projectId}`} preferredAdvisoryId={advisoryOpeningTarget}
          onRecordAccepted={async advisory => {
            const result = await rpc<AdvisoryAcceptanceAuthority & { notification?: string; notificationError?: string }>('decideAdvisory', { advisoryId: advisory.id, decision: 'accepted' })
            requestLivePoll()
            if (result.notification === 'failed') { setNotificationError(result.notificationError ?? currentChrome('adviceNotificationUnconfirmed')); throw new Error(result.notificationError) }
            return result
          }}
          onAccept={async () => { requestLivePoll() }}
          onDismiss={async (advisory, decision) => { await rpc('decideAdvisory', { advisoryId: advisory.id, decision }); requestLivePoll() }}
          onDeferred={closeAdvisories} />
      </section>
  return <div className="dsh-design-root companion-root" data-companion-view={designOnly ? 'panel-only' : 'full'} ref={shellRoot}>
    <style>{DOCK_CSS}{`
      html,body,#root{height:100%;margin:0;font-family:var(--ds-font-main,system-ui,sans-serif)}
      .companion-root{height:100%;display:flex;background:var(--ds-bg-white,Canvas);color:var(--ds-text-primary,CanvasText)}
      .companion-sidebar{width:190px;padding:12px;border-right:1px solid var(--ds-border-default,ButtonBorder);display:flex;flex-direction:column;gap:8px;flex-shrink:0}
      .companion-sidebar[data-collapsed=true]{width:60px}
      .companion-sidebar-heading{display:flex;align-items:center;justify-content:space-between;min-height:calc(var(--companion-top-header-height,76px) - 24px);flex-shrink:0;margin-bottom:8px;gap:4px}
      .companion-sidebar-heading>strong{font-size:18px;line-height:24px;white-space:nowrap}
      .companion-sidebar .dsh-project-sidebar-entry,.companion-sidebar .dsh-advisory-sidebar-entry{margin:0}
      .companion-sidebar .dsh-project-sidebar-trigger,.companion-sidebar .dsh-advisory-sidebar-trigger{height:40px}
      .companion-sidebar-action{display:flex;align-items:center;gap:10px;min-height:40px;padding:0 8px;border-radius:6px;font-size:14px;line-height:22px;text-align:left}
      .companion-sidebar-action[aria-expanded=true]{background:var(--ds-brand-light-bg-default);color:var(--ds-brand-text-primary)}
      .companion-sidebar[data-collapsed=true] .companion-sidebar-action{width:36px;justify-content:center;padding:0}
      .companion-sidebar-meta{margin-top:auto;font-size:12px;color:var(--ds-text-secondary,CanvasText);overflow-wrap:anywhere}
      .companion-review-statuses{display:grid;gap:12px;padding:12px 0;list-style:none}
      .companion-review-statuses li{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
      .companion-review-statuses strong{min-width:100px}
      .companion-review-statuses small{width:100%;color:var(--ds-text-tertiary,GrayText)}
      .companion-main{position:relative;display:flex;flex-direction:column;flex:1;min-width:0;min-height:0}
      .companion-content{display:flex;flex:1;min-width:0;min-height:0}
      ${CONVERSATION_CSS}
      .companion-main .dsh-design-dock{position:relative;width:100%;flex:1;min-width:0;min-height:0;border:0}
      .companion-feedback{display:flex;align-items:center;justify-content:space-between;gap:12px;pointer-events:auto;box-sizing:border-box;max-width:min(520px,calc(100vw - 32px));max-height:25vh;overflow:auto;overflow-wrap:anywhere}
      .companion-feedback>div{min-width:0}
      .companion-feedback>button{display:flex;align-items:center;justify-content:center;flex-shrink:0;width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:inherit;cursor:pointer}
      .companion-feedback>button:hover{background:color-mix(in srgb,currentColor 12%,transparent)}
      .companion-feedback>button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      .companion-feedback>button svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round}
      .companion-feedback .companion-error{padding:0;color:inherit}
      .companion-feedback p{margin:6px 0 0}
      .companion-error{padding:10px;color:var(--ds-error-6,LinkText);white-space:pre-wrap;overflow-wrap:anywhere}
      .companion-advisories{max-height:40%;overflow:auto;padding:8px 12px;flex-shrink:0}
      .companion-sidebar-bottom{margin-top:auto;display:flex;flex-direction:column;gap:8px}
      .companion-settings-dialog{margin:auto;box-sizing:border-box;max-width:540px;width:calc(100% - 32px);max-height:calc(100dvh - 32px);overflow:auto;border:1px solid var(--ds-border-default);border-radius:12px;padding:24px;background:var(--ds-bg-white);color:var(--ds-text-primary)}
      .companion-settings-dialog::backdrop{background:#0005}
      .companion-settings-dialog>header{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:24px}
      .companion-settings-dialog h2{margin:0;font-size:16px;line-height:24px;font-weight:600}
      .companion-settings-dialog>section{display:flex;flex-direction:column;align-items:flex-start;gap:12px;min-width:0}
      .companion-settings-dialog>section+section{margin-top:20px;padding-top:20px;border-top:1px solid var(--ds-border-default)}
      .companion-settings-dialog h3{margin:0;font:inherit;font-weight:600}
      .companion-settings-dialog p{margin:0;overflow-wrap:anywhere}
      .companion-settings-dialog a{color:inherit;text-decoration:none}
      .companion-settings-dialog .companion-settings-field{display:flex;flex-direction:column;gap:8px;width:100%;min-width:0}
      .companion-settings-dialog .companion-settings-number{max-width:96px}
      .companion-settings-context{color:var(--ds-text-tertiary);font-size:12px;line-height:20px}
      .companion-settings-feedback{color:var(--ds-success-text-primary)}
      .companion-settings-feedback[data-failed=true]{color:var(--ds-error-text-primary)}
      .companion-conversation .dsh-advisory-inbox{flex-shrink:0;max-height:min(35vh,350px)}
      @media(max-width:900px){
        .companion-content{flex-direction:column}
        .companion-conversation{width:100%;height:45%;min-height:0;overflow:auto}
        .companion-conversation>header,.companion-conversation>form,.companion-conversation>.companion-notify{flex-shrink:0}
        .companion-conversation-history{flex:1 0 120px;min-height:120px}
        .companion-resize{display:none}
        .companion-conversation header{flex-wrap:wrap}
        .companion-main .dsh-design-dock{width:100%;overflow:auto}
      }
      .companion-root[data-companion-view=panel-only]{flex-direction:row-reverse}
      [data-companion-view=panel-only] .companion-sidebar{width:214px;box-sizing:border-box;padding:8px;border-right:0;border-left:1px solid var(--ds-line-1,var(--ds-border-default,ButtonBorder))}
      [data-companion-view=panel-only] .companion-sidebar[data-collapsed=true]{width:52px}
      [data-companion-view=panel-only] .companion-sidebar-heading{min-height:28px;margin:0}
      [data-companion-view=panel-only] .companion-sidebar-heading .companion-icon-button svg{transform:scaleX(-1)}
      [data-companion-view=panel-only] .companion-content{flex-direction:row}
      [data-companion-view=panel-only] .companion-main .dsh-design-dock{height:100%;overflow:hidden}
    `}</style>
    {!trialPanelPage && <aside id="companion-sidebar" className="companion-sidebar" data-collapsed={!sidebarOpen} aria-label={chrome('sidebar')}>
      <div className="companion-sidebar-heading">
        {sidebarOpen && <strong>Yugoo Design</strong>}
        <button type="button" className="companion-icon-button" aria-label={chrome(sidebarOpen ? 'collapseSidebar' : 'expandSidebar')} title={chrome(sidebarOpen ? 'collapseSidebar' : 'expandSidebar')} aria-expanded={sidebarOpen} aria-controls="companion-sidebar" onClick={() => { setExpanded(false); setSidebarOpen(value => !value) }}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M7.5 3v14"/>{sidebarOpen ? <path d="m13 7-3 3 3 3"/> : <path d="m11 7 3 3-3 3"/>}</svg>
        </button>
      </div>
      {designOnly && workspace && <CurrentProjectSidebarEntry key={workspace.projectId} wide={sidebarOpen}
        clarity={workspace.clarity} projectName={workspace.projectName} projectPath={workspace.projectPath} />}
      <DesignProjectSidebarEntry side={designOnly ? 'right' : 'left'} wide={sidebarOpen} expanded={expanded} catalog={catalog ?? null} loading={!catalog} error={undefined}
        onToggle={() => setExpanded(value => !value)} onRefresh={() => {
          if (kitReloadPending.current) return
          kitReloadPending.current = true
          void (async () => {
            const reload = await rpc<{ status: string; error?: string }>('reloadKit')
            requestLivePoll()
            if (reload.status === 'rejected') throw new Error(reload.error)
            setCatalog(await rpc<DesignProjectCatalogRead>('listProjects'))
            const priorReloadError = lastKitReloadError.current
            setError(prior => prior === priorReloadError ? '' : prior)
            lastKitReloadError.current = undefined
          })().catch(error => {
            lastKitReloadError.current = String(error)
            setError(lastKitReloadError.current)
          }).finally(() => { kitReloadPending.current = false })
        }}
        onCommand={() => setError(chrome('previewSingleProject'))} />
      {!designOnly && <button type="button" className="companion-sidebar-action" aria-label={chrome(conversationOpen ? 'collapseConversation' : 'expandConversation')} title={chrome(conversationOpen ? 'collapseConversation' : 'expandConversation')} aria-expanded={conversationOpen} aria-controls="companion-conversation" onClick={() => setConversationOpen(value => !value)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 3h12a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 16 15H8l-4 3v-3a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 4 3Z"/><path d="M6 7h8M6 11h5"/></svg>
        {sidebarOpen && <span>{currentHostLabel()} {chrome('conversation')}</span>}
      </button>}
      <div className="companion-sidebar-bottom">
        <button type="button" className="companion-sidebar-action" aria-label={chrome('backgroundReviews')} title={chrome('backgroundReviews')} onClick={()=>{ reviewDialog.current?.showModal(); setReviewDialogOpen(true) }}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m6 10 3 3 5-6"/></svg>
          {sidebarOpen && <span>{chrome('backgroundReviews')}{backgroundReviews?.reviews.some(r=>['failed','unsubmitted','unavailable','interrupted'].includes(r.status)) ? ` · ${chrome('pending')}` : !pollError && backgroundReviews?.reviews.some(r=>r.status==='running') ? ` · ${chrome('running')}` : ''}</span>}
        </button>
        <AdvisorySidebarEntry wide={sidebarOpen} entries={advisories} expanded={advisoriesOpen && (designOnly || conversationVisible)}
          popoverContent={designOnly ? advisoryInbox : undefined}
          onToggle={() => { setAdvisoryOpeningTarget(undefined); if (!designOnly) setConversationOpen(true); setAdvisoriesOpen(value => !value || (!designOnly && !conversationVisible)) }} />
        <button type="button" className="companion-sidebar-action" aria-label={chrome('settings')} title={chrome('settings')} onClick={() => settingsDialog.current?.showModal()}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14"/><circle cx="7" cy="5" r="2"/><circle cx="13" cy="10" r="2"/><circle cx="8" cy="15" r="2"/></svg>
          {sidebarOpen && <span>{chrome('settings')}</span>}
        </button>
        {designOnly && preferences && <DesignWorkspacePreferenceControls preferences={preferences} />}
        {sidebarOpen && <div className="companion-sidebar-meta">{chrome('projectKitLabel')}{workspace?.access && 'kit' in workspace.access
          ? `${workspace.access.kit.name}@${workspace.access.kit.version}${workspace.access.mode === 'recovery' ? chrome('projectNeedsRecovery') : ''}`
          : workspace?.access.mode === 'unconfigured' ? chrome('notSelected') : '—'}</div>}
      </div>
    </aside>}
    <main className="companion-main">
      <div className="companion-content" style={{ '--chat-width': `${chatWidth}%` } as CSSProperties}>
      {!trialPanelPage && !designOnly && <Conversation locale={locale} hostLabel={currentHostLabel()} value={conversation} thread={thread} visible={conversationVisible} attempts={workspace?.executionAttempts}
        panels={workspace?.design} onOpenPanel={skill => trialControls.current?.selectPanel?.(skill)}
        readExecutionLog={(runId, afterSeq) => runtime.readExecutionLog(thread!, runId, afterSeq)}
        onClose={() => { setConversationOpen(false); document.querySelector<HTMLButtonElement>('.companion-sidebar-action')?.focus() }} send={text => runtime.sendPrompt(thread!, text)}
        beforeComposer={conversationVisible && advisoryInbox} continuation={conversationVisible && continuationBar} />}
      {conversationVisible && <ConversationResize locale={locale} width={chatWidth} onChange={resizeChat} />}
      <div className="dsh-design-dock">
        {workspace && thread ? <DesignWorkspace hideProjectHeader={designOnly} {...workspace} experienceAvailable preferences={designOnly ? undefined : preferences} sessionId={thread} runtime={runtime} dockOpen
          presentation={trialPanelPage ? 'panel-only' : 'workspace'} demonstrationSave={trialPanelPage} onControlsChange={publishControls}
          hostReportedSaveError={lastNotificationFailure} /> : <PanelContentState state="loading" kind="panel" message={chrome('designFilesReading')} />}
        {!conversationVisible && continuationBar}
      </div>
      </div>
      {(error || pollError || notificationError || notice) && <div className={`dsh-design-toast companion-feedback${error || pollError || notificationError ? ' dsh-design-toast-error' : ''}`}>
        <div><span role={error || pollError || notificationError ? 'alert' : 'status'} className={error || pollError || notificationError ? 'companion-error' : undefined}>{error || pollError || notificationError || notice}</span>
          {!!(error || pollError || notificationError) && notice && <p role="status">{notice}</p>}</div>
        <button type="button" aria-label={chrome('dismissNotice')} onClick={() => { setError(''); setPollError(''); setNotificationError(''); onNotice('') }}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button>
      </div>}
    </main>
    <dialog className="dsh-design-panel companion-settings-dialog" ref={reviewDialog} aria-label={chrome('backgroundReviews')} onClose={() => setReviewDialogOpen(false)}>
      <header><h2>{chrome('backgroundReviews')}</h2><Button variant="ghost" type="button" onClick={()=>reviewDialog.current?.close()}>{chrome('closeBackgroundReviews')}</Button></header>
      {reviewLogError && <p role="status">{reviewLogError}</p>}
      <BackgroundReviewPanel locale={locale} value={backgroundReviews} disconnected={!!pollError || !!reviewLogError}/>
    </dialog>
    <dialog className="dsh-design-panel companion-settings-dialog" ref={settingsDialog} aria-label={chrome('designSettings')}>
      <header><h2>{chrome('settings')}</h2><Button variant="ghost" type="button" onClick={() => settingsDialog.current?.close()}>{chrome('closeSettings')}</Button></header>
      <section>
        <div className="companion-settings-field">
        <PanelFieldCaption label={chrome('language')} htmlFor="companion-language" locale={locale} />
        <PanelSelect id="companion-language" value={language} options={[
          { value: 'auto', label: chrome('browserDefault') }, { value: 'zh', label: '中文' }, { value: 'en', label: 'English' },
        ]} onValueChange={preference => {
          const value = preference as CompanionLanguage
          void changeLanguage(value).catch(() => { /* Existing preference feedback retains the retry. */ })
        }} />
        </div>
        {preferenceError && <div role="alert"><p>{preferenceError}</p><Button variant="outline" type="button" onClick={() => {
          if (failedPreferences.current) void savePreferences(failedPreferences.current).catch(() => {})
        }}>{chrome('retryPreferences')}</Button></div>}
      </section>
      <section><h3>{chrome('designSuggestions')}</h3>
        <div className="companion-settings-field">
          <PanelFieldCaption label={chrome('maxSuggestions')} htmlFor="companion-max-suggestions" locale={locale} />
          <input id="companion-max-suggestions" className="dsh-design-field-input companion-settings-number" type="number" min="1" max="10" step="1" value={maxSuggestions} onChange={event => { setMaxSuggestions(event.target.value); setSettingsFeedback(undefined) }} />
        </div>
        <Button type="button" onClick={() => { void rpc('updateSettings', { maxSuggestions: Number(maxSuggestions) }).then(() => { requestLivePoll(); setSettingsFeedback({ failed: false }) }).catch(error => setSettingsFeedback({ failed: true, detail: error instanceof TypeError ? undefined : error instanceof Error ? error.message : String(error) })) }}>{chrome('saveSettings')}</Button>
        {settingsFeedback && <p className="companion-settings-feedback" data-failed={settingsFeedback.failed} role={settingsFeedback.failed ? 'alert' : 'status'}>
          {chrome('maxSuggestions')}: {chrome(settingsFeedback.failed ? 'settingsSaveFailed' : 'settingsSaved')}{settingsFeedback.failed && settingsFeedback.detail && <><br />{settingsFeedback.detail}</>}
        </p>}
      </section>
      {!designOnly && <section><h3>{chrome('display')}</h3><Button variant="outline" type="button" onClick={() => resizeChat(DEFAULT_CHAT_WIDTH)}>{chrome('restoreChatLayout')}</Button></section>}
      <section><h3>{chrome('designStudio')}</h3><p>{chrome('studioDescription')}</p>
        <Button variant="outline" asChild><a href={transport.headers['X-Design-Token'] ? `?view=studio#${encodeURIComponent(transport.headers['X-Design-Token'])}` : '?view=studio'} target="_blank" rel="noopener noreferrer" onClick={() => settingsDialog.current?.close()}>{chrome('openStudio')}</a></Button>
      </section>
      <section><h3>{chrome('nativeConnection')}</h3><p className="companion-settings-context">{currentHostLabel()} · {thread ?? chrome('connecting')}</p><p>{chrome('nativeConnectionDescription', { host: currentHostLabel() })}</p></section>
    </dialog>
  </div>
}
const readStudioConversation = () => readConversation('bound')
const checkStudioConnection = () => checkStudioTrialConnection(studioTrials)

function StudioPage(): ReactElement {
  const locale = useCurrentLanguage()
  const [handoff] = useState(() => {
    try { return { request: studioConversationHandoff(location.search), error: '' } }
    catch { return { request: undefined, error: currentChrome('studioLinkIncomplete') } }
  })
  useEffect(() => { document.documentElement.lang = companionDocumentLanguage(locale); document.title = 'Yugoo Design · Studio' }, [locale])
  useEffect(() => bindDesignHostLocale(companionLocale), [])
  const presentation = new URLSearchParams(location.search).get('presentation') === 'content-only' ? 'content-only' : 'conversation'
  return <><style>{DOCK_CSS}{CONVERSATION_CSS}{'html,body,#root{height:100%;margin:0}body{overflow:hidden}'}</style>{handoff.error ? <StudioEntryFeedback error={handoff.error} locale={locale === 'zh_CN' ? 'zh' : 'en'} onOpenCatalog={() => location.assign('?view=studio')} /> : <StudioConversationLayout locale={locale === 'zh_CN' ? 'zh' : 'en'} rpc={rpc} readConversation={readStudioConversation} checkConnection={checkStudioConnection} presentation={presentation} initialRequest={handoff.request}>{(renderInstanceWorkbench, initialInstance, renderContent) => <StudioWorkspace renderContent={renderContent} initialInstance={initialInstance} renderInstanceWorkbench={renderInstanceWorkbench} locale={locale === 'zh_CN' ? 'zh' : 'en'} onLocaleChange={value => companionLocale.setPreference(value)} client={studioClient} instances={studioInstances} trials={studioTrials} authoring={studioAuthoring} componentLibrary={studioComponentLibrary} renderSelect={PanelSelect} contentClient={studioContentClient} />}</StudioConversationLayout>}</>
}
createRoot(document.getElementById('root')!).render(<CanvasFontRoot>{studioPage ? <StudioPage /> : <App />}</CanvasFontRoot>)
