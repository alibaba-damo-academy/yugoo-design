/** Companion-local UI preference, independent of DSH and project design facts. */
export type CompanionLanguage = 'auto' | 'en' | 'zh'
export const COMPANION_LANGUAGE_KEY = 'design-companion-language'
const chromeZh = {
  sidebar: '侧边栏', collapseSidebar: '收起侧边栏', expandSidebar: '展开侧边栏',
  conversation: '对话', collapseConversation: '收起对话', expandConversation: '展开对话',
  backgroundReviews: '后台评审', closeBackgroundReviews: '关闭后台评审', pending: '待处理', running: '运行中',
  settings: '设置', designSettings: '设计系统设置', closeSettings: '关闭设置',
  language: '语言', browserDefault: '跟随浏览器',
  interfacePreferencesSaveFailed: '设置未保存，重新打开可能恢复原设置。', retryPreferences: '重试保存',
  designSuggestions: '设计建议', maxSuggestions: '最大建议数', saveSettings: '保存设置', settingsSaved: '设置已保存',
  display: '显示', restoreChatLayout: '恢复聊天与设计区 3:7',
  designStudio: 'Design Studio', studioDescription: '查看 Kit、Bundle 及其源文件，保留当前对话。',
  openStudio: '打开 Studio', closeStudio: '关闭 Studio',
  nativeConnection: '原生连接', connecting: '连接中',
  nativeConnectionDescription: '权限审批和原生问题仍在 {host} 中处理。此处不修改模型、权限或账号设置。',
  nativeAgent: "原生 Agent",
  messageDelivery: '消息投递', deliverySubmission: '投递：', deliveryConsumption: '消费：',
  deliveryQueued: '已入队', deliveryResumeQueued: '已保留，等待原会话恢复',
  deliveryHookReceived: '宿主已接收', deliveryHostAccepted: '宿主已接收',
  deliverySubmitted: '接口已接收，结果待确认', deliveryNotSubmitted: '尚未提交',
  deliveryUnavailable: '宿主不可连接', deliveryDenied: '宿主已拒绝', deliveryExpired: '审批已过期',
  deliveryHeld: '等待宿主审批', deliveryUnknown: '提交结果未确认',
  deliveryWaiting: '等待 Agent 接收', deliveryUnconfirmed: 'Agent 接收尚未确认',
  conversationTitle: "{host} 对话",
  workRunning: "运行中",
  conversationThinking: "思考中…",
  workBackground: "正在处理后台评审",
  workWaiting: "等待你回答",
  workCompleted: "本轮已结束",
  workInterrupted: "已中断",
  workFailed: "失败",
  workUnknown: "状态同步中",
  unknown: "未知",
  connectionInfo: "连接信息",
  conversationStatusUnknown: "尚未确认主对话状态；不表示正在运行。",
  mainConversationStatus: "主对话：{state}",
  conversationSessionBoundary: "仅同步本项目本次设计会话；此前记录请在 {host} 中查看。刷新或重开不会重设同步起点。",
  conversationRecordedMessages: "同步原生已记录消息，非逐 token 直播。权限审批和需要回答的问题请在 {host} 中处理；Producer 日志随历史显示，Worker 日志在对应产物中显示。",
  closeConversation: "关闭对话区域",
  conversationReading: "正在读取会话…",
  conversationCatchingUp: "正在追赶会话记录…",
  conversationRecent: "显示最近 {count} 条；更早记录请在 {host} 中查看。",
  nativeQuestion: "原生提问",
  nativeAnswerInHost: "请在 {host} 中选择或回答；此处同步展示，不代替原生回答。",
  nativeQuestionEnded: "原生提问调用已结束，请以 {host} 中的结果为准。",
  conversationEarlierTask: "该任务的启动条目不在当前历史窗口中",
  messageCurrentHost: "发送给当前 {host} 会话",
  messagePlaceholder: "发送到同一个 {host} 会话…（Enter 发送，Shift+Enter 换行）",
  sending: "正在发送…",
  sendToHost: "发送到 {host}",
  moreSendOptions: "更多发送操作",
  notifying: "正在通知…",
  readAndContinue: "读取当前设计文件并继续",
  readAndContinuePrompt: "请读取当前设计文件，基于已保存的内容继续设计。",
  resizeConversation: "调整聊天区宽度",
  reviewStatus: "评审状态",
  reviewSummary: "GRA 结果进入设计建议；U/S/T 由主对话评估。同步评审须经你确认，会占用主对话；此处不启动或重跑评审。",
  reviewDisconnected: "状态同步已断开，以下为上次记录。",
  reviewStorageUnavailable: "评审状态暂不可用。你可以继续编辑和保存设计。",
  reviewProfileGrounding: "事实一致性",
  reviewProfileReflection: "反思评审",
  reviewProfileAlignment: "意图对齐",
  reviewProfileClarity: "清晰度评估",
  reviewDue: "待评估",
  reviewPrepared: "等待原生绑定",
  reviewRunning: "后台运行中",
  reviewCompleted: "已完成",
  reviewUnsubmitted: "子代理已结束，结果未提交",
  reviewFailed: "评审失败",
  reviewInterrupted: "已中断",
  reviewUnknown: "后台执行状态未知",
  reviewUnavailable: "原生状态暂不可读",
  reviewStale: "结果已过期",
  reviewForegroundPrepared: "等待主对话同步评审",
  reviewForegroundRunning: "主对话同步评审中",
  reviewForegroundUnknown: "同步评审状态未知",
  reviewForegroundUnsubmitted: "评审结果尚未提交",
  reviewForegroundUnavailable: "同步评审暂不可用",
  reviewExecutionUnavailable: "本次评审暂不可执行，已有记录保留。后台不可用时，可在原对话选择关闭自动评审，或确认本次同步检查；手动检查仍可用。",
  reviewSourceChanged: "依据或工作范围已变化",
  reviewEmpty: "暂无评审状态。",
  reviewActivityHistory: "后台操作记录 · {count} 项",
  designInbox: "设计建议收件箱",
  collapseDesignSuggestions: "收起设计建议",
  designFilesReading: "正在读取设计文件…",
  dismissNotice: "关闭提示",
  previewSingleProject: "当前预览绑定单个项目；新建、迁移、切换与移除尚未接通。",
  projectKitLabel: "设计套件：",
  projectNeedsRecovery: "（待恢复）",
  notSelected: "未选择",
  filesSavedNotifying: "文件已保存。正在通知 {host}；通知失败不会撤销保存。",
  sendingToHost: "正在发送到 {host}…",
  notificationSubmittedUnverified: "{host} 消息接口已接收；请在原会话确认回复，不要重复发送。",
  notificationUserAccepted: "{host} 已接收用户消息；请等待原会话回复。",
  notificationQueuedForResume: "通知已保留，等待 {host} 原会话恢复；请在原会话发一条消息，恢复后会读取待处理事件。无需再次保存。",
  notificationQwenEvent: "这是事件通知，尚未作为用户消息提交；请回到 QwenWork 原会话继续。若需自动发送，请以桌面输入模式重开面板。",
  notificationHookReceived: "{host} 原生 Hook 已接收通知；不表示 Agent 已执行或完成。",
  notificationQueued: "{host} 已将通知入队；这不表示 Agent 已开始或完成工作。",
  notificationBusy: "原会话正在处理任务，本条消息尚未提交。请等当前任务结束后再发送；已保存文件不受影响。",
  notificationHeld: "通知等待原生审批。请在 Qoder 的 /peers 中处理；不要重复发送。",
  notificationDenied: "原生会话拒绝了通知；已保存文件不受影响。请检查原生接收策略。",
  notificationExpired: "原生通知审批已过期；已保存文件不受影响。",
  notificationUnavailable: "原生会话当前不可连接；已保存文件不受影响。",
  savedNotSent: "设计已保存，通知未发到原对话。", retryNotification: "重试通知",
  notificationUnknown: "通知送达未确认。请先核对原生会话，不能认为未收到，也不要盲目重发。",
  studioManualFallback: "仍可手工编辑、保存或导入导出；这些操作需要本地服务保持在线。",
  studioProposalNotSelected: "尚未选择具体的修改建议。",
  studioProposalConnectionChanged: "候选连接或工作副本已变化，请核对；不会重试保存。",
  studioPreviewScopeChanged: "修改的预览范围已变化，请重新打开。",
  studioDraftDoesNotMatch: "当前草稿与已校验的修改不一致，请重新检查。",
  studioSavingUnavailable: "当前连接不支持保存源码修改。",
  studioAuthoringClosed: "对象创作已退出，请在当前对象中重新操作。",
  studioEntryConnectionUnavailable: "原对话连接不匹配或暂不可用，请恢复原连接后重新打开工作副本。",
  studioConversationChanged: "原对话绑定已变化。",
  studioProposalWrongRequest: "候选回执不属于这次请求，未采用。",
  studioProposalWrongCopy: "候选与当前工作副本不一致，未采用。",
  studioProposalListUnavailable: "修改建议列表不可用，请核对原对话。",
  studioProposalOutsideCopy: "修改建议不属于当前工作副本，未采用。",
  studioProposalChanged: "修改建议已改变，请核对原对话。",
  studioConnectionChecking: "正在检查宿主消息通道。",
  studioConnectionUnavailable: "当前无法使用宿主消息通道。",
  studioConnectionUnknown: "尚未确认宿主消息通道是否可用。",
  studioHistoryUnavailable: "当前无法读取宿主对话记录。",
  studioHistorySyncing: "正在同步本次创作的对话起点。",
  studioAuthoringNotOpen: "对象创作未打开。",
  studioDeliveryPending: "送达尚未确认。请先核对原对话，输入已保留。",
  studioSaveProposalFirst: "请先保存或还原右侧待保存修改；会话输入会保留。",
  studioBindingChecking: "正在核对原对话连接…",
  studioOpenCopyFirst: "打开一个 Kit 或 Bundle 工作副本后，即可在这里提出定制要求。",
  studioSaveSourceFirst: "请先保存或还原右侧未提交的源码修改；会话输入会保留。",
  studioWorkingCopyBusy: "工作副本操作进行中，请稍候。",
  studioWorkingCopyUnavailable: "工作副本不可用。",
  studioTargetChangedBeforeSend: "编辑对象或内容已改变，请核对当前文件后重新发送。",
  studioConnectionNotReady: "宿主连接或对话记录尚未就绪，输入已保留；可继续手工编辑。",
  studioSending: "正在发送到原对话…",
  studioReceiptWrongConversation: "送达回执不属于当前主对话；请先在原对话核对，不要重复发送。",
  studioDeliveryUnknown: "送达结果未知；输入已保留，请先在原对话核对，不要重复发送。",
  studioSentToPreviousCopy: "请求已投递给原工作副本，但当前选择已变化；输入已保留，请先核对原对话，不要重复发送。",
  studioRequestFailed: "请求暂时无法完成",
  studioDeliveryUnconfirmedTitle: "消息送达尚未确认，请先核对原对话",
  studioNotSubmittedTitle: "本条消息未提交，请核对后再试",
  studioNotSubmittedPrefix: "本条消息未提交。",
  studioProposalVersion: "待保存修改版本",
  studioSelectProposal: "选择待保存修改（{count}）",
  studioProposalOneFile: "修改 {number} · {file} · {count} 个文件",
  studioProposalManyFiles: "修改 {number} · {file} · {count} 个文件",
  studioSourceFiles: "源文件",
  studioProposalReadFailed: "暂时无法读取修改建议",
  studioProposalInputsKept: "输入和修改均已保留。请核对原连接后重试，仍可继续手工编辑。",
  studioRereadProposals: "重新读取建议",
  studioChangesSaved: "修改已保存到同一工作副本。",
  studioExpandConversation: "展开原对话",
  studioSendFailureHelp: "输入已保留。请核对连接与原对话后，再明确发送请求。",
  studioCheckConnection: "重新检查宿主连接",
  studioCurrentCopy: "当前工作副本：{title} · {kind}",
  studioCurrentFile: "当前文件：{file}",
  studioConversationScope: "显示进入本次创作后的对话。要求发送到当前宿主对话；修改在右侧预览，由你决定是否保存。",
  studioDeliveryFailureHelp: "输入已保留。请先核对原对话，确认结果后再明确发送。",
  studioProposalFailureHelp: "原始文件和输入均已保留。请核对连接后重新读取，或继续手工编辑。",
  studioCheckedConversation: "我已核对原对话",
  studioBindingChangedWithDraft: "原对话连接已变化；输入已保留，请重新打开当前连接后核对工作副本。",
  studioHistoryUnavailableWithDraft: "当前无法读取宿主对话记录，输入已保留。",
  studioBindingUnavailableWithDraft: "当前无法核对原对话绑定，输入已保留；请恢复连接后核对当前工作副本。",
  studioRequestScopeChanged: "当前工作副本、版本或预览对象已改变。输入已保留，请针对当前对象明确发送新的请求。",
  reviewActivityUnreadable: "后台操作记录暂不可读。",
  reviewActivityLastReceived: "后台操作记录暂不可读；以下保留上次收到的记录。",
  conversationSyncRetrying: "会话同步已断开，正在重试；以下保留上次收到的记录。",
  settingsSaveFailed: "设置未能保存，输入已保留，请重试。",
  designSuggestionsEmpty: "暂无待处理的设计建议。",
  studioLinkIncomplete: "修改建议链接不完整，请从原对话重新打开。",
} as const
const chromeEn: Record<keyof typeof chromeZh, string> = {
  sidebar: 'Sidebar', collapseSidebar: 'Collapse sidebar', expandSidebar: 'Expand sidebar',
  conversation: 'Conversation', collapseConversation: 'Collapse conversation', expandConversation: 'Expand conversation',
  backgroundReviews: 'Background Reviews', closeBackgroundReviews: 'Close background reviews', pending: 'Needs attention', running: 'Running',
  settings: 'Settings', designSettings: 'Design System settings', closeSettings: 'Close settings',
  language: 'Language', browserDefault: 'Browser default',
  interfacePreferencesSaveFailed: 'This change was not saved. Reopening may restore the previous setting.', retryPreferences: 'Try saving again',
  designSuggestions: 'Design Suggestions', maxSuggestions: 'Maximum suggestions', saveSettings: 'Save settings', settingsSaved: 'Settings saved',
  display: 'Display', restoreChatLayout: 'Restore 30/70 layout',
  designStudio: 'Design Studio', studioDescription: 'Browse Kits, Bundles and their source files without leaving your conversation.',
  openStudio: 'Open Studio', closeStudio: 'Close Studio',
  nativeConnection: 'Native Connection', connecting: 'Connecting',
  nativeConnectionDescription: 'Handle permission approvals and questions in {host}. Model and account settings stay in your host.',
  nativeAgent: "Native Agent",
  messageDelivery: 'Message delivery', deliverySubmission: 'Delivery: ', deliveryConsumption: 'Consumption: ',
  deliveryQueued: 'Queued', deliveryResumeQueued: 'Saved, awaiting conversation resume',
  deliveryHookReceived: 'Host received', deliveryHostAccepted: 'Host received',
  deliverySubmitted: 'API received; outcome unconfirmed', deliveryNotSubmitted: 'Not submitted',
  deliveryUnavailable: 'Host unavailable', deliveryDenied: 'Host denied', deliveryExpired: 'Approval expired',
  deliveryHeld: 'Awaiting host approval', deliveryUnknown: 'Submission unconfirmed',
  deliveryWaiting: 'Awaiting Agent reception', deliveryUnconfirmed: 'Agent reception unconfirmed',
  conversationTitle: "{host} Conversation",
  workRunning: "Running",
  conversationThinking: "Thinking…",
  workBackground: "Background reviews running",
  workWaiting: "Waiting for your answer",
  workCompleted: "Turn complete",
  workInterrupted: "Interrupted",
  workFailed: "Failed",
  workUnknown: "Syncing status",
  unknown: "Unknown",
  connectionInfo: "Connection information",
  conversationStatusUnknown: "Conversation status is not confirmed.",
  mainConversationStatus: "Main conversation: {state}",
  conversationSessionBoundary: "Only this project’s current design session is shown. View earlier messages in {host}. Refreshing or reopening keeps the same starting point.",
  conversationRecordedMessages: "Messages sync after they are recorded in {host}. Handle approvals and questions there. Producer activity appears here; Worker activity appears with its output.",
  closeConversation: "Close conversation",
  conversationReading: "Loading conversation…",
  conversationCatchingUp: "Syncing recent messages…",
  conversationRecent: "Showing the latest {count} messages. View earlier messages in {host}.",
  nativeQuestion: "Question from your agent",
  nativeAnswerInHost: "Answer this question in {host}.",
  nativeQuestionEnded: "This question has closed. Check {host} for the result.",
  conversationEarlierTask: "This task started before the messages shown here.",
  messageCurrentHost: "Message the current {host} conversation",
  messagePlaceholder: "Message {host}… (Enter to send, Shift+Enter for a new line)",
  sending: "Sending…",
  sendToHost: "Send to {host}",
  moreSendOptions: "More send options",
  notifying: "Notifying…",
  readAndContinue: "Read saved design and continue",
  readAndContinuePrompt: "Read the current Design Files and continue the design from the saved content.",
  resizeConversation: "Resize conversation",
  reviewStatus: "Review Status",
  reviewSummary: "GRA findings appear in Design Suggestions; the main conversation assesses U/S/T. A review in the main conversation needs your confirmation and uses that conversation. This view shows review status.",
  reviewDisconnected: "Status sync is disconnected. Showing the last received status.",
  reviewStorageUnavailable: "Review status is unavailable. You can continue editing and saving your design.",
  reviewProfileGrounding: "Consistency Review",
  reviewProfileReflection: "Reflection Review",
  reviewProfileAlignment: "Intent Alignment",
  reviewProfileClarity: "Clarity Assessment",
  reviewDue: "Due",
  reviewPrepared: "Waiting for the agent connection",
  reviewRunning: "Running in the background",
  reviewCompleted: "Completed",
  reviewUnsubmitted: "Agent finished without submitting a result",
  reviewFailed: "Review failed",
  reviewInterrupted: "Interrupted",
  reviewUnknown: "Background status unknown",
  reviewUnavailable: "Agent status unavailable",
  reviewStale: "Out of date",
  reviewForegroundPrepared: "Waiting for review in the main conversation",
  reviewForegroundRunning: "Reviewing in the main conversation",
  reviewForegroundUnknown: "Main conversation review status unknown",
  reviewForegroundUnsubmitted: "Review result not submitted",
  reviewForegroundUnavailable: "Review in the main conversation unavailable",
  reviewExecutionUnavailable: "This review cannot run right now. Previous results are kept. In the original conversation, you can turn off automatic reviews or confirm a review there. You can still request a manual review.",
  reviewSourceChanged: "The source or review scope has changed.",
  reviewEmpty: "No review status yet.",
  reviewActivityHistory: "Background Activity ({count})",
  designInbox: "Design Suggestions Inbox",
  collapseDesignSuggestions: "Collapse design suggestions",
  designFilesReading: "Loading Design Files…",
  dismissNotice: "Dismiss notice",
  previewSingleProject: "This preview is bound to one project. Project creation, migration, switching and removal are unavailable here.",
  projectKitLabel: "Kit: ",
  projectNeedsRecovery: " (needs recovery)",
  notSelected: "Not selected",
  filesSavedNotifying: "Files saved. Notifying {host}… Your saved changes are kept if delivery fails.",
  sendingToHost: "Sending to {host}…",
  notificationSubmittedUnverified: "{host} accepted the message. Check the original conversation for a reply before sending again.",
  notificationUserAccepted: "{host} received your message. Wait for a reply in the original conversation.",
  notificationQueuedForResume: "The notification is saved for {host}. Send a message in the original conversation to resume it and read pending events. Your files are already saved.",
  notificationQwenEvent: "QwenWork received an event notification, not a user message. Continue in the original QwenWork conversation. To send automatically, reopen the panel in desktop input mode.",
  notificationHookReceived: "{host} received the notification through its native hook. Execution has not been confirmed.",
  notificationQueued: "{host} queued the notification. Check the original conversation for progress.",
  notificationBusy: "The original conversation is busy. This message was not submitted. Wait for the current task to finish, then send it again. Your saved files are unchanged.",
  notificationHeld: "Approve the notification in Qoder’s /peers view. Do not resend it.",
  notificationDenied: "The original conversation rejected the notification. Check its notification policy. Your saved files are unchanged.",
  notificationExpired: "Notification approval expired. Your saved files are unchanged.",
  notificationUnavailable: "The original conversation is unavailable. Your saved files are unchanged.",
  savedNotSent: "Design saved. The original conversation was not notified.", retryNotification: "Retry notification",
  notificationUnknown: "Delivery is unconfirmed. Check the original conversation before sending again.",
  studioManualFallback: "You can still edit, save, import and export while the local service is online.",
  studioProposalNotSelected: "No proposed changes are selected. Open the changes again.",
  studioProposalConnectionChanged: "The connection or working copy has changed. Check it before saving again.",
  studioPreviewScopeChanged: "The preview scope has changed. Open the changes again.",
  studioDraftDoesNotMatch: "The current draft differs from the validated changes. Check the draft before saving.",
  studioSavingUnavailable: "This connection does not support saving source changes.",
  studioAuthoringClosed: "This editing session has closed. Reopen the current Kit or Bundle to continue.",
  studioEntryConnectionUnavailable: "The original conversation connection has changed or is unavailable. Restore it, then reopen the working copy.",
  studioConversationChanged: "The original conversation connection has changed.",
  studioProposalWrongRequest: "These proposed changes belong to another request and were not opened.",
  studioProposalWrongCopy: "These proposed changes do not match the current working copy and were not opened.",
  studioProposalListUnavailable: "The proposed changes could not be loaded. Check the original conversation.",
  studioProposalOutsideCopy: "These proposed changes belong to another working copy and were not opened.",
  studioProposalChanged: "The proposed changes have changed. Check the original conversation.",
  studioConnectionChecking: "Checking the connection to your agent…",
  studioConnectionUnavailable: "The connection to your agent is unavailable.",
  studioConnectionUnknown: "The connection to your agent has not been confirmed.",
  studioHistoryUnavailable: "The conversation history could not be loaded.",
  studioHistorySyncing: "Syncing messages for this editing session…",
  studioAuthoringNotOpen: "Open a Kit or Bundle for editing first.",
  studioDeliveryPending: "Delivery is unconfirmed. Check the original conversation first. Your draft is kept.",
  studioSaveProposalFirst: "Save or revert the proposed changes first. Your message draft is kept.",
  studioBindingChecking: "Checking the original conversation connection…",
  studioOpenCopyFirst: "Open a Kit or Bundle working copy to ask your agent for changes.",
  studioSaveSourceFirst: "Save or revert your source edits first. Your message draft is kept.",
  studioWorkingCopyBusy: "A working copy operation is in progress. Wait for it to finish.",
  studioWorkingCopyUnavailable: "The working copy is unavailable.",
  studioTargetChangedBeforeSend: "The editing target or content has changed. Check the current file before sending again.",
  studioConnectionNotReady: "The agent connection or conversation history is not ready. Your draft is kept, and you can continue editing manually.",
  studioSending: "Sending to the original conversation…",
  studioReceiptWrongConversation: "The delivery receipt belongs to another conversation. Check the original conversation before sending again.",
  studioDeliveryUnknown: "Delivery is unconfirmed. Your draft is kept. Check the original conversation before sending again.",
  studioSentToPreviousCopy: "The request was sent for the previous working copy, but your selection has changed. Your draft is kept. Check the original conversation before sending again.",
  studioRequestFailed: "Could not complete the request",
  studioDeliveryUnconfirmedTitle: "Delivery unconfirmed — check the original conversation",
  studioNotSubmittedTitle: "Message not submitted — check before trying again",
  studioNotSubmittedPrefix: "This message was not submitted. ",
  studioProposalVersion: "Proposed changes",
  studioSelectProposal: "Select proposed changes ({count})",
  studioProposalOneFile: "Change {number} · {file} · {count} file",
  studioProposalManyFiles: "Change {number} · {file} · {count} files",
  studioSourceFiles: "Source files",
  studioProposalReadFailed: "Could not load proposed changes",
  studioProposalInputsKept: "Your input and edits are kept. Check the original connection, then try again. You can continue editing manually.",
  studioRereadProposals: "Reload proposed changes",
  studioChangesSaved: "Changes saved to this working copy.",
  studioExpandConversation: "Show original conversation",
  studioSendFailureHelp: "Your draft is kept. Check the connection and original conversation before sending again.",
  studioCheckConnection: "Check agent connection again",
  studioCurrentCopy: "Current working copy: {title} · {kind}",
  studioCurrentFile: "Current file: {file}",
  studioConversationScope: "Messages from this editing session appear here. Requests go to your current agent conversation. Review the proposed changes and choose whether to save them.",
  studioDeliveryFailureHelp: "Your draft is kept. Check the original conversation and confirm the result before sending again.",
  studioProposalFailureHelp: "Your source files and draft are kept. Check the connection and reload the changes, or continue editing manually.",
  studioCheckedConversation: "I checked the original conversation",
  studioBindingChangedWithDraft: "The original conversation connection has changed. Your draft is kept. Reopen the current connection and check the working copy.",
  studioHistoryUnavailableWithDraft: "The conversation history could not be loaded. Your draft is kept.",
  studioBindingUnavailableWithDraft: "The original conversation connection could not be verified. Your draft is kept. Restore the connection, then check the current working copy.",
  studioRequestScopeChanged: "The working copy, version or preview target has changed. Your draft is kept. Send a new request for the current selection.",
  reviewActivityUnreadable: "Background activity could not be loaded.",
  reviewActivityLastReceived: "Background activity could not be loaded. Showing the last received records.",
  conversationSyncRetrying: "Conversation sync disconnected and is retrying. Showing the last received messages.",
  settingsSaveFailed: "Settings could not be saved. Your input is kept; try saving again.",
  designSuggestionsEmpty: "No design suggestions need attention.",
  studioLinkIncomplete: "This link to proposed changes is incomplete. Open it again from the original conversation.",
}
export type CompanionChromeKey = keyof typeof chromeZh
/** Read-only UI messages for adapters; callers never alter authored or native content. */
export function companionChromeMessages(locale: string): Readonly<Record<CompanionChromeKey, string>> {
  return locale.toLowerCase().startsWith('zh') ? chromeZh : chromeEn
}
/** Only Companion-owned chrome; never translates project facts or native messages. */
export function companionChromeText(key: CompanionChromeKey, locale: string, values?: Record<string, string | number>): string {
  const text = companionChromeMessages(locale)[key]
  return values ? text.replace(/\{([^}]+)\}/g, (token, name: string) => String(values[name] ?? token)) : text
}
export function companionDocumentLanguage(locale: string): 'zh-CN' | 'en' {
  return locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
}
export function createCompanionLocale(storage?: Pick<Storage, 'getItem' | 'setItem'>, browserLanguage = 'en') {
  let preference: CompanionLanguage = 'auto'
  try {
    const saved = storage?.getItem(COMPANION_LANGUAGE_KEY)
    if (saved === 'en' || saved === 'zh') preference = saved
  } catch { /* Private browsing still permits a session-local selection. */ }
  const resolve = () => preference === 'auto' ? browserLanguage.toLowerCase().startsWith('zh') ? 'zh' : 'en' : preference
  let appearance: 'system' | 'light' | 'dark' = 'system'
  let snapshot: { active: 'zh' | 'en'; appearance: 'system' | 'light' | 'dark' } = { active: resolve(), appearance }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    getPreference: () => preference,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setAppearance(value: 'system' | 'light' | 'dark') {
      if (!['system', 'light', 'dark'].includes(value)) throw new Error('Unsupported Companion appearance')
      appearance = value
      snapshot = { active: resolve(), appearance }
      for (const listener of listeners) listener()
    },
    setPreference(value: CompanionLanguage, persist = true) {
      if (!['auto', 'en', 'zh'].includes(value)) throw new Error('Unsupported Companion language')
      preference = value
      try { if (persist) storage?.setItem(COMPANION_LANGUAGE_KEY, value) } catch { /* Keep in-memory choice. */ }
      snapshot = { active: resolve(), appearance }
      for (const listener of listeners) listener()
    },
  }
}

