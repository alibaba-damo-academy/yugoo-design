import { CONVERSATION_ACTIVITY_CSS } from '../../studio-ui/src/ConversationActivity.tsx'
import { Context } from '@deepseek-ai/cordis'
import { browserRandomUuid } from '../../panel/src/browser-uuid.ts'
import { alignConversationHeader } from './header-alignment.mjs'
import { browserTransport, companionView } from './browser-access.mjs'
import { CanvasFontRoot } from '../../panel/src/use-canvas-ui-font.mjs'
import { createRoot } from 'react-dom/client'
import { useCallback, useEffect, useMemo, useState, useRef, useSyncExternalStore, type CSSProperties, type ReactElement } from 'react'
import { DesignWorkspace, ReviewPolicyControl, type DesignRuntime, type DesignWorkspaceControls } from '../../panel/src/client/workspace.tsx'
import { Button } from '../../panel/src/client/ported/ui/button.tsx'
import { createTrialPanelBridge, type TrialPanelBinding } from './trial-panel-bridge.ts'
import { NativePanelRegistry } from '../../panel/src/client/native-panel-registry.ts'
import { registerWebAppNativePanels } from '../../provider-web-app/src/client/packs/web-app.tsx'
import { DesignProjectSidebarEntry } from '../../panel/src/client/design-project-sidebar-entry.tsx'
import { DesignContinuationBar, designContinuationOf, continuationDismissKey } from '../../panel/src/client/design-continuation-bar.tsx'
import { parseClarityView } from '../../panel/src/client/clarity.ts'
import { ClarityDockReadout } from '../../panel/src/client/clarity-dock.tsx'
import { CurrentProjectSidebarEntry } from '../../panel/src/client/current-project-sidebar-entry.tsx'
import { DesignWorkspacePreferenceControls } from '../../panel/src/client/workspace-preferences.tsx'
import { subscribeLivePoll, requestLivePoll } from '../../panel/src/client/live-poll.ts'
import { createWorkspacePollReader } from '../../panel/src/client/workspace-poll-reader.ts'
import { equalWorkspaceEmission, type DesignPanelWorkspaceRead, type DesignProjectCatalogRead } from '../../panel/src/client/types.ts'
import { DOCK_CSS } from '../../panel/src/client/styles.ts'
import { panelStore, setSaving } from '../../panel/src/client/store.ts'
import { Conversation, type RecordedConversation } from './conversation.tsx'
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
import { createCompanionLocale, loadCompanionPreferences, applyCompanionAppearance, resolveCompanionAppearance, companionChromeText, companionChromeMessages, companionDocumentLanguage, type CompanionChromeKey, type CompanionLanguage } from './locale.ts'
import { AdvisoryReviewCard, selectPendingAdvisories, type AdvisoryCardView, type AdvisoryReviewEntry, type AdvisoryAcceptanceAuthority } from '../../panel/src/client/ported/design/AdvisoryReviewCard.tsx'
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
type SavedBatch = Parameters<DesignRuntime['sendPrompt']>[3]
let onNotificationError = (_message: string, _saved?: SavedBatch, _requestId?: string) => {}
let onNotice = (_message: string) => {}
let lastNotificationFailure: string | undefined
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
const runtime: DesignRuntime = {
  nativePanels,
  readReviewPolicy: () => rpc('readReviewPolicy'),
  updateReviewPolicy: (_session, policy) => rpc('updateReviewPolicy', {policy}),
  readWorkspace: createWorkspacePollReader((_session, knownRevision) => rpc('readWorkspace', { knownRevision, includeConversation: false, panelOnly: designOnly && !trialPanelPage && !studioPage, presentationOnly: true })),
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
    await runtime.sendPrompt(session, `Generate the auto Panel for saved Bundle ${JSON.stringify(skill)} in the current project. Use design_prepare_auto_panel with the exact active Companion connection, follow its prompt, then submit via design_submit_auto_panel; at most one repair. Ready means no work. Do not modify Design Files or retained panel definitions, or launch another model process. This is a UI-only request.`, browserRandomUuid(), [])
    requestLivePoll()
  },
  savePanel: async (_session, skill, state, artifacts, eventId) => {
    const result = await rpc<{commit?: string; superseded?: true}>('savePanel', { skill, state, artifacts, eventId: eventId ?? browserRandomUuid(), includeDerivedStatus:false })
    if (!result.superseded) onNotice(currentChrome('filesSavedNotifying', { host: currentHostLabel() }))
    requestLivePoll()
    return result
  },
  readArtifact: (_session, path, revision, scope) => rpc('readArtifact', { path, revision, scope }),
  readBinaryArtifact: (_session, path, revision, scope) => rpc('readBinaryArtifact', { path, revision, scope }),
  resolveMediaArtifact: (_session, path, revision, signal) => rpc('resolveMediaArtifact', { path, revision }, signal),
  readExecutionLog: (_session, runId, afterSeq, target) => rpc('readExecutionLog', { runId, afterSeq, ...target }),
  readBundleExecutionOutcome: (_session, skill) => rpc('readBundleExecutionOutcome', { skill }),
  sendPrompt: async (_session, text, requestId, saved) => {
    const savedNotification = !!saved?.length
    if (savedNotification) onNotice(currentChrome('sendingToHost', { host: currentHostLabel() }))
    try {
      const result = await rpc<{ accepted?: boolean; status?: string }>('sendPrompt', { text, requestId, saved })
      const notice = requireNotificationAccepted(result, currentHostLabel(), companionChromeMessages(companionLocale.getSnapshot().active))
      if (savedNotification) {
        // Clear only this acknowledged notification, never another save error.
        const panel = panelStore.getSnapshot()
        if (!panel.saving && lastNotificationFailure !== undefined && panel.error === lastNotificationFailure) setSaving(false)
        lastNotificationFailure = undefined
        onNotificationError('', saved, requestId)
      }
      onNotice(notice)
      requestLivePoll()
    } catch (error) {
      if (savedNotification) {
        // Read back the settled delivery before offering a retry.
        requestLivePoll()
        onNotice('')
        lastNotificationFailure = error instanceof Error ? error.message : String(error)
        onNotificationError(lastNotificationFailure, saved, requestId)
      }
      throw error
    }
  },
  listSkills: () => rpc('listSkills'),
  listProjects: () => rpc('listProjects'),
  listAdvisories: () => rpc('listAdvisories'),
  decideAdvisory: (_session, advisoryId, decision) => rpc('decideAdvisory', { advisoryId, decision }),
}

