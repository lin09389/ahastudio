export interface VoicePrint {
  embedding: number[];
  model: string;
  secondsCaptured: number;
  enrolledAt: number;
}

export interface VoiceLockEnrollState {
  enrollment: {
    targetSeconds: number;
    capturedSeconds: number;
    segments: number;
  } | null;
  toast: 'saved' | 'tooShort' | 'cancelled' | null;
}

export type HandheldModeSetting = 'auto' | 'desktop' | 'handheld';
export type SettingsSection = 'appearance' | 'terminal' | 'voice-input' | 'cli-agents';

export interface VoiceInputPreferences {
  voicePolishEnabled: boolean;
  voicePolishApiKeyConfigured: boolean;
  voicePolishBaseUrl: string;
  voicePolishModel: string;
  xfyunAsr: {
    appId: string;
    apiKeyConfigured: boolean;
    apiSecretConfigured: boolean;
  };
}

export interface VoiceInputPatch {
  voicePolishEnabled?: boolean;
  voicePolishApiKey?: string;
  voicePolishBaseUrl?: string;
  voicePolishModel?: string;
  xfyunAsr?: {
    appId?: string;
    apiKey?: string;
    apiSecret?: string;
  };
}

export interface LocalCliInventoryEntry extends Omit<LocalCliInfo, 'binaryPath'> {
  binaryPath: string | null;
  installed: boolean;
}

export interface LocalCliInfo {
  id: string;
  label: string;
  command: string;
  binaryPath: string;
}

export interface DirListEntry {
  name: string;
  path: string;
}

export type ListDirResult =
  | { ok: true; path: string; parent: string | null; entries: DirListEntry[] }
  | { ok: false; error: string };