/** Studio inherits the saved language. Appearance and settings feedback belong to the main panel. */
export function loadCompanionPreferences(
  locale: ReturnType<typeof createCompanionLocale>,
  settings: Promise<{ language?: CompanionLanguage; appearance?: 'system' | 'light' | 'dark' }>,
  panel?: { setLanguage(value: CompanionLanguage): void; setError(message: string): void },
) {
  const before = locale.getSnapshot()
  let disposed = false
  void settings.then(value => {
    // A delayed initial read must never override a choice made in this window.
    if (disposed || locale.getSnapshot() !== before) return
    if (value.language) {
      locale.setPreference(value.language, false)
      panel?.setLanguage(value.language)
    }
    if (panel && value.appearance) locale.setAppearance(value.appearance)
  }).catch(error => { if (!disposed) panel?.setError(String(error)) })
  return () => { disposed = true }
}

export function resolveCompanionAppearance(preference: 'system' | 'light' | 'dark', systemDark: boolean): 'light' | 'dark' {
  return preference === 'system' ? systemDark ? 'dark' : 'light' : preference
}

/** The standalone Companion owns its document scheme, not shared Panel colors. */
export function applyCompanionAppearance(doc: Document, preference: 'system' | 'light' | 'dark', media: Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'>, onResolved?: (appearance: 'light' | 'dark') => void) {
  const previous = doc.documentElement.style.colorScheme
  const hadDark = doc.body.hasAttribute('data-ds-dark-theme')
  let applied = ''
  const update = () => {
    const resolved = resolveCompanionAppearance(preference, media.matches)
    applied = resolved
    doc.documentElement.style.colorScheme = applied
    doc.body.toggleAttribute('data-ds-dark-theme', applied === 'dark')
    onResolved?.(resolved)
  }
  media.addEventListener('change', update)
  update()
  return () => {
    media.removeEventListener('change', update)
    if (doc.documentElement.style.colorScheme === applied) {
      doc.documentElement.style.colorScheme = previous
      doc.body.toggleAttribute('data-ds-dark-theme', hadDark)
    }
  }
}