// A Panel action (e.g. selecting a different Bundle) owns only its explicit
// saves. Ordinary chat keeps the existing pending notification behaviour.
const workspaceRuntime: DesignRuntime = {
  ...runtime,
  sendPrompt: (session, text, requestId, saved = [], question) => runtime.sendPrompt(session, text, requestId, saved, question),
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
      .companion-conversation.ygd-studio-conversation{width:auto;min-height:0}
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
      .companion-conversation form[data-composer-card]{padding:12px var(--ds-space-4,16px);border-top:1px solid var(--ds-border-default,ButtonBorder);display:flex;flex-direction:column;gap:8px}
      .companion-input-shell{border:1px solid var(--ds-border-default,ButtonBorder);border-radius:12px;padding:10px 12px;background:var(--ds-bg-white,Canvas);display:flex;flex-direction:column;gap:8px;min-width:0;transition:border-color .15s,box-shadow .15s}
      .companion-input-shell:focus-within{border-color:var(--ds-brand-bg-default,Highlight);box-shadow:0 0 0 2px color-mix(in srgb,var(--ds-brand-bg-default,Highlight) 7%,transparent)}
      .companion-input-shell textarea{resize:none;box-sizing:border-box;width:100%;border:0;border-radius:0;padding:2px 0;background:transparent;color:var(--ds-text-primary,CanvasText);font:inherit;font-size:var(--ygd-panel-text-size,14px);line-height:1.6;outline:none}
      .companion-composer-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}
      .companion-composer-actions button{min-height:32px;border:1px solid var(--ds-border-default,ButtonBorder);border-radius:6px;padding:6px 10px;font-size:12px;line-height:18px}
      .companion-send-group button[type=submit]{flex-shrink:0;background:var(--ds-brand-bg-default,Highlight);border-color:var(--ds-brand-bg-default,Highlight);color:var(--ds-static-white,#fff)}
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
  type CompanionWorkspace = DesignPanelWorkspaceRead & {
    hostCapabilities?: { automaticReviews?: boolean }
    retryableAcceptances?: readonly AdvisoryCardView[]
    continuationInChat?: string; chatReplyPending?: boolean; reviewStatusError?: string; nextAction?: string
    savedContinuations?: readonly { skill: string; eventId: string; commit?: string; status: string; retryable: boolean; retryRequestId?: string; result?: { accepted?: boolean } }[]
  }
  const [workspace, setWorkspace] = useState<CompanionWorkspace>()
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
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [catalog, setCatalog] = useState<DesignProjectCatalogRead>()
  const [thread, setThread] = useState<string>()
  const [folderSupported, setFolderSupported] = useState(false)
  const currentProjectId = workspace?.projectId
  const canOpenFolder = useCallback(async () => !!currentProjectId && folderSupported, [currentProjectId, folderSupported])
  const openFolder = useCallback(async () => {
    const result = await rpc<{opened: boolean}>('openProjectFolder', { projectId: currentProjectId })
    if (!result.opened) throw new Error('Folder unavailable')
  }, [currentProjectId])
  const [copyStatus, setCopyStatus] = useState<'done'|'failed'>()
  useEffect(() => {
    if (!copyStatus) return
    const timer = setTimeout(() => setCopyStatus(undefined), 2000)
    return () => clearTimeout(timer)
  }, [copyStatus])
  const [error, setError] = useState('')
  const kitReloadPending = useRef(false)
  const lastKitReloadError = useRef<string>()
  const [hiddenPollError, hidePollError] = useState('')
  const [catalogError, setCatalogError] = useState<string>()
  const [pollError, setPollError] = useState('')
  const [notification, setNotification] = useState<{ message: string; saved: SavedBatch; requestId?: string }>()
  const [hiddenRetry, hideRetry] = useState<string>()
  const [expanded, setExpanded] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(!designOnly)
  const [conversationOpen, setConversationOpen] = useState(!designOnly)
  const conversationVisible = !trialPanelPage && !designOnly && conversationOpen
  const focusComposer = useCallback(() => {
    const input = () => shellRoot.current?.querySelector<HTMLTextAreaElement>('[data-composer-card] textarea')
    const current = input()
    if (current?.getClientRects().length) return current.focus()
    setConversationOpen(true)
    requestAnimationFrame(() => input()?.focus())
  }, [])
  const panelRuntime = useMemo(() => designOnly || trialPanelPage ? workspaceRuntime
    : { ...workspaceRuntime, composerFocus: () => focusComposer, canOpenProjectFolder: canOpenFolder, openProjectFolder: openFolder },
  [focusComposer, canOpenFolder, openFolder])
  const [notice, setNotice] = useState('')
  const [advisories, setAdvisories] = useState<AdvisoryReviewEntry[]>([])
  const [advisoriesOpen, setAdvisoriesOpen] = useState(false)
  const [advisoryOpeningTarget, setAdvisoryOpeningTarget] = useState<string>()
  const seenAdvisories = useRef(new Set<string>())
  const pendingAdvisories = selectPendingAdvisories(advisories, new Set())
  useEffect(() => {
    // Reopen for newly arrived actionable results, not every polling emission.
    // A manually collapsed/deferred card stays collapsed until a new ID arrives.
    if (!thread || !currentProjectId || trialPanelPage || pollError || workspace?.reviewStatusError) return
    const identity = (id: string) => JSON.stringify([thread, currentProjectId, id])
    const fresh = pendingAdvisories.find(entry => !seenAdvisories.current.has(identity(entry.id)))
    for (const entry of pendingAdvisories) seenAdvisories.current.add(identity(entry.id))
    if (fresh && !advisoriesOpen && !settingsOpen && !expanded) {
      if (designOnly && window.matchMedia('(max-width: 520px)').matches) setSidebarOpen(false)
      setAdvisoryOpeningTarget(fresh.id); setAdvisoriesOpen(true)
      if (!designOnly) setConversationOpen(true)
    }
  }, [advisories, currentProjectId, thread, pollError, workspace?.reviewStatusError, advisoriesOpen, settingsOpen, expanded])
  const [chatWidth, setChatWidth] = useState(savedChatWidth)
  const settingsDialog = useRef<HTMLDialogElement>(null)
  const locale = useCurrentLanguage()
  const chrome = (key: CompanionChromeKey, values?: Record<string, string | number>) => companionChromeText(key, locale, values)
  const continuation = designContinuationOf(workspace?.continuations)
  const continuationKey = continuation && thread && workspace?.projectId
    ? JSON.stringify([thread, workspace.projectId, continuationDismissKey(continuation)]) : undefined
  const [laterContinuation, setLaterContinuation] = useState<string>()
  // A late reply belongs to the invocation that sent it, even after a project
  // switch. Only explicit non-submission releases the same action for retry.
  const attempts = useRef(new Map<string, 'sending' | 'accepted' | 'unknown'>())
  const [, refreshAttempts] = useState(0)
  const continuationAttempt = continuationKey ? attempts.current.get(continuationKey) : undefined
  const currentContinuation = useRef(continuationKey)
  currentContinuation.current = continuationKey
  const lastContinuationError = useRef<string>()
  const continuationStatus = pollError || !panelControlsReady
    ? (locale === 'zh_CN' ? '正在核对设计工作区，请稍后。' : 'Checking the design workspace. Please wait.')
    : !workspace?.access.writable
      ? (locale === 'zh_CN' ? '当前项目只读，不能继续执行。' : 'This project is read-only. Execution cannot continue.')
      : panelDirty
        ? (locale === 'zh_CN' ? '请先保存或撤回面板修改，再继续。' : 'Save or discard the Panel edits before continuing.')
        : panelSaving
          ? (locale === 'zh_CN' ? '请等待当前保存或通知完成。' : 'Wait for the current save or notification to finish.')
            : continuationAttempt === 'sending'
              ? (locale === 'zh_CN' ? '正在发送继续请求…' : 'Sending the continuation request…')
              : continuationAttempt
                ? (locale === 'zh_CN' ? '已尝试提交，请在原会话核对；不会自动重发。' : 'Submission attempted. Check the original conversation; it will not be replayed automatically.')
                : undefined
  const chatHint = workspace?.chatReplyPending
    ? (locale === 'zh_CN' ? '原对话处理中。若已要求继续，无需再点。' : 'Chat is in progress. If you already asked to continue, no further action is needed.')
    : undefined
  // This is one Host entry for a Runtime descriptor, never a Bundle stage guess.
  // Keep local dismissal/submission across conversation hide/show and polling.
  const continuationBar = !trialPanelPage && continuation && continuationKey && laterContinuation !== continuationKey
    ? <DesignContinuationBar key={continuationKey} descriptor={continuation} disabled={!!continuationStatus} status={continuationStatus ?? chatHint}
        onLater={() => setLaterContinuation(continuationKey)}
        onAdjust={conversationVisible ? focusComposer : undefined}
        onContinue={label => {
          const controls = trialControls.current
          if (!thread || continuationStatus || !controls || controls.dirty || controls.saving
            || panelStore.getSnapshot().saving || attempts.current.has(continuationKey)) return
          attempts.current.set(continuationKey, 'sending')
          refreshAttempts(n => n + 1)
          const priorError = lastContinuationError.current
          if (priorError) setError(value => value === priorError ? '' : value)
          void runtime.sendPrompt(thread, label, browserRandomUuid(), []).then(() => {
            attempts.current.set(continuationKey, 'accepted')
          }, (error: unknown) => {
            if (error instanceof Error && 'notSubmitted' in error && error.notSubmitted === true) {
              attempts.current.delete(continuationKey)
            } else {
              attempts.current.set(continuationKey, 'unknown')
            }
            if (currentContinuation.current === continuationKey) {
              const message = error instanceof Error ? error.message : String(error)
              lastContinuationError.current = message
              setError(message)
            }
          }).finally(() => refreshAttempts(n => n + 1))
        }} /> : null

  useEffect(() => { document.documentElement.lang = companionDocumentLanguage(locale) }, [locale])
  const [language, setLanguage] = useState(companionLocale.getPreference)
  useEffect(() => {
    if (!trialPanelPage) return loadCompanionPreferences(companionLocale, rpc('readSettings'), { setLanguage, setError })
  }, [])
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
    setPreferenceError('')
    let desired = patch
    const saved = preferenceWrites.current.then(() => {
      desired = { ...failedPreferences.current, ...patch }
      return rpc('updateSettings', desired)
    })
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
    let failedBatch: SavedBatch
    onNotificationError = (message, saved, requestId) => {
      failedBatch = message ? saved : undefined
      setNotification({ message, saved, requestId })
    }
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
        const next = await runtime.readWorkspace('bound') as CompanionWorkspace & { advisories?: AdvisoryReviewEntry[] }
        if (!disposed) {
          setPollError(''); hidePollError('')
          if (next === lastSnapshot) return
          lastSnapshot = next
          // A follow-up in chat can carry an unsent batch. A successful
          // chat message alone says nothing about the original save.
          if (failedBatch?.length && failedBatch.every(({ eventId, commit }) => next.savedContinuations?.some(entry =>
            entry.eventId === eventId && entry.commit === commit && entry.result?.accepted === true))) {
            const panel = panelStore.getSnapshot()
            if (!panel.saving && panel.error === lastNotificationFailure) setSaving(false)
            lastNotificationFailure = undefined
            onNotificationError('')
          }
          setWorkspace(prior => prior && prior.continuationInChat === next.continuationInChat
            && prior.chatReplyPending === next.chatReplyPending
            && prior.hostCapabilities?.automaticReviews === next.hostCapabilities?.automaticReviews
            && prior.reviewStatusError === next.reviewStatusError && prior.nextAction === next.nextAction && equalWorkspaceEmission(prior, next)
            && JSON.stringify(prior.savedContinuations) === JSON.stringify(next.savedContinuations)
            && JSON.stringify(prior.retryableAcceptances) === JSON.stringify(next.retryableAcceptances)
            && JSON.stringify(prior.access) === JSON.stringify(next.access) ? prior : next)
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
    void rpc<DesignProjectCatalogRead>('listProjects').then(projects => {
      if (!disposed) setCatalog(projects)
    }).catch(() => { if (!disposed) setCatalogError(currentHostLabel()) })
    void rpc<{threadId:string;host?:string;projectFolderAvailable?:boolean;trialPanel?:TrialPanelBinding}>('info')
      .then(info => { if (!disposed) {
        nativeHostLabel = info.host === 'workbuddy' ? 'WorkBuddy' : info.host === 'qwenwork' ? 'QwenWork' : info.host === 'qoder' ? 'Qoder' : info.host === 'claude-code' ? 'Claude Code' : info.host === 'codex' ? 'Codex' : ''
        if (trialPanelPage && info.trialPanel && window.parent !== window) {
          if (info.trialPanel.locale) companionLocale.setPreference(info.trialPanel.locale === 'zh-CN' ? 'zh' : 'en', false)
          trialBridge.current = createTrialPanelBridge(window, info.trialPanel)
          trialBridge.current.update(trialControls.current)
        }
        setFolderSupported(info.projectFolderAvailable === true); setThread(info.threadId)
      } })
      .catch(error => { if (!disposed) setError(String(error)) })
    void poll()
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
          setConversation(prior => JSON.stringify(prior) === JSON.stringify(next.conversation) ? prior : next.conversation)
        }
      } catch {
        if (!disposed) {
          setConversation(prior => ({ ...prior, available: false, recordedStatus: 'unknown', catchingUp: false,
            rows: prior?.rows ?? [], omitted: prior?.omitted ?? 0, error: currentChrome('conversationSyncRetrying') }))
        }
      } finally { busy = false }
    }
    void poll()
    const unsubscribe = subscribeLivePoll(() => { void poll() })
    return () => { disposed = true; unsubscribe() }
  }, [conversationVisible])
  const closeAdvisories = () => {
    setAdvisoriesOpen(false)
    if (designOnly) shellRoot.current?.querySelector<HTMLButtonElement>('.companion-sidebar .dsh-advisory-sidebar-trigger')?.focus({ preventScroll: true })
  }
  const zh = locale === 'zh_CN'
  const projectAssessment = parseClarityView(workspace?.clarity)
  const verified = !pollError && workspace?.access.writable && !workspace.reviewStatusError
  const pendingInChat = !pollError && workspace?.access.writable && !!continuation && workspace.continuationInChat === continuation.invocationId
  const [reminder, setReminder] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!advisoriesOpen || !reminder) return
    const style = document.documentElement.style
    const align = () => {
      const inset = window.innerHeight - reminder.getBoundingClientRect().top + 12
      style.setProperty('--companion-advice-bottom', inset + 'px')
    }
    align()
    const observer = new window.ResizeObserver(align)
    observer.observe(reminder)
    if (reminder.parentElement) observer.observe(reminder.parentElement)
    window.addEventListener('resize', align)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', align)
      style.removeProperty('--companion-advice-bottom')
    }
  }, [reminder, advisoriesOpen])
  const showContinuation = designOnly && !trialPanelPage && continuationBar && !pendingInChat &&
    !pollError && continuationAttempt !== 'accepted'
  const panelOverlay = showContinuation
    ? <div className="companion-continuation-overlay" ref={setReminder} role="region" aria-label={zh ? '设计待办' : 'Pending design action'}>
        {continuationBar}
      </div> : undefined
  const designRunning = !!workspace?.activeMainBundles?.length || workspace?.executionAttempts?.some(run =>
    run.role === 'producer' && (run.phase === 'working' || run.phase === 'queued'))
  const nextAction = verified && !designRunning && !pendingInChat && projectAssessment?.assessment
    && !projectAssessment.needsReassessment && !projectAssessment.activity ? workspace.nextAction?.trim() : undefined
  const displayedPollError = pollError !== hiddenPollError ? pollError : ''
  // Only the last failed save batch belongs to this prompt. Reopening never sends it.
  const receipts = workspace?.savedContinuations ?? []
  const retryId = receipts.at(-1)?.retryRequestId
  const retryBatch = retryId && hiddenRetry !== retryId && thread && !trialPanelPage && !pollError && !error
    && workspace?.access.writable && panelControlsReady && !panelDirty && !panelSaving
    ? receipts.filter(entry => entry.retryRequestId === retryId) : []
  // On reopen the snapshot is authoritative. In a live editor it may still
  // describe the previous save when the next notification finishes.
  const matchesNotice = !notification || (notification.requestId === retryId
    && notification.saved?.length === retryBatch.length
    && notification.saved.every(({ eventId, commit }) => retryBatch.some(entry => entry.eventId === eventId && entry.commit === commit)))
  const canRetry = matchesNotice && retryBatch.length > 0 && retryBatch.every(entry => entry.retryable && entry.status === 'not_submitted' && entry.commit)
  const dismissNotification = () => {
    hideRetry(notification?.requestId ?? retryId)
    setNotification(current => current && { ...current, message: '' })
  }
  const retryNotification = () => {
    if (!thread || !canRetry || panelStore.getSnapshot().saving) return
    dismissNotification()
    const saved = retryBatch.map(({ eventId, commit }) => ({ eventId, commit }))
    // sendPrompt reports failure in the same toast. Never save again or repeat the Bundle.
    void runtime.sendPrompt(thread, chrome('readAndContinuePrompt'), browserRandomUuid(), saved).catch(() => {})
  }
  const sendChat = (text: string) => {
    if (!notification?.message) return runtime.sendPrompt(thread!, text)
    // Chat carries unsent edits implicitly. Its receipt replaces the original
    // request ID even when the host explicitly refuses the follow-up.
    const requestId = browserRandomUuid()
    setNotification({ ...notification, requestId })
    return runtime.sendPrompt(thread!, text, requestId)
  }
  const feedbackError = error || displayedPollError || notification?.message || (canRetry ? chrome('savedNotSent') : '')
  const staleSuggestions = !!pollError || !!workspace?.reviewStatusError
  const narrowPanel = () => designOnly && window.matchMedia('(max-width: 520px)').matches
  const advisoryInbox = advisoriesOpen && workspace?.projectId && thread && <section id="dsh-advisory-composer-inbox" className="dsh-advisory-inbox companion-inbox" aria-label={chrome('designInbox')}>
        <div className="dsh-advisory-inbox-heading">
          <span>{chrome('designSuggestions')}</span>
          <button type="button" className="dsh-advisory-inbox-close" aria-label={chrome('collapseDesignSuggestions')} onClick={closeAdvisories}>×</button>
        </div>
        {verified && projectAssessment && <div className="companion-assessment">
          <ClarityDockReadout singleLine value={workspace.clarity} />
          {nextAction && <p>{nextAction}</p>}
        </div>}
        {staleSuggestions ? <p className="dsh-advisory-empty" role="status">{zh ? '暂时无法同步设计建议。' : 'Design suggestions are temporarily unavailable.'}</p>
          : <div className="dsh-advisory-reading companion-advisory-reader">
            <AdvisoryReviewCard entries={advisories} emptyText={nextAction ? undefined : chrome('designSuggestionsEmpty')}
              retryableAcceptances={workspace.retryableAcceptances}
              key={`${thread}:${workspace.projectId}`} readingScope={`${thread}:${workspace.projectId}`} preferredAdvisoryId={advisoryOpeningTarget}
              onRecordAccepted={async advisory => {
                const result = await rpc<AdvisoryAcceptanceAuthority>('decideAdvisory', { advisoryId: advisory.id, decision: 'accepted' })
                requestLivePoll()
                return result
              }}
              onAccept={async (_advisory, receipt) => {
                if (receipt.notification === 'failed') throw new Error(receipt.notificationError)
              }}
              onDismiss={async (advisory, decision) => { await rpc('decideAdvisory', { advisoryId: advisory.id, decision }); requestLivePoll() }}
              onBatchComplete={closeAdvisories} />
          </div>}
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
      .companion-feedback .retry-notification{margin-inline-start:8px;padding:4px;border:0;background:transparent;color:inherit;font:inherit;text-decoration:underline;cursor:pointer}
      .companion-error{padding:10px;color:var(--ds-error-6,LinkText);white-space:pre-wrap;overflow-wrap:anywhere}
      .companion-advisories{max-height:40%;overflow:auto;padding:8px 12px;flex-shrink:0}
      .companion-sidebar-bottom{margin-top:auto;display:flex;flex-direction:column;gap:8px}
      /* Sidebar popovers mount on body, the settings dialog lives inside the shell. */
      :is(.dsh-current-project-info,.dsh-project-catalog,.dsh-advisory-sidebar-popover>.companion-inbox,.companion-settings-dialog){
        --card-inset:16px;--card-line:var(--ds-line-1,light-dark(#e6e6eb,#393940));
        border:1px solid var(--card-line);border-radius:12px;box-shadow:0 8px 28px light-dark(#0f172a1f,#0005);
        font:400 14px/22px var(--ds-font-main,system-ui,sans-serif)}
      .dsh-current-project-info>header>strong,.dsh-project-catalog-header strong,.companion-inbox .dsh-advisory-inbox-heading,.companion-settings-dialog h2{
        margin:0;font-size:14px;line-height:20px;font-weight:600}
      .dsh-current-project-info>header>button,.companion-settings-dialog>header>button,.companion-inbox .dsh-advisory-inbox-close,.dsh-project-catalog-header button{
        flex:none;width:28px;height:28px;padding:0;border-radius:6px;font:400 20px/1 var(--ds-font-main,system-ui,sans-serif)}
      .companion-settings-dialog{margin:auto;box-sizing:border-box;width:min(440px,calc(100% - 24px));max-height:calc(100dvh - 32px);padding:0;overflow:hidden;background:var(--ds-bg-white);color:var(--ds-text-primary)}
      .companion-root .companion-policy{align-items:stretch}
      .companion-settings-dialog[open]{display:flex;flex-direction:column;gap:0}
      .companion-settings-dialog>header,.dsh-project-catalog-header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex:none;padding:12px var(--card-inset);border-bottom:1px solid var(--card-line)}
      .companion-settings-body{padding:0 var(--card-inset);min-height:0;overflow-y:auto;overscroll-behavior:contain}
      .companion-settings-body>section{display:flex;flex-direction:column;gap:12px;padding:12px 0;border-bottom:1px solid var(--card-line)}
      .companion-settings-body>.companion-policy{border:0;padding-bottom:0}
      .companion-settings-body .dsh-review-settings-actions{position:sticky;bottom:0;background:var(--ds-bg-white,Canvas);padding:12px 0;z-index:2;border-top:1px solid var(--card-line)}
      .companion-settings-body .dsh-review-settings-actions .dsh-review-settings-save{color:var(--ds-text-on-accent,light-dark(white,#18181b))}
      .companion-settings-body .companion-studio-shortcut{display:flex;align-items:center;justify-content:space-between;min-height:32px;font-weight:500}
      .companion-settings-body .companion-studio-shortcut:hover{color:var(--ds-brand-text-primary)}
      .companion-settings-body .companion-policy :is(input,select){scroll-margin-bottom:84px}
      .companion-settings-body .dsh-review-settings-error{scroll-margin-bottom:84px}
      .companion-policy :is(input,select,button):focus-visible{outline:2px solid var(--ds-brand-bg-default,Highlight);outline-offset:2px}
      .companion-policy :disabled{opacity:.55}
      .companion-policy .dsh-review-settings-fields{gap:12px}
      .companion-policy .dsh-review-settings-fields :is(label,legend){font-size:13px;line-height:20px}
      .companion-policy .dsh-review-settings-fields :is(input:not([type=range]),select),.dsh-project-catalog :is(input,select){
        box-sizing:border-box;height:34px;padding:6px 10px;border-radius:8px;font-size:13px;line-height:20px}
      .companion-settings-body .dsh-review-settings-actions button,.dsh-project-catalog :is(.dsh-project-create,.dsh-project-mindset) button{
        min-height:32px;padding:5px 10px;border-radius:8px;font-size:13px;line-height:20px}
      .companion-policy .dsh-review-settings-inline>div[role=status]{margin-top:6px;color:var(--ds-success-text-primary)}
      .dsh-advisory-sidebar-popover .dsh-advisory-inbox-heading,.dsh-advisory-sidebar-popover .dsh-advisory-inbox-close{color:light-dark(#37373e,#ededf2)}
      [data-companion-view=panel-only] .companion-sidebar :is(.dsh-current-project-trigger,.dsh-project-sidebar-trigger,.dsh-advisory-sidebar-trigger){border-radius:6px}
      [data-companion-view=panel-only] .companion-sidebar :is(.dsh-current-project-trigger,.dsh-project-sidebar-trigger,.dsh-advisory-sidebar-trigger):is(:hover,:active,[aria-expanded=true]){background:var(--ds-fill-3,light-dark(#f3f3f3,#2b2b2f));color:var(--ds-text-primary,light-dark(#25252a,#f3f3fa))}
      .dsh-current-project-info{--ds-bg-container:light-dark(#fff,#19191c);--ds-text-primary:light-dark(#25252a,#f3f3fa);--ds-text-secondary:light-dark(#3c3c42,#e8e8ef);--ds-text-tertiary:light-dark(#53535d,#bfbfc9);--ds-fill-3:light-dark(#efeff3,#333339);--ds-line-2:light-dark(#dfdfe4,#414147);--ds-error-6:light-dark(#bc3030,#ff9292);--ds-brand-6:light-dark(#7c5af6,#a68bff);padding:12px var(--card-inset) var(--card-inset)}
      .dsh-current-project-info .dsh-design-project-identity{font-size:14px;line-height:22px}
      .dsh-current-project-info .dsh-design-project-identity>[data-testid=design-dock-meta-name]{white-space:normal;overflow-wrap:anywhere}
      .dsh-current-project-info .dsh-design-project-folder{color:var(--ds-text-secondary);border-radius:6px}
      .companion-session{margin-top:12px;padding-top:12px;border-top:1px solid var(--card-line);font-size:13px;color:var(--ds-text-tertiary)}
      .companion-session>div{display:flex;align-items:center;justify-content:space-between;gap:8px}
      .companion-session code{display:block;margin-top:4px;user-select:all;-webkit-user-select:all;overflow-wrap:anywhere;color:var(--ds-text-primary);font:12px/18px ui-monospace,monospace}
      .companion-session button{min-height:28px;padding:3px 8px;color:var(--ds-brand-6);font:inherit;background:transparent;border:0;cursor:pointer;border-radius:6px}
      .companion-session button:hover{background:var(--ds-fill-3)}
      .companion-root,.dsh-current-project-info,.dsh-project-catalog,.dsh-advisory-sidebar-popover{
        --companion-brand:var(--ds-brand-6,light-dark(#7c5af6,#a68bff));
        --companion-on-brand:var(--ds-text-on-accent,light-dark(#fff,#18181b));
        --dsw-alias-state-business-primary:var(--companion-brand);
        --dsw-alias-label-secondary:light-dark(#475569,#d4d4db);
        --dsw-alias-interactive-bg-hover:light-dark(#f3f3f3,#2b2b2f)}
      .dsh-project-catalog :is(.dsh-project-create,.dsh-project-mindset){padding:12px var(--card-inset);border-color:var(--card-line)}
      .dsh-project-catalog .dsh-project-list{min-height:0;padding:8px}
      .dsh-project-catalog :is(.dsh-project-create,.dsh-project-mindset) button:disabled{
        opacity:1;background:var(--ds-fill-3,light-dark(#efeff3,#333339));border-color:transparent;color:var(--ds-text-tertiary,light-dark(#73737e,#bfbfc9))}
      .dsh-project-catalog :is(.dsh-project-catalog-header>div,.dsh-project-mindset>div,.dsh-project-open){gap:2px}
      .dsh-project-catalog :is(.dsh-project-name,.dsh-project-mindset strong){font-size:14px;line-height:20px;font-weight:500}
      .dsh-project-catalog :is(.dsh-project-catalog-header span,.dsh-project-mindset span,.dsh-project-meta,.dsh-project-catalog-error,.dsh-project-migrate,.dsh-project-delete){font-size:12px;line-height:18px}
      .dsh-project-catalog :is(.dsh-project-create,.dsh-project-mindset) button,.dsh-advisory-sidebar-popover .dsh-advisory-accept{
        background:var(--companion-brand);border-color:var(--companion-brand);color:var(--companion-on-brand)}
      .dsh-project-catalog :is(input,button,select):focus-visible,.dsh-advisory-sidebar-popover button:focus-visible{outline:2px solid var(--companion-brand);outline-offset:1px}
      .dsh-project-catalog .dsh-project-row[data-current]{background:color-mix(in srgb,var(--companion-brand) 10%,transparent)}
      .dsh-project-catalog .dsh-project-row[data-current] .dsh-project-meta{color:light-dark(#5934ba,#c3afff)}
      .dsh-project-catalog .dsh-project-row button:disabled:not(.dsh-project-open){opacity:.52;cursor:default}
      .companion-inbox .dsh-advisory-inbox-heading{padding:4px 8px}
      .companion-advisory-reader{display:contents}
      .companion-advisory-reader>.dsh-advisory-review{border-bottom:1px solid var(--advice-border);border-radius:10px}
      .dsh-advisory-sidebar-popover .dsh-advisory-error,.companion-settings-body .dsh-review-settings-error{color:light-dark(#ae2635,#ffa7ad);background:light-dark(#fff1f1,#3c2025)}
      .companion-root .companion-feedback{top:12px;bottom:auto}
      .companion-sidebar{min-height:0;overflow-y:auto;scrollbar-width:none}
      .companion-sidebar>*{flex-shrink:0}
      @media(max-width:520px){
        [data-companion-view=panel-only] .companion-sidebar[data-collapsed=false]{position:absolute;z-index:80;inset:0 0 0 auto;background:var(--ds-bg-white,Canvas);box-shadow:-2px 0 20px #0002}
        .dsh-advisory-sidebar-popover:has(.companion-assessment){width:calc(100vw - 24px)!important;left:12px!important}}
      .companion-assessment{padding:4px 8px 12px;min-width:0;flex:none;color:light-dark(#282834,#f2f2f7)}
      .companion-assessment .dsh-clarity-dock[data-single-line=true]{max-width:100%;flex-wrap:wrap;gap:6px;font-size:13px;--ds-text-primary:light-dark(#25252a,#f3f3fa);--ds-text-secondary:light-dark(#494952,#dfdfea);--ds-text-tertiary:light-dark(#55555f,#c8c8d6);--ds-line-2:light-dark(#dddde7,#42424b);--ds-success-6:light-dark(#14844c,#59cb8b);--ds-warning-5:light-dark(#c76014,#f6af57);--ds-error-6:light-dark(#ca403c,#fb8989)}
      .companion-assessment .dsh-clarity-dock[data-single-line=true] .dsh-clarity-dock-dims{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));flex:1 1 250px;max-width:360px;gap:12px;margin:0}
      .companion-assessment .dsh-clarity-dock[data-single-line=true] .dsh-clarity-dock-dim{display:flex;min-width:0;align-items:center;gap:5px}
      .companion-assessment .dsh-clarity-dock-stale{background:light-dark(#fff0cc,#453420);color:light-dark(#7e4a10,#fad593)}
      body:has(.companion-assessment) .dsh-clarity-score-tooltip{z-index:calc(var(--z-popover,1100) + 2);background:light-dark(white,#25252c);color:light-dark(#25252a,#f3f3fa);border-color:light-dark(#d8d8e1,#55555f)}
      body:has(.companion-assessment) .dsh-clarity-score-tooltip-stale{color:light-dark(#7e4a10,#fad593)}
      .companion-assessment .dsh-clarity-dock[data-single-line=true] .dsh-clarity-dock-track{display:block;flex:1}
      .companion-assessment .dsh-clarity-dock-dim-readout{gap:3px}
      @media(max-width:355px){.companion-assessment .dsh-clarity-dock[data-single-line=true] .dsh-clarity-dock-dim{flex-direction:column;align-items:stretch;gap:3px}.companion-assessment .dsh-clarity-dock[data-single-line=true] .dsh-clarity-dock-track{flex:none}}
      .companion-assessment p{margin:8px 0 0;line-height:1.6;font-size:14px;overflow-wrap:anywhere}
      body:has(.companion-continuation-overlay) .dsh-advisory-sidebar-popover{top:auto!important;bottom:var(--companion-advice-bottom,136px);max-height:calc(100dvh - var(--companion-advice-bottom,136px) - 12px)!important;overflow:auto}
      .companion-continuation-overlay{position:absolute;z-index:20;inset-inline:12px;bottom:12px;pointer-events:none;display:flex;justify-content:center;max-height:calc(100% - 20px);container-type:inline-size}
      .companion-continuation-overlay>.dsh-design-continuation{pointer-events:auto;inline-size:min(100%,500px);align-self:stretch;margin:0;gap:12px;padding:10px 12px;overflow:auto;border:1px solid light-dark(#ac9cf0,#7c6abb);border-radius:13px;background:light-dark(#faf9ff,#252333);box-shadow:0 4px 22px light-dark(#2b1a6d26,#0008),0 1px 4px #180c411f}
      .companion-continuation-overlay .dsh-design-continuation-text{flex:1 1 76px;gap:5px;overflow-wrap:anywhere;align-items:flex-start}
      .companion-continuation-overlay .dsh-design-continuation-skill{display:flex;align-items:center;gap:6px;border-radius:6px;padding:5px 8px;font-size:13px;line-height:18px;font-weight:600;color:light-dark(#4a318f,#e0d5ff);background:light-dark(#ece6ff,#413562)}
      .companion-continuation-overlay .dsh-design-continuation-skill:before{content:'';width:7px;height:7px;border-radius:50%;flex:none;background:var(--companion-brand)}
      .companion-continuation-overlay .dsh-design-continuation-actions{margin-inline-start:auto;gap:8px}
      .companion-continuation-overlay .dsh-design-continuation-actions button{font:inherit;font-size:13px;line-height:18px;min-height:34px;padding:7px 12px;border-radius:8px;white-space:normal;overflow-wrap:anywhere}
      .companion-continuation-overlay .dsh-design-continuation-continue{background:var(--companion-brand)!important;border-color:transparent!important;color:var(--companion-on-brand)!important;font-weight:600!important}
      .companion-continuation-overlay .dsh-design-continuation-actions button:focus-visible{outline:2px solid light-dark(#5632c7,#cebaff);outline-offset:2px}
      @container(max-width:340px){.companion-continuation-overlay>.dsh-design-continuation{padding:8px;gap:6px}.companion-continuation-overlay .dsh-design-continuation-actions{gap:6px}.companion-continuation-overlay .dsh-design-continuation-actions button{padding-inline:9px}}
      .companion-settings-dialog::backdrop{background:#0005}
      .companion-settings-dialog h3{margin:0;font-size:14px;line-height:20px;font-weight:600}
      .companion-settings-dialog p{margin:0;overflow-wrap:anywhere}
      .companion-settings-dialog a{color:inherit;text-decoration:none}
      .companion-settings-dialog .companion-settings-field{display:flex;flex-direction:column;gap:8px;width:100%;min-width:0}
      .companion-settings-context{color:var(--ds-text-tertiary);font-size:12px;line-height:20px}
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
      [data-companion-view=panel-only] .companion-sidebar[data-collapsed=true] :is(.dsh-project-sidebar-trigger,[data-advisory-entry=sidebar] .dsh-advisory-sidebar-trigger){border-radius:6px}
      [data-companion-view=panel-only] .companion-sidebar[data-collapsed=true] :is(.dsh-project-sidebar-trigger,[data-advisory-entry=sidebar] .dsh-advisory-sidebar-trigger):is(:hover,:active,[aria-expanded=true]){background:var(--ds-fill-3,light-dark(#f3f3f3,#2b2b2f))}
      [data-companion-view=panel-only] .companion-sidebar[data-collapsed=true] :is(.dsh-project-sidebar-trigger,[data-advisory-entry=sidebar] .dsh-advisory-sidebar-trigger):focus-visible{outline:2px solid var(--ds-brand-bg-default,Highlight);outline-offset:2px}
      [data-companion-view=panel-only] .companion-sidebar[data-collapsed=true] [data-advisory-entry=sidebar]{--dsw-specific-sidebar-fill:var(--ds-bg-white,light-dark(#fff,#19191c))}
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
        projectName={workspace.projectName} projectPath={workspace.projectPath}
        canOpenProjectFolder={canOpenFolder} openProjectFolder={openFolder}>
        {thread && <section className="companion-session">
          <div><span>{currentHostLabel()} {zh ? '对话 ID' : 'conversation ID'}</span>
            <button type="button" aria-label={zh ? '复制对话 ID' : 'Copy conversation ID'} onClick={async () => {
              try { await navigator.clipboard.writeText(thread); setCopyStatus('done') }
              catch { setCopyStatus('failed') }
            }}>{copyStatus === 'done' ? (zh ? '已复制' : 'Copied') : (zh ? '复制' : 'Copy')}</button>
          </div>
          <code dir="ltr">{thread}</code>
          {copyStatus === 'failed' && <span role="status">{zh ? '可选中上方 ID 手动复制。' : 'Select the ID to copy it manually.'}</span>}
        </section>}
      </CurrentProjectSidebarEntry>}
      <DesignProjectSidebarEntry boundOnly side={designOnly ? 'right' : 'left'} wide={sidebarOpen} expanded={expanded} catalog={catalog ?? null} loading={!catalog && !catalogError} error={catalogError ? (zh ? '项目列表暂时不可用，请刷新。' : 'Project list unavailable. Refresh to retry.') : undefined}
        onToggle={() => { setAdvisoriesOpen(false); if (narrowPanel() && !expanded) setSidebarOpen(false); setExpanded(value => !value) }} onRefresh={() => {
          if (kitReloadPending.current) return
          kitReloadPending.current = true
          void (async () => {
            const reload = await rpc<{ status: string; error?: string }>('reloadKit')
            requestLivePoll()
            if (reload.status === 'rejected') throw new Error(reload.error)
            setCatalog(await rpc<DesignProjectCatalogRead>('listProjects')); setCatalogError(undefined)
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
        <AdvisorySidebarEntry disconnected={staleSuggestions} runtime={workspace?.advisoryRuntime}
          wide={sidebarOpen} entries={advisories} expanded={advisoriesOpen && (designOnly || conversationVisible)}
          popoverContent={designOnly ? advisoryInbox : undefined}
          onToggle={() => { if (narrowPanel() && !advisoriesOpen) setSidebarOpen(false); setExpanded(false); setAdvisoryOpeningTarget(undefined); if (!designOnly) setConversationOpen(true); setAdvisoriesOpen(value => !value || (!designOnly && !conversationVisible)) }} />
        <button type="button" className="companion-sidebar-action" aria-label={chrome('settings')} title={chrome('settings')} onClick={() => { setExpanded(false); setAdvisoriesOpen(false); setSettingsOpen(true); settingsDialog.current?.showModal() }}>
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
        onClose={() => { setConversationOpen(false); document.querySelector<HTMLButtonElement>('.companion-sidebar-action')?.focus() }} send={sendChat}
        beforeComposer={conversationVisible && advisoryInbox} continuation={conversationVisible && continuationBar} />}
      {conversationVisible && <ConversationResize locale={locale} width={chatWidth} onChange={resizeChat} />}
      <div className="dsh-design-dock">
        {workspace && thread ? <DesignWorkspace hideProjectHeader={designOnly} {...workspace} panelOverlay={panelOverlay} experienceAvailable preferences={designOnly ? undefined : preferences} sessionId={thread} runtime={panelRuntime} dockOpen
          presentation={trialPanelPage ? 'panel-only' : 'workspace'} demonstrationSave={trialPanelPage} onControlsChange={publishControls}
          hostReportedSaveError={lastNotificationFailure} /> : <PanelContentState state="loading" kind="panel" message={chrome('designFilesReading')} />}
        {!designOnly && !conversationVisible && continuationBar}
      </div>
      </div>
      {(feedbackError || notice) && <div className={`dsh-design-toast companion-feedback${feedbackError ? ' dsh-design-toast-error' : ''}`}>
        <div><span role={feedbackError ? 'alert' : 'status'} className={feedbackError ? 'companion-error' : undefined}>{feedbackError || notice}</span>
          {canRetry && <button type="button" className="retry-notification" onClick={retryNotification}>{chrome('retryNotification')}</button>}
          {!!feedbackError && notice && <p role="status">{notice}</p>}</div>
        <button type="button" aria-label={chrome('dismissNotice')} onClick={() => { setError(''); hidePollError(pollError); dismissNotification(); onNotice('') }}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button>
      </div>}
    </main>
    <dialog className="dsh-design-panel companion-settings-dialog" ref={settingsDialog} onClose={() => { setSettingsOpen(false) }} aria-label={chrome('designSettings')}>
      <header><h2>{chrome('settings')}</h2><Button variant="ghost" type="button" aria-label={chrome('closeSettings')} onClick={() => settingsDialog.current?.close()}><span aria-hidden="true">×</span></Button></header>
      <div className="companion-settings-body">
        {(!designOnly || !!preferenceError) && <section>
        {!designOnly && <div className="companion-settings-field">
        <PanelFieldCaption label={chrome('language')} htmlFor="companion-language" locale={locale} />
        <PanelSelect id="companion-language" value={language} options={[
          { value: 'auto', label: chrome('browserDefault') }, { value: 'zh', label: '中文' }, { value: 'en', label: 'English' },
        ]} onValueChange={preference => {
          const value = preference as CompanionLanguage
          void changeLanguage(value).catch(() => { /* Existing preference feedback retains the retry. */ })
        }} />
        </div>}
        {preferenceError && <div role="alert"><p>{preferenceError}</p><Button variant="outline" type="button" onClick={() => {
          if (failedPreferences.current) void savePreferences(failedPreferences.current).catch(() => {})
        }}>{chrome('retryPreferences')}</Button></div>}
      </section>}
        <section>
          <a className="companion-studio-shortcut" href={transport.headers['X-Design-Token'] ? `?view=studio#${encodeURIComponent(transport.headers['X-Design-Token'])}` : '?view=studio'} target="_blank" rel="noopener noreferrer" onClick={() => settingsDialog.current?.close()}><span>{zh ? '打开 Design Studio' : 'Open Design Studio'}</span><span aria-hidden="true">↗</span></a>
          {!designOnly && <Button variant="outline" type="button" onClick={() => resizeChat(DEFAULT_CHAT_WIDTH)}>{chrome('restoreChatLayout')}</Button>}
        </section>
        {settingsOpen && thread && workspace?.projectId && <section className="companion-policy">
          <h3>{zh ? '设计评审' : 'Design reviews'}</h3>
          {workspace.hostCapabilities?.automaticReviews === false && <p role="status">
            {zh ? '当前会话无法自动评审。你可以在主对话中请求评审。' : 'Automatic reviews are unavailable in this session. You can request a review in the main conversation.'}
          </p>}
          <ReviewPolicyControl key={JSON.stringify([thread, workspace.projectId])} sessionId={thread} runtime={runtime} inline onClose={() => settingsDialog.current?.close()} />
        </section>}
      </div>
    </dialog>
  </div>
}
const readStudioConversation = () => readConversation('bound')
const checkStudioConnection = () => checkStudioTrialConnection(studioTrials)

function StudioPage(): ReactElement {
  const locale = useCurrentLanguage()
  const [handoff] = useState(() => {
    try { return { request: studioConversationHandoff(location.search), error: false } }
    catch { return { request: undefined, error: true } }
  })
  useEffect(() => { document.documentElement.lang = companionDocumentLanguage(locale); document.title = 'Yugoo Design · Studio' }, [locale])
  useEffect(() => bindDesignHostLocale(companionLocale), [])
  useEffect(() => loadCompanionPreferences(companionLocale, rpc('readSettings')), [])
  const presentation = new URLSearchParams(location.search).get('presentation') === 'content-only' ? 'content-only' : 'conversation'
  return <><style>{DOCK_CSS}{CONVERSATION_CSS}{'html,body,#root{height:100%;margin:0}body{overflow:hidden}'}</style>{handoff.error ? <StudioEntryFeedback error={companionChromeText('studioLinkIncomplete', locale)} locale={locale === 'zh_CN' ? 'zh' : 'en'} onOpenCatalog={() => location.assign('?view=studio')} /> : <StudioConversationLayout locale={locale === 'zh_CN' ? 'zh' : 'en'} rpc={rpc} readConversation={readStudioConversation} checkConnection={checkStudioConnection} presentation={presentation} initialRequest={handoff.request}>{(renderInstanceWorkbench, initialInstance, renderContent) => <StudioWorkspace renderContent={renderContent} initialInstance={initialInstance} renderInstanceWorkbench={renderInstanceWorkbench} locale={locale === 'zh_CN' ? 'zh' : 'en'} onLocaleChange={value => companionLocale.setPreference(value)} client={studioClient} instances={studioInstances} trials={studioTrials} authoring={studioAuthoring} componentLibrary={studioComponentLibrary} renderSelect={PanelSelect} contentClient={studioContentClient} />}</StudioConversationLayout>}</>
}
createRoot(document.getElementById('root')!).render(<CanvasFontRoot>{studioPage ? <StudioPage /> : <App />}</CanvasFontRoot>)