export interface BrowserTabInfo {
  id: string;
  url: string;
  title: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface BrowserStateSnapshot {
  tabs: BrowserTabInfo[];
  activeTabId: string | null;
  visible: boolean;
}

export interface BrowserApi {
  openTab: (url?: string) => Promise<{ ok: true; tab: BrowserTabInfo } | { ok: false; error: string }>;
  closeTab: (tabId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  setActive: (tabId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  navigate: (tabId: string, url: string) => Promise<{ ok: boolean }>;
  back: (tabId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  forward: (tabId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  reload: (tabId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  setBounds: (bounds: { x: number; y: number; width: number; height: number; dpr: number }) => Promise<{ ok: true } | { ok: false; error: string }>;
  setVisible: (visible: boolean) => Promise<{ ok: true } | { ok: false; error: string }>;
  getState: () => Promise<BrowserStateSnapshot>;
  capturePage: (tabId?: string) => Promise<{ ok: true; pngBase64: string; width: number; height: number } | { ok: false; error: string }>;
  onStateUpdate: (cb: (state: BrowserStateSnapshot) => void) => () => void;
}

export type AgentSessionPolicy = 'read-only' | 'workspace-write' | 'full-auto';

// Mirrors electron/orchestration/agent-permissions.ts.
export type AgentPermissionChoice = 'own' | 'ask' | 'accept-edits' | 'auto' | 'full-access';
export type PermissionAgentId = 'codex' | 'claude' | 'opencode' | 'qoder' | 'kimi' | 'qwen' | 'pi' | 'antigravity' | 'grok' | 'gemini';

export interface AgentPermissionState {
  permissionMode: AgentPermissionChoice;
  readOnly: boolean;
}

export interface EffectivePermissionState {
  requested: AgentPermissionState;
  effective: AgentPermissionState;
  reported: string | null;
  pendingNextTurn: boolean;
  fallbackReason: string | null;
  activeMode: AgentPermissionChoice | null;
}

export interface AgentPermissionsSettings {
  defaultChoice: AgentPermissionChoice;
  withoutAutoChoice: Exclude<AgentPermissionChoice, 'auto'>;
  overrides: Partial<Record<PermissionAgentId, AgentPermissionChoice>>;
  customArgs: Partial<Record<PermissionAgentId, string>>;
}

export interface AgentPermissionsApi {
  get: () => Promise<{ ok: true; settings: AgentPermissionsSettings } | { ok: false; error: string }>;
  set: (settings: AgentPermissionsSettings) => Promise<{ ok: true; settings: AgentPermissionsSettings } | { ok: false; error: string }>;
  onChanged: (cb: (settings: AgentPermissionsSettings) => void) => () => void;
}

export type AgentGoalStatus = 'active' | 'paused' | 'blocked' | 'usageLimited' | 'budgetLimited' | 'complete';

export interface AgentSessionGoal {
  objective: string;
  status: AgentGoalStatus;
  tokensUsed: number;
  timeUsedSeconds: number;
  updatedAt: number;
}

export type AgentGoalAction =
  | { type: 'show' }
  | { type: 'clear' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'set'; objective: string };

// Mirrors electron/agent-drivers/driver-capabilities.ts.
export type AgentDriverId = 'codex' | 'claude' | 'antigravity' | 'grok' | 'opencode' | 'pi';

export interface AgentDriverCapabilities {
  supportsSteer: boolean;
  policies: AgentSessionPolicy[];
  /** Older main processes omit the 5-choice fields. */
  permissionModes?: AgentPermissionChoice[];
  asksNoApprovals?: boolean;
  supportsReadOnly?: boolean;
  readOnlyNeedsRelaunch?: boolean;
  policyNeedsRelaunch: boolean;
  network: boolean;
  models: boolean;
  efforts: boolean;
  images: boolean;
  compact: boolean;
  goal: boolean;
  feedback: boolean;
  usageLimits: boolean;
  skills: boolean;
  plugins: boolean;
  history: boolean;
  orchestration: boolean;
  rename: boolean;
  resume: boolean;
  terminalResume: boolean;
}

// Mirrors AgentDriverSummary in electron/agent-drivers/driver-registry.ts.
export interface AgentDriverSummary {
  id: AgentDriverId;
  label: string;
  command: string;
  installed: boolean;
  capabilities: AgentDriverCapabilities;
}

// Mirrors electron/orchestration/agent-session-manager.ts.
export interface AgentSessionInfo {
  id: string;
  provider: AgentDriverId;
  /** Older main processes omit it; the renderer then assumes Codex. */
  capabilities?: AgentDriverCapabilities;
  /** The conversation continues in a terminal pane until it is taken back. */
  handoff?: { ptyId: string | null; at: number } | null;
  title: string;
  cwd: string;
  model: string | null;
  effort: string | null;
  policy: AgentSessionPolicy;
  /** The 5-choice permission; older main processes omit it. */
  permission?: AgentPermissionState;
  effectivePermission?: EffectivePermissionState | null;
  /** The latest Codex auto-review denial the person may approve once. */
  autoReviewDenial?: { id: string; summary: string; rationale: string | null; threadId: string; approvable: boolean } | null;
  network: boolean;
  /** Acts as a Coordinator through Aha MCP. */
  orchestration: boolean;
  /** Coordinates this Swarm 2.0 session through the Swarm MCP server. */
  swarmId?: string | null;
  /** The Workstream this conversation belongs to (D1). */
  workstreamId?: string | null;
  /** Its role there; only `orchestrator` is the Workstream's resident Orchestrator. */
  sessionRole?: 'orchestrator' | 'member' | 'standalone' | null;
  providerSessionId: string | null;
  status: 'starting' | 'idle' | 'running' | 'suspended' | 'closed' | 'failed';
  error: string | null;
  pendingQuestions: { requestId: string; questions: AgentSessionQuestion[] }[];
  /** Messages written while a turn ran; each goes out once the turn before it completes. */
  queued?: AgentQueuedMessage[];
  /** A turn did not complete, so the queue waits until the person resumes it. */
  queuePaused?: boolean;
  /** Active or paused goal set via `/goal` on the provider thread, if any. */
  goal?: AgentSessionGoal | null;
  createdAt: number;
}

// Mirrors QueuedMessage in electron/orchestration/agent-session-manager.ts.
export interface AgentQueuedMessage {
  id: string;
  text: string;
  attachments: AgentTurnAttachment[];
  model?: string | null;
  effort?: string | null;
  policy?: AgentSessionPolicy;
  permission?: AgentPermissionState;
  network?: boolean;
  freshContext?: boolean;
  queuedAt: number;
}

export interface AgentSessionQuestion {
  id: string;
  header: string;
  prompt: string;
  allowOther: boolean;
  multiSelect?: boolean;
  options: { label: string; description: string }[];
}

type AgentSessionResult<T = object> = Promise<({ ok: true } & T) | { ok: false; error: string }>;

// Mirrors electron/orchestration/codex-catalog.ts.
export interface CodexModelOption {
  id: string;
  model: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  efforts: { value: string; description: string }[];
  defaultEffort: string | null;
  images: boolean;
}

export interface CodexSkillOption {
  name: string;
  description: string;
  path: string;
  scope: string;
  enabled: boolean;
  pluginId: string | null;
}

export interface CodexPluginOption {
  id: string;
  name: string;
  displayName: string;
  description: string;
  developer: string | null;
  category: string | null;
  marketplace: string;
  enabled: boolean;
  capabilities: string[];
  defaultPrompts: string[];
}

// Mirrors CodexRateLimits in electron/orchestration/codex-catalog.ts.
export interface CodexRateLimitWindow {
  usedPercent: number;
  windowMinutes: number | null;
  /** Epoch milliseconds. */
  resetsAt: number | null;
}

export interface CodexRateLimits {
  name: string | null;
  primary: CodexRateLimitWindow | null;
  secondary: CodexRateLimitWindow | null;
  planType: string | null;
  reached: boolean;
}

// Mirrors CodexThreadSummary in electron/orchestration/codex-thread-history.ts.
export interface CodexThreadSummary {
  id: string;
  title: string;
  preview: string;
  cwd: string;
  /** Epoch milliseconds. */
  createdAt: number;
  updatedAt: number;
  model: string | null;
  effort: string | null;
}

export interface CodexFileMatch {
  path: string;
  fileName: string;
}

export type AgentTurnAttachment =
  | { type: 'skill'; name: string; path: string }
  | { type: 'localImage'; path: string; name?: string }
  | { type: 'file'; path: string; name?: string };

export interface AgentSessionsApi {
  runtime?: (opts: { id?: string; probe?: boolean }) => AgentSessionResult<{ report: import('../electron/orchestration/codex-runtime-types').CodexRuntimeReport }>;
  revealRuntimeConfig?: () => AgentSessionResult;
  reloadTools?: (opts: { id: string }) => AgentSessionResult;
  list: () => AgentSessionResult<{ sessions: AgentSessionInfo[] }>;
  create: (opts: {
    cwd?: string; provider?: AgentDriverId; policy: AgentSessionPolicy; permission?: AgentPermissionState;
    model?: string | null; effort?: string | null; network?: boolean;
  }) => AgentSessionResult<{ session: AgentSessionInfo }>;
  /** Applies a permission pick live, before the next turn, or by relaunching onto the same conversation. */
  setPermission?: (opts: { id: string; permission: AgentPermissionState }) =>
    AgentSessionResult<{ permission: AgentPermissionState; effective: EffectivePermissionState | null; pending: boolean }>;
  /** Approves one retry of an action Codex's auto review denied. */
  approveAutoReviewDenial?: (opts: { id: string; denialId: string }) => AgentSessionResult;
  /** Native drivers and whether their CLI is installed. */
  drivers?: () => AgentSessionResult<{ drivers: AgentDriverSummary[] }>;
  /** Suspends the session and continues it in a new terminal pane with the CLI's resume flags. */
  handoff?: (opts: { id: string }) => AgentSessionResult<{ ptyId: string; cliId: AgentDriverId; cwd: string }>;
  /** Takes a handed-off session back once its terminal has exited. */
  reclaim?: (opts: { id: string }) => AgentSessionResult;
  send: (opts: {
    id: string; text: string; policy?: AgentSessionPolicy; permission?: AgentPermissionState; model?: string | null; effort?: string | null; network?: boolean;
    freshContext?: boolean; attachments?: AgentTurnAttachment[];
  }) => AgentSessionResult;
  /** Sends now if nothing is running, otherwise queues the message; `queued` says which happened. */
  enqueue?: (opts: {
    id: string; text: string; policy?: AgentSessionPolicy; permission?: AgentPermissionState; model?: string | null; effort?: string | null; network?: boolean;
    freshContext?: boolean; attachments?: AgentTurnAttachment[];
  }) => AgentSessionResult<{ queued: boolean }>;
  unqueue?: (opts: { id: string; messageId: string }) => AgentSessionResult<{ message: AgentQueuedMessage }>;
  resumeQueue?: (opts: { id: string }) => AgentSessionResult;
  /** Codex's catalog, or with `id` the models that session's driver offered. */
  models: (opts?: { id?: string }) => AgentSessionResult<{ models: CodexModelOption[] }>;
  rateLimits?: () => AgentSessionResult<{ limits: CodexRateLimits }>;
  skills: (opts: { id: string; reload?: boolean }) => AgentSessionResult<{ skills: CodexSkillOption[] }>;
  setSkillEnabled: (opts: { id: string; path: string; enabled: boolean }) => AgentSessionResult;
  plugins: (opts: { id: string; reload?: boolean }) => AgentSessionResult<{ plugins: CodexPluginOption[] }>;
  searchFiles: (opts: { id: string; query: string }) => AgentSessionResult<{ files: CodexFileMatch[] }>;
  attachImage: (opts: { id: string; name: string; mime: string; data: string }) =>
    AgentSessionResult<{ attachment: Extract<AgentTurnAttachment, { type: 'localImage' }> }>;
  attachFile: (opts: { id: string; name: string; data: string }) =>
    AgentSessionResult<{ attachment: Extract<AgentTurnAttachment, { type: 'file' }> }>;
  answer: (opts: { id: string; requestId: string; answers: Record<string, string[]> | null }) => AgentSessionResult;
  interrupt: (opts: { id: string }) => AgentSessionResult<{ interrupted: boolean }>;
  steer?: (opts: { id: string; expectedTurnId: string; text: string }) => AgentSessionResult<{ turnId: string }>;
  respond: (opts: { id: string; requestId: string; allow: boolean; reason?: string }) => AgentSessionResult;
  close: (opts: { id: string }) => AgentSessionResult;
  timeline: (opts: { id: string }) => AgentSessionResult<{ timeline: WorkerTimelineSnapshot | null }>;
  setOrchestration: (opts: { id: string; enabled: boolean }) => AgentSessionResult;
  /** `synced` is false when Codex was not running; it is renamed there once the session resumes. */
  rename: (opts: { id: string; title: string }) => AgentSessionResult<{ synced: boolean }>;
  /** Reads, sets, pauses, resumes, or clears the thread's `/goal`. */
  goal?: (opts: { id: string; action: AgentGoalAction }) => AgentSessionResult<{ goal: AgentSessionGoal | null; message: string }>;
  /** Uploads the current thread and Codex logs to OpenAI (`/feedback`). */
  uploadFeedback?: (opts: { id: string; reason?: string }) => AgentSessionResult<{ feedbackId: string }>;
  /** Past Codex conversations in a folder, newest first, without Worker threads. */
  history?: (opts: { cwd: string; search?: string; archived?: boolean; cursor?: string | null }) =>
    AgentSessionResult<{ threads: CodexThreadSummary[]; nextCursor: string | null }>;
  /** Opens a past conversation as a suspended session; one already open is returned as it is. */
  openHistory?: (opts: { threadId: string; policy: AgentSessionPolicy }) => AgentSessionResult<{ session: AgentSessionInfo }>;
  archiveHistory?: (opts: { threadId: string; archived: boolean }) => AgentSessionResult;
  onChanged: (cb: (sessions: AgentSessionInfo[]) => void) => () => void;
  /** Live timeline patches for direct sessions (swarm/workstream members use their own channels). */
  onTimelinePatch?: (cb: (patch: WorkerTimelinePatch) => void) => () => void;
}

export interface WindowControlsApi {
  platform: string;
  minimize: () => Promise<{ ok: boolean }>;
  toggleMaximize: () => Promise<{ ok: boolean }>;
  close: () => Promise<{ ok: boolean }>;
  isMaximized: () => Promise<boolean>;
  /** Persists the canvas colors used as the native window background before the renderer paints. */
  setCanvasColors?: (colors: { light: string; dark: string }) => Promise<{ ok: boolean; error?: string }>;
  onMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
}

export interface VibeMeetApi {
  pickCwd: () => Promise<string | null>;
  pickFolder?: (defaultPath?: string) => Promise<string | null>;
  listDir: (path: string | null, showHidden?: boolean) => Promise<ListDirResult>;
  confirmCwd: (path: string) => Promise<string | null>;
  /** Validates (absolute, existing directory) and grant-confirms a folder dropped from the OS. */
  addDroppedFolder?: (path: string) => Promise<
    { ok: true; path: string } | { ok: false; reason: 'invalid' | 'not-directory' | 'missing' | 'cancelled' }
  >;
  /** Absolute path of a dropped File (Electron webUtils); null outside Electron. */
  getPathForFile?: (file: File) => string | null;
  windowControls?: WindowControlsApi;

  getVoiceConfig: () => Promise<{ enabled: boolean; voicePrint: VoicePrint | null }>;
  setVoiceLockEnabled: (on: boolean) => Promise<{ ok: boolean; error?: string }>;
  setVoicePrint: (vp: VoicePrint | null) => Promise<{ ok: boolean; error?: string }>;
  onVoiceConfigChanged?: (cb: () => void) => () => void;

  voiceLockEnrollStart: () => Promise<{ ok: boolean }>;
  voiceLockEnrollCancel: () => Promise<{ ok: boolean }>;
  onVoiceLockEnrollCmd?: (cb: (cmd: 'start' | 'cancel') => void) => () => void;
  sendVoiceLockEnrollState?: (state: VoiceLockEnrollState) => void;
  onVoiceLockEnrollState?: (cb: (state: VoiceLockEnrollState) => void) => () => void;

  voiceInput: {
    get: () => Promise<VoiceInputPreferences>;
    set: (patch: VoiceInputPatch) => Promise<{ ok: boolean; error?: string }>;
    onChanged: (cb: () => void) => () => void;
  };

  uiPreferences: {
    get: () => Promise<{ handheldMode: HandheldModeSetting }>;
    set: (patch: { handheldMode?: HandheldModeSetting }) => Promise<{ ok: boolean; error?: string }>;
    onChanged: (cb: () => void) => () => void;
  };

  cliInventory: {
    list: () => Promise<{ ok: true; clis: LocalCliInventoryEntry[] } | { ok: false; error: string }>;
  };

  asrAvailable: () => Promise<{ ok: boolean; available: boolean; error?: string; reason?: string }>;
  startAsrStream: (
    lang: 'auto' | 'zh' | 'en',
    includePreRoll?: boolean,
  ) => Promise<{ ok: true; sessionId: string } | { ok: false; error: string }>;
  sendAsrStreamFrame: (frameBuffer: ArrayBufferLike, isPreRoll?: boolean) => void;
  finishAsrStream: (
    sessionId: string,
  ) => Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  cancelAsrStream: (sessionId?: string) => Promise<{ ok: boolean }>;
  polishAsrText: (
    text: string,
  ) => Promise<{ ok: true; text: string } | { ok: false; error?: string; text?: string }>;

  requestMicPermission: () => Promise<boolean>;

  settingsWindow: {
    open: (focus?: SettingsSection) => Promise<{ ok: boolean }>;
    close: () => Promise<{ ok: boolean }>;
    onFocusSection: (cb: (section: SettingsSection) => void) => () => void;
  };

  appVersion: () => Promise<string>;
  readClipboard?: () => Promise<{ text: string; hasImage: boolean }>;
  writeClipboardText?: (text: string) => Promise<void>;
  relaunchApp: () => Promise<void>;
  setThemeSource?: (
    source: 'system' | 'light' | 'dark',
  ) => Promise<{ shouldUseDarkColors: boolean }>;
  onDisplayChanged?: (cb: () => void) => () => void;

  shellPty: {
    /** A companion CLI spawned a worktree terminal through terminal control; open a window for it. */
    onCompanionPaneSpawned?: (cb: (event: { ptyId: string; cwd?: string; branch?: string | null; cliId?: string }) => void) => () => void;
    listClis: () => Promise<{ ok: true; clis: LocalCliInfo[] } | { ok: false; error: string }>;
    listShells: () => Promise<{ ok: true; shells: LocalCliInfo[]; defaultCwd: string } | { ok: false; error: string }>;
    create: (opts?: {
      cwd?: string;
      cols?: number;
      rows?: number;
      cliId?: string;
      shellId?: string;
      terminalId?: string;
      appearance?: 'light' | 'dark';
    }) => Promise<
      | {
          ok: true;
          ptyId: string;
          replay: string;
          sequence: number;
          exited?: boolean;
          exitCode?: number | null;
          screenSnapshot?: TerminalScreenSnapshot;
        }
      | { ok: false; error?: string }
    >;
    input: (ptyId: string, data: string) => Promise<{ ok: boolean; error?: string; dropped?: boolean }>;
    resize: (ptyId: string, rows: number, cols: number) => Promise<{ ok: boolean; error?: string }>;
    kill: (ptyId: string) => Promise<{ ok: boolean; error?: string }>;
    openLink?: (opts: {
      target: string;
      cwd?: string;
    }) => Promise<
      | { ok: true; action: 'external' | 'opened' | 'revealed'; path?: string }
      | { ok: false; error?: string }
    >;
    checkPaths?: (opts: {
      cwd?: string;
      paths: string[];
    }) => Promise<
      | { ok: true; existing: Record<string, { path: string; isDirectory: boolean }> }
      | { ok: false; error?: string }
    >;
    onData: (cb: (e: { ptyId: string; data: string; sequence: number }) => void) => () => void;
    onRestore: (cb: (snapshot: TerminalRestoreEvent) => void) => () => void;
    onExit: (cb: (e: { ptyId: string; exitCode: number | null }) => void) => () => void;
  };

  workspaceState?: {
    get: () => Promise<{ ok: true; state: PersistedWorkspaceState | null } | { ok: false; error?: string }>;
    set: (state: PersistedWorkspaceState) => Promise<{ ok: boolean; error?: string }>;
  };

  git?: GitApi;
  workspaceFs?: WorkspaceFsApi;
  agent?: AgentApi;
  agentHooks?: AgentHooksApi;
  orchestrationSettings?: {
    get: () => Promise<OrchestrationSettings>;
    set: (
      patch: OrchestrationSettingsPatch,
    ) => Promise<{ ok: true; settings: OrchestrationSettings } | { ok: false; error: string }>;
    onChanged: (cb: () => void) => () => void;
  };
  agentSessions?: AgentSessionsApi;
  /** Settings > Agent permissions; absent in older preloads. */
  agentPermissions?: AgentPermissionsApi;
  swarm?: SwarmApi;
  /** Workstreams platform (W2a); absent when disabled or in older preloads. */
  workstream?: WorkstreamApi;

  browser?: BrowserApi;
}

export interface GitStatusFileEntry {
  path: string;
  origPath: string | null;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface GitWorktreeEntry {
  path: string;
  head: string;
  branch: string | null;
  branchRef: string | null;
  isBare: boolean;
  detached: boolean;
  locked: boolean;
  lockReason: string | null;
  prunable: boolean;
  prunableReason: string | null;
  isMainWorktree: boolean;
}

export interface GitBranchInfo {
  name: string;
  refName: string;
  kind: 'local' | 'remote';
  current: boolean;
  commit: string;
  upstream: string | null;
}

export type GitInspectResult =
  | {
      ok: true;
      isGitRepo: boolean;
      cwd: string;
      rootPath: string | null;
      commonDir: string | null;
      gitDir: string | null;
      head: string | null;
      branch: string | null;
    }
  | { ok: false; error: string };

export type GitStatusResult =
  | {
      ok: true;
      isGitRepo: boolean;
      rootPath: string | null;
      branch: string | null;
      upstream: string | null;
      ahead: number;
      behind: number;
      detached: boolean;
      head: string | null;
      entries: GitStatusFileEntry[];
    }
  | { ok: false; error: string };

export type GitDiffResult =
  | {
      ok: true;
      diff: string;
      truncated: boolean;
      staged: boolean;
      path: string | null;
    }
  | { ok: false; error: string };

export type GitMutationResult = { ok: true } | { ok: false; error: string };

export type GitDiscardResult =
  | { ok: true; restored: string[]; removed: string[] }
  | { ok: false; error: string };

export type GitCommitResult =
  | { ok: true; commitHash: string | null; branch: string | null }
  | { ok: false; error: string };

export type GitBranchesResult =
  | {
      ok: true;
      isGitRepo: boolean;
      currentBranch: string | null;
      branches: GitBranchInfo[];
    }
  | { ok: false; error: string };

export type GitWorktreeListResult =
  | {
      ok: true;
      isGitRepo: boolean;
      worktrees: GitWorktreeEntry[];
    }
  | { ok: false; error: string };

export type GitWorktreePathResult =
  | { ok: true; path: string }
  | { ok: false; error: string };

export interface GitApi {
  inspect: (opts: { cwd: string }) => Promise<GitInspectResult>;
  status: (opts: { cwd: string }) => Promise<GitStatusResult>;
  diff: (opts: {
    cwd: string;
    path?: string;
    staged?: boolean;
    contextLines?: number;
  }) => Promise<GitDiffResult>;
  stage: (opts: { cwd: string; paths?: string[]; all?: boolean }) => Promise<GitMutationResult>;
  unstage: (opts: { cwd: string; paths?: string[]; all?: boolean }) => Promise<GitMutationResult>;
  discard: (opts: { cwd: string; paths: string[] }) => Promise<GitDiscardResult>;
  commit: (opts: { cwd: string; message: string; amend?: boolean }) => Promise<GitCommitResult>;
  branches: (opts: { cwd: string }) => Promise<GitBranchesResult>;
  checkout: (opts: {
    cwd: string;
    branch: string;
    create?: boolean;
    startPoint?: string;
  }) => Promise<GitMutationResult>;
  listWorktrees: (opts: { cwd: string }) => Promise<GitWorktreeListResult>;
  addWorktree: (opts: {
    cwd: string;
    worktreePath: string;
    branch?: string;
    newBranch?: string;
    startPoint?: string;
    detach?: boolean;
  }) => Promise<GitWorktreePathResult>;
  removeWorktree: (opts: {
    cwd: string;
    worktreePath: string;
    force?: boolean;
  }) => Promise<GitWorktreePathResult>;
}

export interface WorkspaceFsTreeEntry {
  name: string;
  path: string;
  relativePath: string;
  kind: 'directory' | 'file';
  isSymlink: boolean;
}

export type WorkspaceFsListTreeResult =
  | {
      ok: true;
      rootPath: string;
      relativePath: string;
      entries: WorkspaceFsTreeEntry[];
      truncated: boolean;
    }
  | { ok: false; error: string };

export type WorkspaceFsReadFileResult =
  | {
      ok: true;
      path: string;
      relativePath: string;
      binary: boolean;
      content: string | null;
      size: number;
      truncated: boolean;
      mtimeMs: number;
    }
  | { ok: false; error: string };

export interface WorkspaceFsApi {
  listTree: (opts: {
    rootPath: string;
    relativePath?: string;
    showHidden?: boolean;
  }) => Promise<WorkspaceFsListTreeResult>;
  readFile: (opts: {
    rootPath: string;
    filePath: string;
    maxBytes?: number;
  }) => Promise<WorkspaceFsReadFileResult>;
}

export type AgentLifecycleState = 'idle' | 'working' | 'waiting' | 'done' | 'error';
export type AgentWaitKind = 'permission' | 'question' | 'auth';
export type AgentStatusSource = 'hook' | 'osc7501' | 'title' | 'process';

export interface AgentSubagentStatus {
  id: string;
  state: 'working' | 'waiting' | 'idle';
  title?: string;
  startedAt: number;
}

export interface AgentPaneStatus {
  ptyId: string;
  agentId: string | null;
  state: AgentLifecycleState;
  waitKind?: AgentWaitKind;
  source: AgentStatusSource;
  message?: string;
  toolName?: string;
  toolInput?: string;
  progress?: number;
  subagents: AgentSubagentStatus[];
  unread: boolean;
  stateStartedAt: number;
  updatedAt: number;
}

export type AgentHookCliId = 'claude' | 'antigravity' | 'codex' | 'gemini' | 'qwen' | 'grok';
export type AgentHookInstallState = 'not-installed' | 'installed' | 'outdated' | 'conflict' | 'error';

export interface AgentHookCliStatus {
  cliId: AgentHookCliId;
  label: string;
  configPath: string;
  configExists: boolean;
  state: AgentHookInstallState;
  detail?: string;
}

export interface AgentHooksApi {
  status: () => Promise<{ ok: true; statuses: AgentHookCliStatus[] } | { ok: false; error: string }>;
  install: (opts: {
    cliId: AgentHookCliId;
  }) => Promise<{ ok: true; status: AgentHookCliStatus } | { ok: false; error: string; status?: AgentHookCliStatus }>;
  uninstall: (opts: {
    cliId: AgentHookCliId;
  }) => Promise<{ ok: true; status: AgentHookCliStatus } | { ok: false; error: string; status?: AgentHookCliStatus }>;
}

export interface AgentApi {
  listStatuses: () => Promise<
    { ok: true; statuses: AgentPaneStatus[]; hookPort: number | null } | { ok: false; error: string }
  >;
  getStatus: (opts: {
    ptyId: string;
  }) => Promise<{ ok: true; status: AgentPaneStatus | null } | { ok: false; error: string }>;
  acknowledge: (opts: {
    ptyId: string;
  }) => Promise<{ ok: true; status: AgentPaneStatus | null } | { ok: false; error: string }>;
  reportHook: (opts: {
    ptyId: string;
    provider?: string;
    payload: Record<string, unknown>;
  }) => Promise<{ ok: true; status: AgentPaneStatus } | { ok: false; error: string }>;
  sendPrompt: (opts: {
    ptyId: string;
    prompt: string;
    filePath?: string;
    startLine?: number;
    endLine?: number;
    diffSnippet?: string;
    submit?: boolean;
  }) => Promise<{ ok: true; bytesWritten: number } | { ok: false; error: string }>;
  onStatusChanged: (cb: (status: AgentPaneStatus) => void) => () => void;
  /** Fired when the user clicks a system notification for a pane. */
  onFocusPane?: (cb: (payload: { ptyId: string }) => void) => () => void;
}

export type OrchestrationDispatchStatus =
  | 'pending'
  | 'dispatched'
  | 'completed'
  | 'failed'
  | 'circuit_broken';

export type OrchestrationStartObservation =
  | 'pending'
  | 'observed'
  | 'queued'
  | 'permission'
  | 'unobserved'
  | 'unsupported';

export type OrchestrationDispatchStage =
  | 'starting'
  | 'working'
  | 'waiting_permission'
  | 'waiting_input'
  | 'needs_reconciliation'
  | 'awaiting_review'
  | 'done'
  | 'failed'
  | 'released'
  | 'stopped';

export type WorkerApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired';

export type WorkerNativeQuestionStatus = 'pending' | 'answered' | 'skipped' | 'expired';

/** A structured question a headless Worker's own agent asked through its native protocol. */
export interface WorkerNativeQuestionPayload {
  requestId: string;
  dispatchId: string;
  taskId: string;
  runId: string;
  workerHandle: string;
  /** The driver that asked (codex, claude, antigravity, grok). */
  provider: string;
  method: string;
  questions: AgentSessionQuestion[];
  status: WorkerNativeQuestionStatus;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  answers?: Record<string, string[]> | null;
  reason?: string | null;
}

export interface WorkerApprovalPayload {
  approvalId: string;
  dispatchId: string;
  taskId: string;
  runId: string;
  workerHandle: string;
  ptyId: string;
  provider: string;
  eventName: string;
  toolName: string;
  toolInput?: string;
  message?: string;
  status: WorkerApprovalStatus;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  reason?: string | null;
}

export type OrchestrationReviewSeverity = 'P0' | 'P1' | 'P2';
export type OrchestrationReviewStatus = 'none' | 'pending' | 'passed' | 'rejected' | 'escalated';
export type OrchestrationIntegrationStatus = 'none' | 'checked' | 'merged' | 'conflict' | 'skipped';
export interface OrchestrationReviewFinding {
  severity: OrchestrationReviewSeverity;
  location: string;
  title: string;
  evidence: string;
  fix?: string;
}

export interface OrchestrationDispatchRecord {
  executionMode?: 'codex-app-server';
  providerSessionId?: string;
  /** Headless Workers only: permission tier, network access, and sub-Worker opt-in. */
  workerPolicy?: AgentSessionPolicy;
  /** Whether the Worker's launch mode enforces a read-only sandbox (headless read-only or sandboxed Codex PTY). */
  readOnly?: boolean;
  /** True when a Worker in this unmerged wave had write capability before its permission tier was lowered to read-only. */
  hadWriteAccess?: boolean;
  workerNetwork?: boolean;
  allowSubWorkers?: boolean;
  /**
   * Snapshot only, never stored: whether a headless Worker's process is alive and a turn is running,
   * and whether a Worker without a process can be woken in place from its provider conversation.
   */
  headlessLive?: { alive: boolean; busy: boolean; dormant?: boolean };
  /** Integrated Worker kept alive for its next wave until retired or the run is finalized. */
  residentAfterIntegration?: { targetBranch: string; integratedBranchOid?: string | null; integratedSnapshotOid?: string | null } | null;
  /** Latest `manage_worker action="sync_base"` outcome (PR 7C). */
  baseSync?: {
    status: 'synced' | 'conflict';
    at: string;
    targetRef: string;
    targetCommit: string;
    previousBaseCommit: string | null;
    snapshotOid: string;
    previousSnapshotOid: string | null;
    conflictFiles: string[];
  };
  codexTurn?: {
    turnId: string;
    stopReason: string;
    finalText: string;
    diff: string | null;
    usage: Record<string, number> | null;
    error: string | null;
  };
  codexDeliveryFailure?: 'unknown_acceptance' | 'not_accepted';
  id: string;
  taskId: string;
  runId: string;
  creator: string;
  creatorRunId: string | null;
  creatorDispatchId?: string | null;
  parentPaneId?: string | null;
  depth: number;
  assigneeHandle: string;
  assigneePaneId: string | null;
  processIncarnation: string | null;
  worktreePath?: string | null;
  branch?: string | null;
  baseCommit?: string | null;
  repoRootPath?: string | null;
  briefFilePath?: string | null;
  ownsWorktree?: boolean;
  ownsBranch?: boolean;
  isDetachedReviewWorktree?: boolean;
  reviewOfDispatchId?: string | null;
  reviewOfRunId?: string | null;
  reviewFocus?: string | null;
  reviewBatchId?: string | null;
  reviewSnapshotOid?: string | null;
  reviewStatus?: OrchestrationReviewStatus;
  reviewRound?: number;
  reviewFindings?: OrchestrationReviewFinding[];
  reviewMutatedWorkspace?: boolean;
  integrationStatus?: OrchestrationIntegrationStatus;
  integratedCommit?: string | null;
  noChanges?: boolean;
  reconciliationDiff?: string | null;
  taskKind?: OrchestrationTaskKind;
  integratedTargetBranch?: string | null;
  authorCliIds?: string[];
  ownsPane?: boolean;
  cliId?: string | null;
  model?: string | null;
  effort?: string | null;
  processGeneration?: number;
  stage?: OrchestrationDispatchStage;
  turnStopReportedGeneration?: number | null;
  followUpMessageId?: string;
  followUpOfDispatchId?: string | null;
  retained?: boolean;
  releasedAt?: string | null;
  archivedOutput?: string | null;
  hasArchivedTimeline?: boolean;
  status: OrchestrationDispatchStatus;
  failureCount: number;
  lastFailureReason: string | null;
  failureSummary: string | null;
  lastHeartbeatAt: string | null;
  consumerGeneration: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  startObservation?: OrchestrationStartObservation;
  startObservationReason?: string | null;
  turnStartedAt?: string | null;
  promptSentAt?: string | null;
  queuedWorkingBaseline?: number | null;
  staleWarningAt?: string | null;
}

export type OrchestrationTaskKind =
  | 'architecture'
  | 'implementation'
  | 'debug'
  | 'tests'
  | 'review'
  | 'research'
  | 'docs';

export interface OrchestrationSettings {
  /**
   * Swarm: plain conversations start teams on their own only when `true` (default off). Workstream
   * auto-teaming stays on unless this is explicitly `false`.
   */
  swarmAutoTeam?: boolean;
  /** Swarm/Workstream: end members and remove clean worktrees when done (default on; `false` when off). */
  swarmAutoCleanup?: false;
  /** Workstreams platform (default on; `false` falls back to plain S2 conversations after a restart). */
  workstreamsEnabled?: false;
}

export interface PermissionPolicySettings {
  whitelistReadOnly: boolean;
  whitelistVerification: boolean;
  unattended: boolean;
  autoDenyAlertThreshold: number;
}

export interface OrchestrationSettingsPatch {
  swarmAutoTeam?: boolean;
  swarmAutoCleanup?: boolean;
  workstreamsEnabled?: boolean;
}

export type OrchestrationPersistenceStatus = 'ok' | 'write_failed' | 'recovered_from_backup' | 'state_unreadable' | 'read_only';

export interface OrchestrationPersistenceHealth {
  status: OrchestrationPersistenceStatus;
  detail: string | null;
  readOnlyReason?: 'newer_snapshot' | 'migration_failed' | 'state_unreadable';
  snapshotVersion?: number;
  historyAvailable?: boolean;
  supportedVersion: number;
  since: string | null;
}

export type WorkerTimelineTurnStatus = 'running' | 'completed' | 'interrupted' | 'failed';
export type WorkerTimelineItemStatus = 'running' | 'completed' | 'failed' | 'declined';
export type WorkerTimelineApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired';

interface WorkerTimelineItemBase {
  id: string;
  startedAt: number | null;
  completedAt: number | null;
}

export interface WorkerTimelineFileChange {
  path: string;
  change: 'add' | 'delete' | 'update';
  movePath: string | null;
  diff: string;
  added: number;
  removed: number;
  truncated: boolean;
}

export type WorkerTimelineItem =
  | (WorkerTimelineItemBase & { kind: 'reasoning'; status: WorkerTimelineItemStatus; summary: string; text: string })
  | (WorkerTimelineItemBase & {
      kind: 'plan';
      status: WorkerTimelineItemStatus;
      explanation: string | null;
      steps: Array<{ step: string; status: 'pending' | 'in_progress' | 'completed' }>;
      text: string;
    })
  | (WorkerTimelineItemBase & {
      kind: 'command';
      status: WorkerTimelineItemStatus;
      command: string;
      cwd: string | null;
      output: string;
      outputTruncated: boolean;
      exitCode: number | null;
      durationMs: number | null;
    })
  | (WorkerTimelineItemBase & { kind: 'file_change'; status: WorkerTimelineItemStatus; files: WorkerTimelineFileChange[] })
  | (WorkerTimelineItemBase & {
      kind: 'tool_call';
      status: WorkerTimelineItemStatus;
      toolType: 'mcp' | 'search' | 'tool';
      server: string | null;
      tool: string;
      args: string;
      progress: string | null;
      output: string;
      error: string | null;
      durationMs: number | null;
    })
  | (WorkerTimelineItemBase & {
      kind: 'approval';
      approvalId: string;
      method: string;
      tool: string;
      input: string;
      reason: string | null;
      status: WorkerTimelineApprovalStatus;
      resolution: string | null;
      /** Mirrors WorkerTimelineApprovalPresentation; absent for older items. */
      presentation?: {
        isCommand?: boolean; displayName?: string; decisionReason?: string; matchedAskRule?: string;
        paths?: string[]; dangerouslyDisableSandbox?: boolean; personOnly?: boolean;
      };
    })
  | (WorkerTimelineItemBase & { kind: 'message'; status: WorkerTimelineItemStatus; role: 'assistant' | 'user'; text: string })
  | (WorkerTimelineItemBase & { kind: 'notice'; level: 'info' | 'warning' | 'error'; text: string })
  | (WorkerTimelineItemBase & {
      kind: 'settlement';
      settlement: 'turn_pending_confirmation' | 'report_done';
      stopReason: string | null;
      outcome: string | null;
      verdict: string | null;
      findings: string[];
      summary: string;
      diff: string | null;
      diffSource: 'provider' | 'git' | null;
    });

export interface WorkerTimelineTurn {
  key: string;
  dispatchId: string;
  turnId: string | null;
  generation: number;
  prompt: string;
  /** `system`: AhaStation started the turn (a wake-up), not the person or a dispatch brief. */
  origin?: 'system';
  /** True when `/clear` started a fresh provider thread before this turn. */
  freshContext?: boolean;
  /** Marks control turns initiated by slash commands (`/compact`, `/goal`). */
  commandKind?: 'compact' | 'goal';
  /** Skills and images sent with the prompt, by name. */
  attachments?: { kind: 'skill' | 'image' | 'file'; name: string }[];
  startedAt: number;
  completedAt: number | null;
  status: WorkerTimelineTurnStatus;
  stopReason: string | null;
  usage: Record<string, number> | null;
  error: string | null;
  itemsTrimmed?: boolean;
  items: WorkerTimelineItem[];
}

export interface WorkerTimelineSnapshot {
  workerHandle: string;
  providerSessionId: string | null;
  cliId: string;
  model: string | null;
  readOnly: boolean;
  /** Absent on timelines saved before per-Worker controls: `readOnly` decides, with network off. */
  policy?: AgentSessionPolicy;
  network?: boolean;
  alive: boolean;
  seq: number;
  turns: WorkerTimelineTurn[];
}

export interface WorkerTimelinePatch {
  /** Retention applies even when the receiver only has a partial snapshot. */
  firstGeneration?: number;
  removedItems?: Array<{ turnKey: string; ids: string[] }>;
  liveBytes?: number;
  workerHandle: string;
  seq: number;
  header: Omit<WorkerTimelineSnapshot, 'turns'>;
  turns: WorkerTimelineTurn[];
}

export interface TerminalRestoreEvent {
  ptyId: string;
  sequence?: number;
  exitCode?: number | null;
  exited?: boolean;
  replay: string;
  screenSnapshot?: TerminalScreenSnapshot;
}

export interface TerminalScreenSnapshot {
  snapshotAnsi: string;
  scrollbackAnsi?: string;
  rehydrateSequences?: string;
  pendingEscapeTailAnsi?: string;
  frameRestoreAnsi?: string;
  cwd?: string | null;
  modes?: {
    alternateScreen?: boolean;
  };
  cols: number;
  rows: number;
  lastTitle?: string;
}

export type PersistedPaneLayoutNode =
  | { type: 'leaf'; id: string }
  | {
      type: 'split';
      direction: 'horizontal' | 'vertical';
      ratio: number;
      first: PersistedPaneLayoutNode;
      second: PersistedPaneLayoutNode;
    };

export interface PersistedPaneMeta {
  id: string;
  cwd?: string;
  title?: string;
  localCliId?: string;
  shellId?: string;
}

export interface PersistedWorkspaceState {
  version: 1;
  windows: Array<{
    id: string;
    type: 'activity' | 'terminal' | 'file' | 'browser' | 'agent-session';
    title: string;
    workerId?: string;
    dispatchId?: string;
    localCliId?: string;
    shellId?: string;
    cwd?: string;
    filePath?: string;
    browserTabId?: string;
    activeLeafId?: string;
    splitTree?: PersistedPaneLayoutNode;
    panes?: Record<string, PersistedPaneMeta>;
  }>;
  activeWindowId: string | null;
}

// ---------------------------------------------------------------------------------------------
// Swarm 2.0 — mirrors electron/swarm/swarm-types.ts and electron/swarm/swarm-view.ts.

export type SwarmMode = 'swarm' | 'teamwork';
export type SwarmPhase = 'scoping' | 'executing' | 'completed';
export type SwarmMemberState = 'working' | 'waiting' | 'stopped' | 'killed';

export interface SwarmPlanThread {
  title: string;
  members: string[];
}

export interface SwarmPlan {
  summary: string;
  inScope: string[];
  outOfScope: string[];
  acceptanceChecks: string[];
  threads: SwarmPlanThread[];
  proposedAt: string;
  approvedAt: string | null;
  approvedBy: 'person' | null;
}

export interface SwarmChannel {
  name: string;
  topic: string;
  createdBy: string;
  archived: boolean;
  createdAt: string;
}

export interface SwarmSessionView {
  id: string;
  mode: SwarmMode;
  phase: SwarmPhase;
  title: string;
  objective: string;
  repoRootPath: string;
  targetBranch: string;
  channels: SwarmChannel[];
  budget: { maxTurnsWarning: number; totalTurns: number; startedAt: string; warnedAt: string | null };
  nextSeq: number;
  lastSeq: number;
  coordinatorSessionId?: string | null;
  coordinatorSeenSeq?: number;
  plan?: SwarmPlan | null;
  memberCeiling?: { policy: AgentSessionPolicy; network: boolean };
  createdAt: string;
  updatedAt: string;
}

export interface SwarmMemberView {
  id: string;
  name: string;
  roleKind: 'member';
  state: SwarmMemberState;
  cliId: string;
  model: string | null;
  effort: string | null;
  readOnly: boolean;
  /** Older main processes omit it. `full-auto`: runs on its own inside its worktree. */
  policy?: AgentSessionPolicy;
  /** Mirrors WorkerAutonomyTier: what the member may do unasked; older main processes omit it. */
  tier?: 'read-only' | 'ask' | 'accept-edits' | 'autonomous';
  workspaceMode: 'worktree' | 'inherit';
  cwd: string;
  worktreePath: string | null;
  branch: string | null;
  channels: string[];
  brief: string;
  pendingWakes: number;
  /** Permission requests waiting for the person; older main processes omit it. */
  grantRequests?: Array<{ id: string; summary: string; reason: string; at: string }>;
  lastOutcomeUnknown: boolean;
  lastError: string | null;
  lastTurnText: string | null;
  turnCount: number;
  timelineHandle: string;
  createdAt: string;
  updatedAt: string;
  killedAt: string | null;
}

export interface SwarmPost {
  seq: number;
  swarmId: string;
  channel: string;
  from: string;
  text: string;
  mentions: string[];
  channelMentions: string[];
  refs: number[];
  isDone: boolean;
  replyToSeq?: number;
  createdAt: string;
}

export interface SwarmSummaryView {
  id: string;
  mode: SwarmMode;
  phase: SwarmPhase;
  title: string;
  objective: string;
  repoRootPath: string;
  coordinatorSessionId: string | null;
  memberCount: number;
  activeCount: number;
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
}

export interface SwarmSnapshotView {
  session: SwarmSessionView;
  members: SwarmMemberView[];
  posts: SwarmPost[];
  since: number;
  readOnly: boolean;
}

export type SwarmResult<T = Record<string, never>> = Promise<({ ok: true } & T) | { ok: false; error: string }>;

export interface SwarmApi {
  list: () => SwarmResult<{ swarms: SwarmSummaryView[] }>;
  snapshot: (opts: { swarmId: string; since?: number }) => SwarmResult<{ snapshot: SwarmSnapshotView }>;
  start: (opts: { sessionId: string; mode: SwarmMode; objective: string }) => SwarmResult<{ swarmId: string }>;
  unbind: (opts: { sessionId: string }) => SwarmResult;
  approvePlan: (opts: { swarmId: string; proposedAt: string }) => SwarmResult;
  post: (opts: { swarmId: string; text: string; channel?: string; replyTo?: number }) => SwarmResult<{ seq: number; woke: string[] }>;
  memberAction: (opts: { swarmId: string; name: string; action: 'kill'; force?: boolean }) => SwarmResult<{ result: Record<string, unknown> }>;
  respondGrant: (opts: { swarmId: string; memberId: string; requestId: string; allow: boolean; reason?: string }) => SwarmResult<{ result: { granted: string } | { declined: string } }>;
  memberTimeline: (opts: { swarmId: string; memberId: string }) => SwarmResult<{ timeline: WorkerTimelineSnapshot | null }>;
  onChanged: (cb: (event: { swarmId: string; reason: string }) => void) => () => void;
  onMemberTimelinePatch: (cb: (patch: WorkerTimelinePatch) => void) => () => void;
}

// Workstreams (W2a) — mirrors electron/workstream/workstream-types.ts and workstream-view.ts.
export type WorkstreamTaskStatus = 'todo' | 'in_progress' | 'in_review' | 'done' | 'canceled';
export type WorkstreamAgentRole = 'orchestrator' | 'task-agent' | 'swarm-member' | 'listener';
export type WorkstreamTaskFieldValue = string | number | boolean | null;

export interface WorkstreamRepoBinding {
  repoId: string;
  label: string;
  rootPath: string;
  defaultBranch: string;
  hostId: string;
  addedAt: string;
}

export interface WorkstreamAutonomyConfig {
  isolateWritableTasks: boolean;
  memberCeiling: { policy: AgentSessionPolicy; network: boolean };
  autoTeamForComplexTasks: boolean;
  autoCleanupAfterPublish: boolean;
  enabledReadConnectors: string[];
  idleDormancyMs: number;
  swarmMaxTurnsWarning: number;
}

export interface Workstream {
  id: string;
  title: string;
  goal: string;
  status: 'active' | 'paused' | 'archived';
  isDefault: boolean;
  repos: WorkstreamRepoBinding[];
  primaryRepoId: string | null;
  orchestratorAgentId: string;
  orchestratorCwd: string;
  swarmSessionIds: string[];
  autonomy: WorkstreamAutonomyConfig;
  nextTaskNumber: number;
  nextBoardSeq: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  hostId: string;
}

export type WorkstreamTaskLink =
  | { kind: 'session'; sessionId: string; label?: string }
  | { kind: 'pr'; prUrl: string; title?: string; state?: 'open' | 'merged' | 'closed' }
  | { kind: 'document'; path: string; label?: string }
  | { kind: 'url'; url: string; label?: string }
  | { kind: 'experiment'; path: string; label?: string }
  | { kind: 'swarm'; swarmSessionId: string; label?: string };

export interface WorkstreamTask {
  id: string;
  workstreamId: string;
  title: string;
  notes: string;
  status: WorkstreamTaskStatus;
  stage?: string;
  fields?: Record<string, WorkstreamTaskFieldValue>;
  executionMode: 'standalone' | 'swarm';
  repoId: string | null;
  assigneeAgentId: string | null;
  swarmSessionId?: string | null;
  deliveryTarget: 'local-main' | 'pr-only' | 'none';
  links: WorkstreamTaskLink[];
  createdBySessionId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  deletedAt?: string | null;
}

export interface UnreadableWorkstreamTask {
  taskId: string;
  path: string;
  reason: string;
}

/** Host view of an agent: the one-time `ackToken` never reaches the renderer. */
export interface WorkstreamAgentView {
  id: string;
  workstreamId: string;
  role: WorkstreamAgentRole;
  title: string;
  renamedByUser?: boolean;
  handle: string;
  status: 'idle' | 'pending' | 'running';
  waitingOn: 'permission' | 'ask-user' | null;
  archived?: 'computer-kept' | 'computer-deleted';
  cliId: string;
  model: string | null;
  readOnly: boolean;
  repoId: string | null;
  workspaceMode: 'worktree' | 'inherit' | 'none';
  cwd: string;
  worktreePath: string | null;
  branch: string | null;
  taskId: string | null;
  swarmSessionId: string | null;
  swarmMemberId: string | null;
  lastOutcomeUnknown: boolean;
  hasOutcomeInspection: boolean;
  lastError: string | null;
  lastTurnText: string | null;
  turnCount: number;
  pendingMessageCount: number;
  pendingPermissions: Array<{ id: string; summary: string; reason: string; at: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface AskUserOption {
  label: string;
  description: string;
}

export interface AskUserQuestionItem {
  header: string;
  question: string;
  context: string;
  multiSelect: boolean;
  options: AskUserOption[];
}

export type AskUserAnswers = Record<number, { selectedLabels: string[]; customText?: string }>;

export interface AskUserQueueItem {
  id: string;
  workstreamId: string;
  askedByAgentId: string;
  taskId: string | null;
  status: 'pending' | 'answered' | 'superseded' | 'dismissed' | 'withdrawn';
  supersededById?: string | null;
  questions: AskUserQuestionItem[];
  answers?: AskUserAnswers;
  createdAt: string;
  answeredAt: string | null;
}

export interface SharedSpaceDocument {
  id: string;
  workstreamId: string;
  path: string;
  mime: string;
  sizeBytes: number;
  version: number;
  sha256: string;
  createdByAgentId: string;
  updatedByAgentId: string;
  createdAt: string;
  updatedAt: string;
}

export interface SharedDocComment {
  id: string;
  docPath: string;
  anchorText?: string;
  author: string;
  body: string;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt: string | null;
}

export interface WorkstreamBoardEvent {
  seq: number;
  workstreamId: string;
  kind: string;
  taskId: string | null;
  swarmSessionId: string | null;
  swarmSeq?: number;
  channel: string;
  from: string;
  to?: string[];
  summary: string;
  refs: Array<{ type: 'task' | 'doc' | 'seq' | 'pr'; value: string }>;
  createdAt: string;
}

export interface WorkstreamPermissionRequestView {
  id: string;
  workstreamId: string;
  agentId: string;
  handle: string;
  toolName: string;
  summary: string;
  reason: string;
  at: string;
}

export interface WorkstreamSummaryCounts {
  inProgress: number;
  inReview: number;
  pendingAsks: number;
  waitingOnYou: number;
  readOnly: boolean;
}

export interface WorkstreamSnapshot {
  workstreams: Workstream[];
  activeWorkstreamId: string | null;
  defaultWorkstreamId: string | null;
  summaries: Record<string, WorkstreamSummaryCounts>;
  tasks: WorkstreamTask[];
  unreadableTasks: UnreadableWorkstreamTask[];
  agents: WorkstreamAgentView[];
  askUserQueue: AskUserQueueItem[];
  docs: SharedSpaceDocument[];
  docComments: SharedDocComment[];
  swarms: Record<string, SwarmSummaryView>;
  permissionRequests: WorkstreamPermissionRequestView[];
  orchestratorSessionId: string | null;
  /** Installed headless sub-agent CLIs (targets of 「切换 CLI 接力」); absent on older hosts. */
  availableClis?: string[];
  readOnly: boolean;
  persistenceHealth: OrchestrationPersistenceHealth | null;
}

export interface WorkstreamHandoffInput {
  workstreamId: string;
  agentId: string;
  targetCli: string;
  model?: string;
  effort?: string;
  reason?: string;
  autoStart?: boolean;
}

export interface WorkstreamHandoffResult {
  agent: WorkstreamAgentView;
  fromCli: string;
  toCli: string;
  started: boolean;
}

export interface WorkstreamEvent {
  workstreamId: string;
  reason: string;
  seq?: number;
  entityId?: string;
}

export type WorkstreamResult<T = Record<string, never>> = Promise<({ ok: true } & T) | { ok: false; error: string; disabled?: boolean }>;

export interface WorkstreamApi {
  snapshot: (opts?: { workstreamId?: string }) => WorkstreamResult<{ snapshot: WorkstreamSnapshot }>;
  setActive: (opts: { workstreamId: string }) => WorkstreamResult;
  boardSince: (opts: { workstreamId: string; since: number; limit: number; channel?: string }) => WorkstreamResult<{ headSeq: number; events: WorkstreamBoardEvent[] }>;
  agentTimeline: (opts: { workstreamId: string; agentId: string }) => WorkstreamResult<{ timeline: WorkerTimelineSnapshot | null }>;
  createWorkstream: (opts: { title: string; goal: string; repoPaths: string[]; cliId?: string }) => WorkstreamResult<{ workstream: Workstream }>;
  bindRepo: (opts: { workstreamId: string; repoPath: string; label?: string }) => WorkstreamResult<{ repo: WorkstreamRepoBinding }>;
  unbindRepo: (opts: { workstreamId: string; repoId: string }) => WorkstreamResult<{ removed: boolean }>;
  importLegacy: (opts: { directories: string[] }) => WorkstreamResult<{ workstreamId: string; imported: string[]; skipped: string[] }>;
  ensureOrchestrator: (opts: { workstreamId: string }) => WorkstreamResult<{ sessionId: string }>;
  sendToAgent: (opts: { workstreamId: string; agentId: string; text: string; taskId?: string; attachments?: AgentTurnAttachment[]; steer?: boolean }) => WorkstreamResult<{ accepted: boolean }>;
  interruptAgent: (opts: { workstreamId: string; agentId: string }) => WorkstreamResult<{ interrupted: boolean }>;
  renameAgent: (opts: { workstreamId: string; agentId: string; title: string }) => WorkstreamResult<{ agent: WorkstreamAgentView }>;
  handoffAgent: (opts: WorkstreamHandoffInput) => WorkstreamResult<WorkstreamHandoffResult>;
  answerAskUser: (opts: { workstreamId: string; askId: string; answers: Record<string, { selectedLabels: string[]; customText?: string }> | null }) => WorkstreamResult<{ item: AskUserQueueItem }>;
  respondAgentPermission: (opts: { workstreamId: string; agentId: string; requestId: string; allow: boolean; reason?: string }) => WorkstreamResult<{ resolved: boolean }>;
  acknowledgeUnknownOutcome: (opts: { workstreamId: string; agentId: string }) => WorkstreamResult<{ agent: WorkstreamAgentView }>;
  updateTaskStatus: (opts: { workstreamId: string; taskId: string; status: WorkstreamTaskStatus }) => WorkstreamResult<{ task: WorkstreamTask }>;
  deleteTask: (opts: { workstreamId: string; taskId: string }) => WorkstreamResult<{ deleted: boolean }>;
  archiveAgent: (opts: { workstreamId: string; agentId: string; keepWorkspace: boolean; force?: boolean }) => WorkstreamResult<{ agent: WorkstreamAgentView }>;
  readDoc: (opts: { workstreamId: string; path: string }) => WorkstreamResult<{
    doc: SharedSpaceDocument;
    text?: string;
    dataUrl?: string;
    localPath?: string | null;
    versions?: Array<{ version: number; text: string }>;
  }>;
  writeDoc: (opts: { workstreamId: string; path: string; text: string; expectedVersion?: number }) => WorkstreamResult<{ doc: SharedSpaceDocument }>;
  addDocComment: (opts: { workstreamId: string; path: string; body: string; anchorText?: string; dispatch?: boolean }) => WorkstreamResult<{ comment: SharedDocComment }>;
  dispatchDocComment?: (opts: { workstreamId: string; path: string; commentId?: string }) => WorkstreamResult<{ dispatched: number }>;
  resolveDocComment: (opts: { workstreamId: string; commentId: string }) => WorkstreamResult<{ comment: SharedDocComment }>;
  startSwarm: (opts: { workstreamId: string; taskId?: string; mode: SwarmMode; repoId?: string; objective: string }) => WorkstreamResult<{ swarmId: string; taskId: string }>;
  postBoardMessage: (opts: { workstreamId: string; swarmId?: string; channel?: string; text: string }) => WorkstreamResult<{ seq: number | null }>;
  onEvent: (cb: (event: WorkstreamEvent) => void) => () => void;
  onAgentTimelinePatch: (cb: (patch: WorkerTimelinePatch) => void) => () => void;
}

declare global {
  interface Window {
    vibeMeet: VibeMeetApi;
  }
}
