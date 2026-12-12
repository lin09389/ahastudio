import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  driverCapabilities, normalizeDriverId, supportedPermission, supportedPolicy, terminalResumeArgs, type AgentDriverCapabilities,
} from '../agent-drivers/driver-capabilities.js';
import {
  planTerminalPermissionLaunch, permissionStateFrom, presentationPaths, samePermissionState, stripAnsiControl, toLegacySessionPolicy,
  type AgentPermissionState, type AgentPermissionsSettings, type CodexAutoReviewDenial, type EffectivePermissionState,
} from './agent-permissions.js';
import { AtomicSnapshotWriter } from '../persistence/atomic-snapshot-writer.js';
import type { CodexModelOption } from './codex-catalog.js';
import { approvalToolName } from './headless-workers.js';
import type {
  AgentGoalAction, AgentProvider, AgentQuestion, AgentRuntimeRequest, AgentRuntimeResponse, AgentSessionDriver,
  AgentSessionEvents, AgentSessionGoal, AgentSessionPolicy, AgentTurnAttachment, TurnDelivery,
} from './agent-session-driver.js';
import {
  WorkerTimeline, type WorkerTimelineApprovalPresentation, type WorkerTimelineChange, type WorkerTimelineSnapshot,
} from './worker-timeline.js';

export const AGENT_SESSION_ID = /^agent-session-[a-f0-9-]{36}$/;

/** `suspended`: not running, but its provider conversation can be resumed by sending a message. */
export type AgentSessionStatus = 'starting' | 'idle' | 'running' | 'suspended' | 'closed' | 'failed';

export interface AgentSessionInfo {
  id: string;
  provider: AgentProvider;
  /** What this session's driver supports; the renderer shows only these controls. */
  capabilities: AgentDriverCapabilities;
  /**
   * The conversation continues in a terminal pane; the session sends nothing until it is taken back,
   * which needs that terminal to have exited (one writer at a time).
   */
  handoff: SessionHandoff | null;
  title: string;
  cwd: string;
  model: string | null;
  effort: string | null;
  /** Legacy three-tier mirror of `permission`, for callers that predate the 5-choice model. */
  policy: AgentSessionPolicy;
  /** The person's 5-choice permission for this conversation, clamped to what the driver enforces. */
  permission: AgentPermissionState;
  /** What the live driver reports it runs (transient, never persisted). */
  effectivePermission?: EffectivePermissionState | null;
  /** The latest Codex auto-review denial the person may approve once (transient). */
  autoReviewDenial?: (Omit<CodexAutoReviewDenial, 'event'> & { id: string; approvable: boolean }) | null;
  network: boolean;
  /** Coordinates this Swarm 2.0 session through the Swarm MCP server. */
  swarmId?: string | null;
  /** The Workstream this conversation belongs to (D1: every session has one while Workstreams are on). */
  workstreamId?: string | null;
  /**
   * Its role there. Only `orchestrator` is launched with the Workstream MCP server and instructions
   * (never the Swarm lobby); `standalone` / `member` conversations behave like plain S2 sessions.
   */
  sessionRole?: 'orchestrator' | 'member' | 'standalone' | null;
  providerSessionId: string | null;
  status: AgentSessionStatus;
  /** Terminal outcome of the most recent completed provider turn (transient, never persisted). */
  lastTurnStatus?: 'completed' | 'interrupted' | 'failed' | null;
  error: string | null;
  /** Questions the agent is blocked on until the person answers or skips them. */
  pendingQuestions: { requestId: string; questions: AgentQuestion[] }[];
  /** Messages written while a turn ran; each goes out once the turn before it completes. */
  queued: QueuedMessage[];
  /** A turn ended without completing (or a queued message was refused), so the queue waits for the person. */
  queuePaused: boolean;
  /** Active or paused goal set via `/goal` on the provider thread, if any. */
  goal: AgentSessionGoal | null;
  createdAt: number;
}

export interface SessionHandoff {
  /** The terminal now writing the conversation, once it was opened. */
  ptyId: string | null;
  at: number;
}

export interface QueuedMessage {
  id: string;
  text: string;
  attachments: AgentTurnAttachment[];
  model?: string | null;
  effort?: string | null;
  policy?: AgentSessionPolicy;
  permission?: AgentPermissionState;
  network?: boolean;
  freshContext?: boolean;
  /** When the person submitted it (kept through the queue: confirmations are judged by this time). */
  queuedAt: number;
  /** Composed by the host (e.g. a Swarm start notice), never the person's own words. */
  hostComposed?: boolean;
}

type MessageInput = {
  text: string; model?: string | null; effort?: string | null; policy?: AgentSessionPolicy; network?: boolean;
  /** The 5-choice permission; wins over `policy`. */
  permission?: AgentPermissionState;
  freshContext?: boolean; attachments?: readonly AgentTurnAttachment[];
  /** Original submission time (a dequeued message keeps the time it was queued). */
  submittedAt?: number;
  /** Host-composed text: runs as a system turn and never counts as the person's message. */
  hostComposed?: boolean;
};

// The queue lives only as long as the process: after a restart nothing is sent on its own.
// Capabilities are recomputed from the driver on load; older files have no provider or handoff.
type SavedSession = Omit<AgentSessionInfo, 'status' | 'lastTurnStatus' | 'error' | 'pendingQuestions' | 'queued' | 'queuePaused' | 'goal' | 'capabilities' | 'provider' | 'handoff' | 'permission' | 'effectivePermission' | 'autoReviewDenial'>
  & { provider?: unknown; handoff?: { ptyId?: unknown; at?: unknown } | null; permission?: unknown; timeline: WorkerTimelineSnapshot };

interface PendingRequest {
  turnKey: string;
  request: AgentRuntimeRequest;
  resolve: (response: AgentRuntimeResponse) => void;
  onAbort?: () => void;
}

interface Session {
  toolReloading?: boolean;
  info: AgentSessionInfo;
  driver: AgentSessionDriver | null;
  timeline: WorkerTimeline;
  turns: number;
  requests: Map<string, PendingRequest>;
  /** Bumped for each provider process, so a replaced process cannot change the session. */
  generation: number;
  /** The provider accepted a turn; Codex saves a thread only then, so before it there is nothing to resume. */
  hasTurns: boolean;
  /** The person interrupted while a `/goal` turn was being started; its goal must not stay active. */
  goalTurnInterrupted?: boolean;
  /** Policy the live process was launched with; Aha MCP approvals are baked in at that point. */
  launchedPolicy: AgentSessionPolicy | null;
  /** The Codex auto-review event behind `info.autoReviewDenial`, kept host-side only. */
  autoReviewEvent?: Record<string, unknown> | null;
  /** The live process already has the Swarm MCP (lobby or coordinator): binding needs no restart. */
  launchedSwarmMcp?: boolean;
  /** A title the person chose that the provider has not stored yet; sent when a process is next up. */
  unsyncedName: string | null;
  /** Events of the live process, so orchestration can ask the person inside the running turn. */
  events?: AgentSessionEvents;
  /** When the person submitted the message behind the running turn (not when it was dequeued). */
  turnSubmittedAt?: number;
  /** The Workstream the live process was launched to orchestrate (its MCP server), if any. */
  launchedWorkstreamId?: string | null;
}

export interface AgentSessionManagerDependencies {
  launch: (
    sessionId: string, cwd: string, events: AgentSessionEvents,
    options: {
      policy: AgentSessionPolicy; provider: AgentProvider; resumeSessionId?: string;
      /** The session's 5-choice permission; a person's own conversation always runs in `direct` scope. */
      permission?: AgentPermissionState;
      executionScope?: 'direct';
      /** Coordinator rules, for drivers that take them at launch (Claude Code) rather than in `open`. */
      developerInstructions?: string;
      /** The Swarm this coordinator session drives; its MCP server is the Swarm one, not Aha v1. */
      swarmId?: string;
      /** No Swarm yet, but the Swarm MCP is mounted so the conversation can start one itself. */
      swarmLobby?: boolean;
      /** The Workstream this conversation orchestrates; it gets the Workstream MCP server. */
      workstreamId?: string;
    },
  ) => AgentSessionDriver;
  /** Whether plain conversations get the Swarm MCP in lobby mode (they decide on teams themselves). */
  swarmLobby?: (sessionId: string) => boolean;
  /** Rules for a lobby conversation (when and how big a team to start). */
  swarmLobbyInstructions?: (sessionId: string) => string;
  /** Coordinator rules for a session bound to a Swarm; without it Swarm binding is unavailable. */
  swarmInstructions?: (sessionId: string, swarmId: string) => string;
  /** Legacy alias of `onSessionIdle`, called only for Swarm coordinator sessions (see `wakeSwarm`). */
  onSwarmCoordinatorIdle?: (sessionId: string) => void;
  /** A Swarm coordinator or Workstream Orchestrator session became idle and can take a system turn (see `wakeSession`). */
  onSessionIdle?: (sessionId: string) => void;
  /** Orchestrator rules for a Workstream conversation; without it Workstream binding is unavailable. */
  workstreamInstructions?: (sessionId: string, workstreamId: string) => string;
  /** Whether Workstreams are on now; off ignores Workstream roles so stored sessions fall back to plain S2. */
  workstreamsEnabled?: () => boolean;
  /** The Workstream a new or adopted session belongs to when none is given (D1: the active one). */
  defaultWorkstreamId?: () => string | null;
  /** Pre-Workstream `agent-sessions.json`: read once, only when `storageFile` does not exist yet; never written. */
  legacyStorageFile?: () => string;
  /**
   * The person's own message started a turn (any session); system wakes and host-composed text
   * never call this. `submittedAt` is when the person submitted it, not when the queue released it.
   */
  onPersonTurn?: (sessionId: string, submittedAt: number) => void;
  /** Where sessions are kept across restarts; omitted keeps them in memory only. */
  storageFile?: () => string;
  /** Settings > Agent permissions, for the terminal flags of a handoff (custom arguments win). */
  agentPermissions?: () => AgentPermissionsSettings | null;
  /** Whether the host runs as POSIX root (Claude refuses bypass as root outside a sandbox). */
  isRoot?: () => boolean;
  platform?: string;
  now?: () => number;
}

const DECLINE: AgentRuntimeResponse = { decision: 'decline' };

/** The approval card's provider facts: cleaned of ANSI/control text, blocked path first, never the raw command. */
function approvalPresentation(request: AgentRuntimeRequest): WorkerTimelineApprovalPresentation {
  const paths = presentationPaths(request.paths, request.blockedPath);
  const text = (value: unknown, max: number) => stripAnsiControl(value, max);
  const displayName = text(request.displayName, 200);
  const decisionReason = text(request.decisionReason, 2_000);
  const matchedAskRule = text(request.matchedAskRule, 500);
  return {
    ...(request.command ? { isCommand: true } : {}),
    ...(displayName ? { displayName } : {}),
    ...(decisionReason ? { decisionReason } : {}),
    ...(matchedAskRule ? { matchedAskRule } : {}),
    ...(paths.length ? { paths } : {}),
    ...(request.dangerouslyDisableSandbox ? { dangerouslyDisableSandbox: true } : {}),
    ...(request.personOnly ? { personOnly: true } : {}),
  };
}
const MAX_SAVED_SESSIONS = 20;
export const MAX_QUEUED_MESSAGES = 10;
const MAX_GOAL_OBJECTIVE_CHARS = 2_000;

const GOAL_STATUS_LABELS: Record<AgentSessionGoal['status'], string> = {
  active: '进行中',
  paused: '已暂停',
  blocked: '已阻塞',
  usageLimited: '额度受限',
  budgetLimited: '预算受限',
  complete: '已完成',
};

const describeGoal = (goal: AgentSessionGoal) => `当前目标（${GOAL_STATUS_LABELS[goal.status]}）：${goal.objective}`;

/** A session's permission and its legacy mirror, clamped to what the driver enforces (never wider). */
function sessionPermission(provider: AgentProvider, input: { permission?: unknown; policy?: unknown }): {
  permission: AgentPermissionState; policy: AgentSessionPolicy;
} {
  const requested = permissionStateFrom({
    permission: input.permission && typeof input.permission === 'object' ? input.permission as Partial<AgentPermissionState> : null,
    policy: input.policy,
  });
  const permission = supportedPermission(provider, requested, 'direct').state;
  return { permission, policy: toLegacySessionPolicy(permission.permissionMode, permission.readOnly) };
}

/**
 * Conversations a person drives directly. The
 * person in the session is the only writer and the only one who answers its approvals and questions.
 */
export class AgentSessionManager {
  private readonly sessions = new Map<string, Session>();
  // Only the latest saved set retains detached archives. Session metadata is always read live.
  private archives = new WeakMap<WorkerTimeline, WorkerTimelineSnapshot>();
  private readonly providerModels = new Map<AgentProvider, CodexModelOption[]>();
  private readonly timelineListeners = new Set<(change: WorkerTimelineChange) => void>();
  private readonly sessionListeners = new Set<(sessions: AgentSessionInfo[]) => void>();
  private readonly now: () => number;
  private readonly writer: AtomicSnapshotWriter | null;
  private disposing = false;

  constructor(private readonly deps: AgentSessionManagerDependencies) {
    this.now = deps.now ?? Date.now;
    this.writer = deps.storageFile ? new AtomicSnapshotWriter(deps.storageFile, { skipUnchanged: true }) : null;
    this.load();
  }

  onTimelineChange(listener: (change: WorkerTimelineChange) => void): () => void {
    this.timelineListeners.add(listener);
    return () => this.timelineListeners.delete(listener);
  }

  onSessionsChanged(listener: (sessions: AgentSessionInfo[]) => void): () => void {
    this.sessionListeners.add(listener);
    return () => this.sessionListeners.delete(listener);
  }

  list(): AgentSessionInfo[] {
    return [...this.sessions.values()].map((session) => structuredClone(session.info));
  }

  getTimeline(id: string): WorkerTimelineSnapshot | null {
    return this.sessions.get(id)?.timeline.snapshot() ?? null;
  }

  async create(input: {
    cwd: string; policy: AgentSessionPolicy; permission?: AgentPermissionState; model?: string | null; effort?: string | null; network?: boolean;
    title?: string; provider?: AgentProvider; workstreamId?: string; sessionRole?: 'orchestrator' | 'member' | 'standalone';
  }): Promise<AgentSessionInfo> {
    const provider = normalizeDriverId(input.provider);
    const capabilities = driverCapabilities(provider);
    if (input.sessionRole === 'orchestrator' && (!input.workstreamId || !capabilities.orchestration || !this.workstreamsOn())) {
      throw new Error('当前会话驱动不能作为 Workstream Orchestrator');
    }
    const owner = this.ownerFor(input.workstreamId);
    const info: AgentSessionInfo = {
      id: `agent-session-${randomUUID()}`, provider, capabilities, handoff: null, title: input.title?.trim() || '', cwd: input.cwd,
      model: input.model ?? null, effort: capabilities.efforts ? input.effort ?? null : null,
      ...sessionPermission(provider, input), network: capabilities.network && (input.network ?? false),
      ...(owner ? { workstreamId: owner, sessionRole: input.sessionRole ?? 'standalone' } : {}),
      providerSessionId: null, status: 'starting', error: null, pendingQuestions: [],
      queued: [], queuePaused: false, goal: null, createdAt: this.now(),
    };
    const session = this.track(info);
    this.sessionsChanged();
    await this.connect(session);
    return structuredClone(info);
  }

  /**
   * Reopens a stored provider conversation without starting a process: the session is suspended
   * with the replayed history, and the first message resumes the thread. A conversation already
   * open here is returned as it is.
   */
  adopt(input: {
    providerSessionId: string; cwd: string; title: string; policy: AgentSessionPolicy;
    model?: string | null; effort?: string | null;
    timeline: (sessionId: string) => WorkerTimelineSnapshot;
  }): AgentSessionInfo {
    const open = [...this.sessions.values()].find((session) => session.info.providerSessionId === input.providerSessionId);
    if (open) return structuredClone(open.info);
    const id = `agent-session-${randomUUID()}`;
    const info: AgentSessionInfo = {
      id, provider: 'codex', capabilities: driverCapabilities('codex'), handoff: null, title: input.title.trim(), cwd: input.cwd,
      model: input.model ?? null, effort: input.effort ?? null, ...sessionPermission('codex', { policy: input.policy }), network: false,
      ...(this.ownerFor(undefined) ? { workstreamId: this.ownerFor(undefined), sessionRole: 'standalone' as const } : {}),
      providerSessionId: input.providerSessionId, status: 'suspended', error: null,
      pendingQuestions: [], queued: [], queuePaused: false, goal: null, createdAt: this.now(),
    };
    const session = this.track(info, input.timeline(id));
    // The stored thread exists at the provider, so it is rejoined even if no turn replayed.
    session.hasTurns = true;
    session.timeline.setMeta({ alive: false, providerSessionId: input.providerSessionId });
    this.sessionsChanged();
    return structuredClone(info);
  }

  /**
   * Starts a turn with the person's message, resuming the provider conversation first if the
   * session was suspended or its process died. A session takes one turn at a time.
   */
  async send(id: string, input: MessageInput): Promise<TurnDelivery> {
    const session = this.sessions.get(id);
    const text = input.text.trim();
    const submittedAt = input.submittedAt ?? this.now();
    if (!session) return { status: 'not_accepted', reason: 'Session not found' };
    if (!text && !input.attachments?.length) return { status: 'not_accepted', reason: 'Message is empty' };
    const { info } = session;
    if (info.handoff) return { status: 'not_accepted', reason: '这个会话正在终端中继续；退出终端后点「回到这里」再发送' };
    const compact = !input.attachments?.length && /^\/compact\s*$/iu.test(text);
    if (compact && (input.freshContext || !session.hasTurns)) {
      return { status: 'not_accepted', reason: '还没有可压缩的对话记录' };
    }
    if (!input.permission && input.policy && !info.capabilities.policies.includes(input.policy)) {
      return { status: 'not_accepted', reason: '当前会话驱动不支持这个权限档位' };
    }
    if (input.permission && !info.capabilities.permissionModes.includes(input.permission.permissionMode)) {
      return { status: 'not_accepted', reason: '当前会话驱动不支持这个权限档位' };
    }
    if (input.permission?.readOnly && !info.capabilities.supportsReadOnly) {
      return { status: 'not_accepted', reason: '当前会话驱动不支持只读' };
    }
    if (input.network && !info.capabilities.network) return { status: 'not_accepted', reason: '当前会话驱动不支持联网开关' };
    const wantedState = input.permission || input.policy ? sessionPermission(info.provider, input) : null;
    const wanted = wantedState?.policy ?? info.policy;
    const wantedPermission = wantedState?.permission ?? info.permission;
    const applyWanted = () => { info.policy = wanted; info.permission = wantedPermission; };
    if (input.freshContext) {
      if (info.status === 'running' || info.status === 'starting' || session.driver?.busy) {
        return { status: 'not_accepted', reason: `Session is ${info.status}` };
      }
      if (info.status === 'closed') return { status: 'not_accepted', reason: 'Session is closed' };
      const previousPolicy = info.policy;
      const previousPermission = info.permission;
      const previousModel = info.model;
      const previousEffort = info.effort;
      applyWanted();
      if (input.model) info.model = input.model;
      if (input.effort !== undefined) info.effort = input.effort;
      info.goal = null;
      session.hasTurns = false;
      if (info.title) session.unsyncedName = info.title;
      if (session.driver?.alive) {
        const driver = session.driver;
        session.generation++;
        session.driver = null;
        info.status = 'starting';
        this.sessionsChanged();
        await driver.close();
      }
      await this.connect(session, false);
      if ((info.status as AgentSessionStatus) !== 'idle') {
        info.policy = previousPolicy;
        info.permission = previousPermission;
        info.model = previousModel;
        info.effort = previousEffort;
        this.sessionsChanged();
        return { status: 'not_accepted', reason: info.error ?? '无法开启新上下文' };
      }
    } else if (this.resumable(session)) {
      const previousPolicy = info.policy;
      const previousPermission = info.permission;
      const previousModel = info.model;
      const previousEffort = info.effort;
      // A resumed process is launched with the wanted permission, so nothing is left to switch.
      applyWanted();
      if (input.model) info.model = input.model;
      if (input.effort !== undefined) info.effort = input.effort;
      await this.connect(session, true, input.effort !== undefined);
      if (session.info.status !== 'idle') {
        info.policy = previousPolicy;
        info.permission = previousPermission;
        info.model = previousModel;
        info.effort = previousEffort;
        this.sessionsChanged();
        return { status: 'not_accepted', reason: session.info.error ?? 'Session did not resume' };
      }
    }
    if (!session.driver?.alive || (session.info.status !== 'idle' && session.info.status !== 'failed')) {
      return { status: 'not_accepted', reason: `Session is ${session.info.status}` };
    }
    if (session.info.status === 'failed') {
      session.info.error = null;
    }
    // A driver that fixes its tool approvals at launch (Pi) is restarted onto the same
    // conversation when the tier changes.
    const relaunch = (info.capabilities.policyNeedsRelaunch && wanted !== session.launchedPolicy) ||
      session.driver.requiresRelaunchForPermission?.(wantedPermission) === true;
    if (relaunch) {
      const previous = info.policy;
      const previousPermission = info.permission;
      applyWanted();
      const driver = session.driver;
      session.generation++;
      session.driver = null;
      info.status = 'starting';
      this.sessionsChanged();
      await driver.close();
      await this.connect(session, true);
      // connect() moved the status on; widen the type narrowed by the assignment above.
      if ((info.status as AgentSessionStatus) !== 'idle') {
        info.policy = previous;
        info.permission = previousPermission;
        this.sessionsChanged();
        return { status: 'not_accepted', reason: info.error ?? 'Session did not restart' };
      }
    }
    if (compact) {
      if (!session.driver?.compactThread) {
        return { status: 'not_accepted', reason: '当前会话不支持压缩上下文' };
      }
      return this.startCompactTurn(session);
    }
    if (!session.info.title) {
      const firstSkill = input.attachments?.find((item) => item.type === 'skill');
      session.info.title = (text.split('\n')[0] || (firstSkill?.type === 'skill' ? `$${firstSkill.name}` : '附件')).slice(0, 60);
    }
    session.turnSubmittedAt = input.hostComposed ? undefined : submittedAt;
    const turnInput = wantedState ? { ...input, policy: wanted, permission: wantedPermission } : input;
    const delivery = await this.startTurn(session, text, turnInput, input.hostComposed ? 'system' : undefined);
    if (delivery.status === 'accepted' && !input.hostComposed) this.deps.onPersonTurn?.(id, submittedAt);
    // Codex may refuse to name a thread before its first turn; try again once it has one.
    if (delivery.status === 'accepted' && session.unsyncedName) void this.syncName(session);
    return delivery;
  }

  /**
   * Keeps a message for after the running turn. A session with nothing running takes it at once
   * instead, so a turn that just ended does not strand it; a paused queue stays where it is.
   */
  async enqueue(id: string, input: MessageInput): Promise<{ ok: true; queued: boolean } | { ok: false; error: string }> {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    if (session.toolReloading) return { ok: false, error: '正在重读工具配置，请稍后发送；消息尚未加入队列' };
    const text = input.text.trim();
    if (!text && !input.attachments?.length) return { ok: false, error: '消息是空的' };
    const { info } = session;
    if (info.handoff) return { ok: false, error: '这个会话正在终端中继续；退出终端后点「回到这里」再发送' };
    const busy = info.status === 'running' || info.status === 'starting' || Boolean(session.driver?.busy);
    if (!busy && (!info.queued.length || info.queuePaused)) {
      const delivery = await this.send(id, input);
      return delivery.status === 'accepted' ? { ok: true, queued: false } : { ok: false, error: delivery.reason };
    }
    if (info.status === 'closed') return { ok: false, error: '会话已结束' };
    if (info.queued.length >= MAX_QUEUED_MESSAGES) return { ok: false, error: `最多排队 ${MAX_QUEUED_MESSAGES} 条消息` };
    info.queued.push({
      id: `q_${randomUUID().replace(/-/g, '').slice(0, 12)}`, text, attachments: [...(input.attachments ?? [])],
      ...(input.model !== undefined ? { model: input.model } : {}),
      ...(input.effort !== undefined ? { effort: input.effort } : {}),
      ...(input.policy ? { policy: input.policy } : {}),
      ...(input.permission ? { permission: { ...input.permission } } : {}),
      ...(input.network !== undefined ? { network: input.network } : {}),
      ...(input.freshContext ? { freshContext: true } : {}),
      ...(input.hostComposed ? { hostComposed: true } : {}),
      queuedAt: input.submittedAt ?? this.now(),
    });
    this.sessionsChanged();
    return { ok: true, queued: true };
  }

  /**
   * The person picked a permission for this conversation. A live process takes it in place when its
   * driver can; one that can only take it at launch is restarted onto the same conversation now if
   * idle, or before its next turn otherwise. Never wider than the driver enforces.
   */
  async setPermission(id: string, state: AgentPermissionState): Promise<
    { ok: true; permission: AgentPermissionState; effective: EffectivePermissionState | null; pending: boolean } | { ok: false; error: string }
  > {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    const { info } = session;
    if (info.status === 'closed') return { ok: false, error: '会话已结束' };
    if (!info.capabilities.permissionModes.includes(state.permissionMode)) return { ok: false, error: '当前会话驱动不支持这个权限档位' };
    if (state.readOnly && !info.capabilities.supportsReadOnly) return { ok: false, error: '当前会话驱动不支持只读' };
    const previous = {
      permission: info.permission,
      policy: info.policy,
      effectivePermission: info.effectivePermission ? structuredClone(info.effectivePermission) : null,
    };
    const next = sessionPermission(info.provider, { permission: state });
    info.permission = next.permission;
    info.policy = next.policy;
    const driver = session.driver;
    let pending = false;
    try {
      if (driver?.alive && !info.handoff) {
        if (info.status === 'starting') {
          driver.permissionPickedWhileStarting?.(next.permission);
          // No handshake confirmation yet: whatever the driver reports stays pending (counted as ask
          // for sub-agent ceilings) until the open lands, or a conservative ask with no report.
          const reported = driver.runningPermissionMode?.();
          info.effectivePermission = reported ? { ...structuredClone(reported), pendingNextTurn: true } : {
            requested: { ...next.permission },
            effective: previous.effectivePermission?.effective ?? {
              permissionMode: 'ask', readOnly: previous.permission.readOnly || next.permission.readOnly,
            },
            reported: previous.effectivePermission?.reported ?? null,
            pendingNextTurn: true,
            fallbackReason: previous.effectivePermission?.fallbackReason ?? null,
            activeMode: previous.effectivePermission?.activeMode ?? null,
          };
          pending = true;
        } else if (driver.applyPermissionMode) {
          const result = await driver.applyPermissionMode(next.permission);
          info.effectivePermission = result.state;
          const idle = info.status === 'idle' && !driver.busy && session.requests.size === 0 && session.driver === driver;
          if (result.status === 'needs-relaunch' && idle) {
            await this.relaunch(session);
          } else {
            pending = result.status !== 'applied';
          }
        } else {
          pending = true;
        }
      }
    } catch (error) {
      // Never leave a stricter intent on display while the old, wider driver keeps accepting sends.
      info.permission = previous.permission;
      info.policy = previous.policy;
      info.effectivePermission = session.driver?.alive
        ? session.driver.runningPermissionMode?.() ?? previous.effectivePermission
        : null;
      this.sessionsChanged();
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    this.sessionsChanged();
    return {
      ok: true, permission: { ...info.permission }, pending,
      effective: info.effectivePermission ? structuredClone(info.effectivePermission) : null,
    };
  }

  /** The person approves one retry of the action Codex's auto review denied. */
  async approveAutoReviewDenial(id: string, denialId: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const session = this.sessions.get(id);
    const denial = session?.info.autoReviewDenial;
    if (!session || !denial || denial.id !== denialId) return { ok: false, error: '没有可批准的自动审查拒绝' };
    const event = session.autoReviewEvent;
    if (!event || !session.driver?.alive || !session.driver.approveAutoReviewDenial) return { ok: false, error: '当前会话不能批准这个操作' };
    const approved = await session.driver.approveAutoReviewDenial(event);
    if (!approved) return { ok: false, error: 'Codex 未接受这次批准' };
    session.info.autoReviewDenial = null;
    session.autoReviewEvent = null;
    this.sessionsChanged();
    return { ok: true };
  }

  /** Restarts the idle process onto the same conversation, e.g. for a permission only set at launch. */
  private async relaunch(session: Session): Promise<void> {
    const driver = session.driver;
    session.generation++;
    session.driver = null;
    session.info.status = 'starting';
    this.sessionsChanged();
    await driver?.close();
    await this.connect(session, true);
    const replacement = session.driver as AgentSessionDriver | null;
    const running = replacement?.runningPermissionMode?.() ?? session.info.effectivePermission;
    if ((session.info.status as string) !== 'idle' || !replacement?.alive || replacement.busy || !running ||
        running.pendingNextTurn || !samePermissionState(running.requested, session.info.permission)) {
      throw new Error(session.info.error ?? '权限切换后，会话未能恢复到已确认的运行状态');
    }
  }

  /** Takes a message out of the queue (to edit or drop it) and returns it. */
  unqueue(id: string, messageId: string): QueuedMessage | null {
    const session = this.sessions.get(id);
    const index = session?.info.queued.findIndex((message) => message.id === messageId) ?? -1;
    if (!session || index < 0) return null;
    const [message] = session.info.queued.splice(index, 1);
    if (!session.info.queued.length) session.info.queuePaused = false;
    this.sessionsChanged();
    return message!;
  }

  /** Lets a paused queue go on; the next message is sent now if nothing is running. */
  resumeQueue(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.info.queuePaused = false;
    this.sessionsChanged();
    this.drainQueue(session);
    return true;
  }

  /** Sends the next queued message if the session can take a turn; true when one went out. */
  private drainQueue(session: Session): boolean {
    const { info } = session;
    if (info.queuePaused || !info.queued.length || this.disposing) return false;
    const idle = info.status === 'idle' && Boolean(session.driver?.alive) && !session.driver?.busy && session.requests.size === 0;
    if (!idle && !this.resumable(session)) return false;
    const next = info.queued.shift()!;
    this.sessionsChanged();
    const { id: _id, queuedAt, ...message } = next;
    // send() moves the status off idle before its first await, so nothing else takes this turn.
    void this.send(info.id, { ...message, submittedAt: queuedAt }).then((delivery) => {
      if (delivery.status === 'accepted' || !this.sessions.has(info.id)) return;
      info.queuePaused = true;
      this.sessionsChanged();
    });
    return true;
  }

  private async startTurn(
    session: Session, text: string,
    input: {
      model?: string | null; effort?: string | null; policy?: AgentSessionPolicy; permission?: AgentPermissionState; network?: boolean;
      freshContext?: boolean; attachments?: readonly AgentTurnAttachment[];
    },
    origin?: 'system',
    display?: { prompt?: string; commandKind?: 'compact' | 'goal' },
  ): Promise<TurnDelivery> {
    const { info, timeline } = session;
    const driver = session.driver!;
    const turnKey = `${info.id}:${++session.turns}`;
    const attachments = input.attachments ?? [];
    const previousPolicy = info.policy;
    const previousPermission = info.permission;
    const nextPermission = input.permission ?? (input.policy ? sessionPermission(info.provider, { policy: input.policy }).permission : null);
    if (nextPermission) {
      info.permission = nextPermission;
      info.policy = toLegacySessionPolicy(nextPermission.permissionMode, nextPermission.readOnly);
    }
    const permissionChanged = nextPermission !== null && !samePermissionState(nextPermission, previousPermission);
    const runningPermission = driver.runningPermissionMode?.() ?? info.effectivePermission ?? null;
    const needsPermissionSync = permissionChanged || (runningPermission !== null && (
      runningPermission.pendingNextTurn || !samePermissionState(runningPermission.requested, info.permission)
    ));
    info.error = null;
    info.lastTurnStatus = null;
    info.status = 'running';
    timeline.beginTurn({
      dispatchId: turnKey, prompt: display?.prompt ?? text, ...(origin ? { origin } : {}),
      ...(input.freshContext ? { freshContext: true } : {}),
      ...(display?.commandKind ? { commandKind: display.commandKind } : {}),
      attachments: attachments.map((item) => item.type === 'skill'
        ? { kind: 'skill' as const, name: item.name }
        : { kind: item.type === 'localImage' ? 'image' as const : 'file' as const, name: item.name || basename(item.path) }),
    });
    this.sessionsChanged();
    const delivery = await driver.startTurn({
      turnKey, prompt: text, ...(attachments.length ? { attachments } : {}),
      effort: input.effort !== undefined ? input.effort : info.effort,
      ...(input.model && input.model !== info.model ? { model: input.model } : {}),
      ...(needsPermissionSync ? { policy: info.policy, permission: info.permission, executionScope: 'direct' as const } : {}),
      ...(input.network !== undefined && input.network !== info.network ? { network: input.network } : {}),
    });
    if (delivery.status === 'accepted') {
      session.hasTurns = true;
      if (driver.sessionId) info.providerSessionId = driver.sessionId;
      if (driver.runningPermissionMode) info.effectivePermission = driver.runningPermissionMode();
      if (driver.provider !== 'codex') {
        if (input.model) info.model = driver.effectiveModel ?? input.model;
        if (driver.effectiveEffort !== undefined) info.effort = driver.effectiveEffort;
        else if (input.effort !== undefined) info.effort = input.effort;
      } else {
        if (input.model) info.model = input.model;
        if (input.effort !== undefined) info.effort = input.effort;
      }
      if (input.network !== undefined) info.network = input.network;
      timeline.setMeta({
        model: info.model, readOnly: info.policy === 'read-only',
        ...(info.providerSessionId ? { providerSessionId: info.providerSessionId } : {}),
      });
    } else {
      info.policy = previousPolicy;
      info.permission = previousPermission;
      timeline.endActiveTurn('failed', delivery.reason);
      // Unknown acceptance leaves the provider thread in an unknown state; do not send into it again.
      if (delivery.status === 'unknown_acceptance') {
        info.error = delivery.reason;
        info.lastTurnStatus = 'failed';
        await driver.close();
      } else if (info.status === 'running') {
        info.status = 'idle';
      }
    }
    this.sessionsChanged();
    if (delivery.status !== 'accepted') this.coordinatorSettled(session);
    return delivery;
  }

  private async startCompactTurn(session: Session): Promise<TurnDelivery> {
    const { info, timeline } = session;
    const driver = session.driver!;
    const turnKey = `${info.id}:${++session.turns}`;
    info.error = null;
    info.lastTurnStatus = null;
    info.status = 'running';
    timeline.beginTurn({ dispatchId: turnKey, prompt: '/compact', commandKind: 'compact' });
    this.sessionsChanged();
    const delivery = await driver.compactThread!(turnKey);
    if (delivery.status !== 'accepted') {
      timeline.endActiveTurn('failed', delivery.reason);
      if (delivery.status === 'unknown_acceptance') {
        info.error = delivery.reason;
        info.lastTurnStatus = 'failed';
        await driver.close();
      } else if (info.status === 'running') {
        info.status = 'idle';
      }
    }
    this.sessionsChanged();
    if (delivery.status !== 'accepted') this.coordinatorSettled(session);
    return delivery;
  }

  /**
   * Starts the turn that works on a paused goal, then activates the goal (T3 Code's order). If the
   * person interrupted the turn before the activation landed, the goal is paused again.
   */
  private async startGoalTurn(session: Session, prompt: string, shown: string): Promise<TurnDelivery> {
    const driver = session.driver!;
    session.goalTurnInterrupted = false;
    const delivery = await this.startTurn(session, prompt, {}, undefined, { prompt: shown, commandKind: 'goal' });
    if (delivery.status !== 'accepted' || !driver.setGoal) return delivery;
    session.info.goal = await driver.setGoal({ status: 'active' });
    if (session.goalTurnInterrupted) session.info.goal = await driver.setGoal({ status: 'paused' });
    this.sessionsChanged();
    return delivery;
  }

  /** Reads, sets, pauses, resumes, or clears the session's Codex goal (`/goal`). */
  async runGoal(id: string, action: AgentGoalAction): Promise<
    { ok: true; goal: AgentSessionGoal | null; message: string } | { ok: false; error: string }
  > {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    const { info } = session;
    if (info.status === 'closed') return { ok: false, error: '会话已结束' };
    if (info.handoff) return { ok: false, error: '这个会话正在终端中继续；退出终端后点「回到这里」再操作目标' };
    if (action.type === 'set') {
      const objective = action.objective.trim();
      if (!objective) return { ok: false, error: '请输入目标内容' };
      if ([...objective].length > MAX_GOAL_OBJECTIVE_CHARS) {
        return { ok: false, error: `目标内容最多 ${MAX_GOAL_OBJECTIVE_CHARS} 个字符` };
      }
    }
    if (action.type === 'show' && !session.driver?.alive && !session.hasTurns) {
      return { ok: true, goal: null, message: '当前没有设定目标' };
    }
    if (!session.driver?.alive) {
      if (this.resumable(session)) {
        await this.connect(session, true);
      }
      if (!session.driver?.alive) {
        return { ok: false, error: info.error ?? '会话未连接' };
      }
    }
    const driver = session.driver;
    if (!driver.getGoal || !driver.setGoal || !driver.clearGoal) {
      return { ok: false, error: '当前会话不支持 /goal 命令' };
    }
    try {
      if (action.type === 'show') {
        const goal = await driver.getGoal();
        info.goal = goal;
        this.sessionsChanged();
        return { ok: true, goal, message: goal ? describeGoal(goal) : '当前没有设定目标' };
      }
      if (action.type === 'clear') {
        const cleared = await driver.clearGoal();
        info.goal = null;
        this.sessionsChanged();
        return { ok: true, goal: null, message: cleared ? '已清除会话目标' : '当前没有设定目标' };
      }
      if (action.type === 'pause') {
        const current = await driver.getGoal();
        if (!current) {
          info.goal = null;
          this.sessionsChanged();
          return { ok: true, goal: null, message: '当前没有设定目标' };
        }
        const goal = await driver.setGoal({ status: 'paused' });
        info.goal = goal;
        this.sessionsChanged();
        return { ok: true, goal, message: '已暂停目标推进' };
      }
      if (action.type === 'resume') {
        const current = await driver.getGoal();
        if (!current) {
          info.goal = null;
          this.sessionsChanged();
          return { ok: false, error: '当前没有设定目标' };
        }
        if (info.status === 'running' || driver.busy) {
          return { ok: false, error: '当前有进行中的轮次，请等本轮结束后再继续目标' };
        }
        // The goal stays paused until our own turn is running, so Codex cannot start one first.
        const delivery = await this.startGoalTurn(
          session, `Continue working toward the active thread goal: ${current.objective}`, '/goal resume',
        );
        if (delivery.status !== 'accepted') return { ok: false, error: delivery.reason };
        return { ok: true, goal: info.goal, message: '已继续推进目标' };
      }
      if (info.status === 'running' || driver.busy) {
        return { ok: false, error: '请等本轮结束后再设定新目标' };
      }
      const objective = action.objective.trim();
      const current = await driver.getGoal();
      if (current) await driver.clearGoal();
      // Keep paused until our turn starts so Codex does not race an extra turn.
      info.goal = await driver.setGoal({ objective, status: 'paused' });
      if (!info.title) info.title = objective.split('\n')[0]!.slice(0, 60);
      this.sessionsChanged();
      const delivery = await this.startGoalTurn(
        session,
        `This thread's goal is already set. Do not call create_goal. Start working on it now: ${objective}`,
        `/goal ${objective}`,
      );
      if (delivery.status !== 'accepted') return { ok: false, error: delivery.reason };
      if (session.unsyncedName) void this.syncName(session);
      return { ok: true, goal: info.goal, message: '已设定并开始推进目标' };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Uploads this thread and Codex logs to OpenAI (`/feedback [reason]`). */
  async uploadFeedback(
    id: string,
    reason?: string,
    fallback?: (threadId: string, reason?: string) => Promise<{ feedbackId: string }>,
  ): Promise<{ ok: true; feedbackId: string } | { ok: false; error: string }> {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    if (!session.info.providerSessionId || !session.hasTurns) {
      return { ok: false, error: '请先发送至少一条消息后再提交反馈' };
    }
    try {
      if (session.driver?.alive && session.driver.uploadFeedback) {
        const res = await session.driver.uploadFeedback(reason);
        return { ok: true, feedbackId: res.feedbackId };
      }
      if (fallback) {
        const res = await fallback(session.info.providerSessionId, reason);
        return { ok: true, feedbackId: res.feedbackId };
      }
      return { ok: false, error: '当前会话未连接，无法上传反馈' };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Who started the running turn and when (Swarm chat confirmations accept only the person's turns). */
  activeTurnOrigin(id: string): { origin: 'person' | 'system'; startedAt: number; prompt: string } | null {
    const session = this.sessions.get(id);
    const turn = session?.timeline.activeTurn;
    if (!turn) return null;
    // A person turn counts from when the person submitted the message, never from when a queue released it.
    return turn.origin === 'system'
      ? { origin: 'system', startedAt: turn.startedAt, prompt: turn.prompt }
      : { origin: 'person', startedAt: Math.min(session!.turnSubmittedAt ?? turn.startedAt, turn.startedAt), prompt: turn.prompt };
  }

  /** Whether a Swarm coordinator or Workstream Orchestrator session can take a system turn now (no turn, request, or queue). */
  sessionIdle(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session || !(session.info.swarmId || this.orchestratorOf(session.info)) || session.info.handoff) return false;
    const { info, driver } = session;
    return info.status === 'idle' && Boolean(driver?.alive) && !driver?.busy && session.requests.size === 0 &&
      !(info.queued.length && !info.queuePaused);
  }

  /** Legacy name: `sessionIdle` restricted to Swarm coordinator sessions. */
  swarmCoordinatorIdle(id: string): boolean {
    return Boolean(this.sessions.get(id)?.info.swarmId) && this.sessionIdle(id);
  }

  /**
   * Whether the session is busy with the person right now (a turn, a pending request, messages the
   * person queued), so system wakes must wait for `onSessionIdle`. A suspended session is not busy.
   */
  sessionBusy(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    const { info, driver } = session;
    return info.status === 'running' || info.status === 'starting' || Boolean(driver?.busy) || session.requests.size > 0 ||
      Boolean(info.queued.length && !info.queuePaused) || Boolean(info.handoff);
  }

  /**
   * Starts a system turn in an idle Swarm coordinator or Workstream Orchestrator session. A Swarm
   * coordinator is never resumed by a wake; a suspended Workstream Orchestrator (resident by design)
   * is resumed onto its own conversation first. Never counts as the person's message.
   */
  async wakeSession(id: string, prompt: string): Promise<TurnDelivery> {
    const session = this.sessions.get(id);
    const text = prompt.trim();
    if (!session || !text) return { status: 'not_accepted', reason: 'Nothing to deliver' };
    if (!this.sessionIdle(id) && this.orchestratorOf(session.info) && !this.sessionBusy(id) && this.resumable(session)) {
      await this.connect(session, true);
    }
    if (!this.sessionIdle(id)) return { status: 'not_accepted', reason: 'Session is not idle for a system turn' };
    const { info } = session;
    const relaunch = (info.capabilities.policyNeedsRelaunch && info.policy !== session.launchedPolicy) ||
      session.driver?.requiresRelaunchForPermission?.(info.permission) === true;
    if (relaunch) {
      const driver = session.driver;
      session.generation++;
      session.driver = null;
      info.status = 'starting';
      this.sessionsChanged();
      await driver?.close();
      await this.connect(session, true);
      if (!this.sessionIdle(id)) {
        return { status: 'not_accepted', reason: info.error ?? 'Session did not restart for pending permission change' };
      }
    }
    return this.startTurn(session, text, {}, 'system');
  }

  /** Legacy name: `wakeSession` restricted to idle Swarm coordinator sessions (never resumes a stopped one). */
  async wakeSwarm(id: string, prompt: string): Promise<TurnDelivery> {
    if (!this.swarmCoordinatorIdle(id)) return { status: 'not_accepted', reason: 'Session is not an idle Swarm coordinator' };
    return this.wakeSession(id, prompt);
  }

  /**
   * Binds (or unbinds) this conversation as a Workstream's resident Orchestrator between turns. A
   * running process is replaced and the same conversation resumed with the Workstream MCP server
   * and instructions (never the Swarm lobby). Drops any Swarm binding.
   */
  async setWorkstream(id: string, workstreamId: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    const { info } = session;
    const launchedMatches = !session.driver?.alive || (session.launchedWorkstreamId ?? null) === workstreamId;
    if ((this.orchestratorOf(info) ?? null) === workstreamId && launchedMatches) return { ok: true };
    if (workstreamId && (!info.capabilities.orchestration || !this.workstreamsOn())) {
      return { ok: false, error: '当前会话驱动不能作为 Workstream Orchestrator' };
    }
    if (info.handoff) return { ok: false, error: '会话正在终端中继续，回到这里后才能绑定 Workstream' };
    if (info.status === 'starting' || info.status === 'running' || session.driver?.busy || session.requests.size > 0) {
      return { ok: false, error: '请等本轮结束后再绑定 Workstream' };
    }
    if (info.status === 'closed') return { ok: false, error: '这个会话已经结束' };
    const previous = { workstreamId: info.workstreamId ?? null, sessionRole: info.sessionRole ?? null, swarmId: info.swarmId ?? null };
    info.swarmId = null;
    if (workstreamId) {
      info.workstreamId = workstreamId;
      info.sessionRole = 'orchestrator';
    } else if (info.sessionRole === 'orchestrator') {
      info.sessionRole = 'standalone';
    }
    const driver = session.driver;
    if (!driver?.alive) {
      this.sessionsChanged();
      return { ok: true };
    }
    session.generation++;
    session.driver = null;
    info.status = 'starting';
    this.sessionsChanged();
    await driver.close();
    await this.connect(session, true);
    if ((info.status as AgentSessionStatus) === 'idle') return { ok: true };
    const error = info.error ?? '会话没有恢复';
    Object.assign(info, previous);
    this.sessionsChanged();
    return { ok: false, error };
  }

  /**
   * Binds (or unbinds) this conversation as the coordinator of a Swarm between turns. A running
   * process is replaced and the same conversation resumed with the Swarm MCP server; a session
   * that is not running takes the binding on its next start.
   */
  async setSwarm(id: string, swarmId: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    const { info } = session;
    if ((info.swarmId ?? null) === swarmId) return { ok: true };
    if (this.orchestratorOf(info)) return { ok: false, error: 'Workstream Orchestrator 的嵌套 Swarm 由 Workstream 热绑定（StartTaskSwarm / /swarm），不在这里切换' };
    if (swarmId && !info.capabilities.orchestration) return { ok: false, error: '当前会话驱动不支持作为 Swarm 协调者' };
    if (swarmId && !this.deps.swarmInstructions) return { ok: false, error: 'Swarm 当前不可用' };
    if (info.handoff) return { ok: false, error: '会话正在终端中继续，回到这里后才能启动 Swarm' };
    // A process started with the Swarm MCP (lobby) keeps its tools: the host only rebinds its token,
    // which is also what `start_swarm` does from inside a running turn.
    const rebindOnly = Boolean(session.driver?.alive) && Boolean(session.launchedSwarmMcp) &&
      (Boolean(swarmId) || this.lobbyFor(info));
    if (!rebindOnly && (info.status === 'starting' || info.status === 'running' || session.driver?.busy || session.requests.size > 0)) {
      return { ok: false, error: '请等本轮结束后再启动 Swarm' };
    }
    if (info.status === 'closed') return { ok: false, error: '这个会话已经结束' };
    const previous = { swarmId: info.swarmId ?? null };
    info.swarmId = swarmId;
    const driver = session.driver;
    if (!driver?.alive || rebindOnly) {
      this.sessionsChanged();
      if (swarmId && driver?.alive && info.status === 'idle') this.coordinatorSettled(session);
      return { ok: true };
    }
    session.generation++;
    session.driver = null;
    info.status = 'starting';
    this.sessionsChanged();
    await driver.close();
    await this.connect(session, true);
    if ((info.status as AgentSessionStatus) === 'idle') return { ok: true };
    const error = info.error ?? '会话没有恢复';
    info.swarmId = previous.swarmId;
    this.sessionsChanged();
    return { ok: false, error };
  }

  /** Requests an in-place tool config reload on the active Codex thread between turns. */
  async reloadTools(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    const { info, driver } = session;
    if (info.provider !== 'codex') return { ok: false, error: '当前宿主不支持工具热重载，请正常退出后从历史恢复同一会话' };
    if (info.handoff) return { ok: false, error: '会话正在终端中继续，回到这里后再重载工具' };
    if (!driver?.alive) return { ok: true }; // The next ordinary resume reads the configuration.
    if (info.status !== 'idle' || driver.busy || session.requests.size || info.queued.length > 0) {
      return { ok: false, error: '请等当前回合、批准请求和消息队列结束后再重载' };
    }
    if (!driver.reloadTools) return { ok: false, error: '当前宿主不支持工具热重载，请正常退出后从历史恢复同一会话' };
    session.toolReloading = true;
    info.status = 'starting'; // Blocks concurrent sends, reloads, and coordinator wakes.
    this.sessionsChanged();
    try {
      await driver.reloadTools();
      return { ok: true };
    } catch {
      return { ok: false, error: '工具未能重载；原会话保留，请正常退出后从历史恢复，勿同时打开两个入口' };
    } finally {
      session.toolReloading = false;
      if (session.driver === driver && info.status === 'starting' && driver.alive) info.status = 'idle';
      this.sessionsChanged();
    }
  }

  async steer(id: string, expectedTurnId: string, text: string) {
    const session = this.sessions.get(id);
    if (session?.info.status !== 'running' || session.info.handoff || !session.driver?.steer ||
        session.timeline.activeTurn?.turnId !== expectedTurnId || session.timeline.activeTurn?.commandKind === 'compact') {
      throw new Error('此会话当前无法接收即时引导，指令未发送');
    }
    return session.driver.steer(expectedTurnId, text);
  }

  async interrupt(id: string): Promise<boolean> {
    const session = this.sessions.get(id);
    if (session) session.goalTurnInterrupted = true;
    return (await session?.driver?.interrupt()) ?? false;
  }

  /**
   * Retitles the session. The title is kept here at once; the provider thread is renamed too, now
   * if its process is up, otherwise the next time it starts. `synced` says whether that happened.
   */
  async rename(id: string, title: string): Promise<{ ok: true; synced: boolean } | { ok: false; error: string }> {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    const name = title.replace(/\s+/gu, ' ').trim();
    if (!name) return { ok: false, error: '标题不能为空' };
    session.info.title = name;
    session.unsyncedName = name;
    this.sessionsChanged();
    return { ok: true, synced: await this.syncName(session) };
  }

  private async syncName(session: Session): Promise<boolean> {
    const { driver, unsyncedName: name } = session;
    if (!name || !driver?.alive || !driver.sessionId || !driver.setName) return false;
    const synced = await driver.setName(name);
    // A newer rename while this one was in flight keeps its own pending name.
    if (synced && session.unsyncedName === name) session.unsyncedName = null;
    return synced;
  }

  /** Answers an approval the agent is waiting on. Returns false if it is no longer pending. */
  respond(id: string, requestId: string, allow: boolean, reason?: string): boolean {
    const session = this.sessions.get(id);
    const pending = session?.requests.get(requestId);
    if (!session || !pending || pending.request.kind !== 'approval') return false;
    this.settleRequest(session, requestId, allow ? 'approved' : 'denied', reason ?? null);
    pending.resolve(allow ? { decision: 'accept' } : { decision: 'decline', ...(reason !== undefined ? { reason } : {}) });
    return true;
  }

  /** Answers (or, with null, skips) a question the agent is waiting on. */
  answer(id: string, requestId: string, answers: Record<string, string[]> | null): boolean {
    const session = this.sessions.get(id);
    const pending = session?.requests.get(requestId);
    if (!session || !pending || pending.request.kind !== 'question') return false;
    const asked = pending.request.questions ?? [];
    if (answers && asked.some((question) => !answers[question.id]?.some((value) => value.trim()))) return false;
    this.settleRequest(session, requestId, answers ? 'approved' : 'denied', null);
    if (answers) {
      const text = asked.map((question) => `${question.header || question.prompt}：${answers[question.id]!.join('、')}`).join('\n');
      session.timeline.apply({ type: 'notice', id: `answer:${requestId}`, level: 'info', text: `已回答提问\n${text}` });
    }
    pending.resolve(answers ? { answers } : DECLINE);
    return true;
  }

  /** Ends the session and forgets it, including its saved history. */
  async close(id: string): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) return;
    this.sessions.delete(id);
    await session.driver?.close(true);
    this.sessionsChanged();
  }

  /** Stops every session's process but keeps them, so they can be resumed after a restart. */
  async dispose(): Promise<void> {
    this.disposing = true;
    await Promise.all([...this.sessions.values()].map((session) => session.driver?.close(true)));
    try {
      this.writer?.writeSync(() => this.serialize());
    } finally {
      this.writer?.close();
      // A superseded write can still be cleaning up its temp file.
      await this.writer?.waitForPendingWrite().catch(() => {});
    }
  }

  private track(info: AgentSessionInfo, initial?: WorkerTimelineSnapshot): Session {
    const session: Session = {
      info, driver: null, requests: new Map(), generation: 0, launchedPolicy: null, unsyncedName: null,
      turns: initial?.turns.length ?? 0,
      // A turn that never reached the provider ends failed with no turn id and no output.
      hasTurns: initial?.turns.some((turn) => turn.status !== 'failed' || turn.turnId !== null || turn.items.length > 0) ?? false,
      timeline: new WorkerTimeline({
        workerHandle: info.id, cliId: info.provider, model: info.model, readOnly: info.policy === 'read-only',
        redact: (text) => session.driver?.redactText(text) ?? text,
        now: this.now,
        initial,
        onPatch: (change) => {
          for (const listener of this.timelineListeners) listener(change);
        },
      }),
    };
    this.sessions.set(info.id, session);
    return session;
  }

  private resumable(session: Session): boolean {
    const { status, providerSessionId, handoff } = session.info;
    return !handoff && Boolean(providerSessionId) && !session.driver?.alive && (status === 'suspended' || status === 'failed');
  }

  /**
   * Models the session's driver offers: the live process first, then another live session of the
   * same provider, then the last persisted catalog for that provider so suspended tabs can pick a
   * model before resuming. Codex sessions read theirs from `CodexCatalog` instead.
   */
  models(id: string): CodexModelOption[] {
    const session = this.sessions.get(id);
    if (!session) return [];
    const live = session.driver?.models?.();
    if (live && live.length > 0) return live;
    const provider = session.info.provider;
    for (const other of this.sessions.values()) {
      if (other.info.provider === provider && other.driver?.alive) {
        const offered = other.driver.models?.();
        if (offered && offered.length > 0) return offered;
      }
    }
    return structuredClone(this.providerModels.get(provider) ?? []);
  }

  /**
   * Suspends the native process so a terminal pane can continue the same conversation with the
   * CLI's own resume flags. Only one writer at a time: nothing is sent from here until `reclaim`.
   */
  async handoffToTerminal(id: string): Promise<
    { ok: true; cliId: AgentProvider; args: string[]; cwd: string; notice: string | null } | { ok: false; error: string }
  > {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    const { info } = session;
    if (!info.capabilities.terminalResume) return { ok: false, error: '当前会话驱动不支持在终端中继续' };
    if (info.handoff) return { ok: false, error: '这个会话已经在终端中继续' };
    if (info.swarmId) return { ok: false, error: '这个会话正在协调 Swarm，不能在终端中继续' };
    if (this.orchestratorOf(info)) return { ok: false, error: 'Workstream Orchestrator 会话不能在终端中继续' };
    if (!info.providerSessionId || !session.hasTurns) return { ok: false, error: '请先发送至少一条消息，终端才能接着这个会话' };
    if (info.status === 'starting' || info.status === 'running' || session.driver?.busy || session.requests.size > 0) {
      return { ok: false, error: '请等本轮结束后再在终端中继续' };
    }
    if (info.status === 'closed') return { ok: false, error: '会话已结束' };
    const resumeArgs = terminalResumeArgs(info.provider, info.providerSessionId);
    if (!resumeArgs) return { ok: false, error: '无法生成终端恢复命令' };
    if (info.provider === 'opencode' && info.permission.readOnly) {
      return { ok: false, error: 'OpenCode 没有可验证的终端只读启动参数。为避免恢复后获得写权限，已取消终端交接；当前只读会话保持运行。请继续在此窗口使用，或先明确切换到其他权限。' };
    }
    // The terminal keeps the conversation's own permission; hand-written custom flags still win.
    const permissionLaunch = planTerminalPermissionLaunch({
      agent: info.provider, settings: this.deps.agentPermissions?.() ?? null, state: info.permission,
      platform: this.deps.platform ?? process.platform, isRoot: this.deps.isRoot?.() === true, env: [process.env],
    });
    const args = [...resumeArgs, ...permissionLaunch.args];
    const driver = session.driver;
    session.generation++;
    session.driver = null;
    info.handoff = { ptyId: null, at: this.now() };
    info.status = 'suspended';
    info.error = null;
    if (info.queued.length) info.queuePaused = true;
    session.timeline.setMeta({ alive: false });
    this.sessionsChanged();
    // Wait for the process to be gone before the terminal opens the same conversation.
    await driver?.close();
    return { ok: true, cliId: info.provider, args, cwd: info.cwd, notice: permissionLaunch.notice };
  }

  /** Records the terminal pane that took the conversation, so reclaiming can check it exited. */
  bindHandoff(id: string, ptyId: string): boolean {
    const handoff = this.sessions.get(id)?.info.handoff;
    if (!handoff || handoff.ptyId) return false;
    handoff.ptyId = ptyId;
    this.sessionsChanged();
    return true;
  }

  /** Takes the conversation back once the terminal stopped writing to it; the next message resumes it here. */
  reclaim(id: string, isPtyAlive: (ptyId: string) => boolean): { ok: true } | { ok: false; error: string } {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, error: '会话不存在' };
    const { handoff } = session.info;
    if (!handoff) return { ok: true };
    if (handoff.ptyId && isPtyAlive(handoff.ptyId)) {
      return { ok: false, error: '终端里的会话还在运行：请先退出该 CLI 或关闭终端，再回到这里' };
    }
    session.info.handoff = null;
    session.info.status = 'suspended';
    this.sessionsChanged();
    return { ok: true };
  }

  /**
   * Starts the provider process and opens (or, with `resume`, rejoins) the conversation. A thread
   * that never took a turn cannot be rejoined, so it is replaced by a new one.
   */
  private async connect(session: Session, resume = false, explicitEffort = false): Promise<void> {
    const { info, timeline } = session;
    const rejoin = resume && Boolean(info.providerSessionId) && session.hasTurns;
    info.status = 'starting';
    info.error = null;
    // A new process confirms its own state; the last one's must not stand in during the handshake.
    info.effectivePermission = null;
    if (resume) this.sessionsChanged();
    const generation = ++session.generation;
    try {
      const workstreamId = this.orchestratorOf(info);
      const swarmId = !workstreamId && info.swarmId && this.deps.swarmInstructions ? info.swarmId : null;
      const lobby = !workstreamId && !swarmId && this.lobbyFor(info);
      const developerInstructions = workstreamId
        ? this.deps.workstreamInstructions!(info.id, workstreamId)
        : swarmId
        ? this.deps.swarmInstructions!(info.id, swarmId)
        : lobby
          ? this.deps.swarmLobbyInstructions?.(info.id)
          : undefined;
      const events = this.eventsFor(session, generation);
      session.events = events;
      session.driver = this.deps.launch(info.id, info.cwd, events, {
        policy: info.policy, permission: { ...info.permission }, executionScope: 'direct', provider: info.provider,
        ...(developerInstructions ? { developerInstructions } : {}),
        ...(workstreamId ? { workstreamId } : {}),
        ...(swarmId ? { swarmId } : {}),
        ...(lobby ? { swarmLobby: true } : {}),
        ...(rejoin && info.providerSessionId ? { resumeSessionId: info.providerSessionId } : {}),
      });
      session.launchedPolicy = info.policy;
      session.launchedSwarmMcp = Boolean(swarmId) || lobby;
      session.launchedWorkstreamId = workstreamId;
      info.provider = session.driver.provider;
      info.providerSessionId = await session.driver.open({
        cwd: info.cwd, model: info.model, policy: info.policy, permission: { ...info.permission }, executionScope: 'direct',
        network: info.network,
        ...(rejoin ? { effort: info.effort, restoreSavedEffort: !explicitEffort } : info.effort ? { effort: info.effort } : {}),
        ...(developerInstructions ? { developerInstructions } : {}),
        ...(rejoin && info.providerSessionId ? { resumeSessionId: info.providerSessionId } : {}),
      });
      if (!session.driver.alive) throw new Error(info.error ?? 'The agent closed while starting');
      const offeredModels = session.driver.models?.() ?? [];
      if (offeredModels.length > 0) this.providerModels.set(info.provider, structuredClone(offeredModels));
      // What the provider actually uses, e.g. a default from the person's own config.
      info.model = session.driver.effectiveModel ?? info.model;
      info.effort = session.driver.provider !== 'codex' && session.driver.effectiveEffort !== undefined
        ? session.driver.effectiveEffort
        : (session.driver.effectiveEffort ?? info.effort);
      info.effectivePermission = session.driver.runningPermissionMode?.() ?? null;
      info.status = 'idle';
      timeline.setMeta({ alive: true, providerSessionId: info.providerSessionId });
      void this.syncName(session);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      info.status = 'failed';
      info.error = rejoin ? `无法恢复会话：${reason}` : reason;
      timeline.setMeta({ alive: false });
      await session.driver?.close();
    }
    this.sessionsChanged();
    this.coordinatorSettled(session);
  }

  private workstreamsOn(): boolean {
    return Boolean(this.deps.workstreamInstructions) && this.deps.workstreamsEnabled?.() !== false;
  }

  /** The Workstream this session orchestrates, or null (not an Orchestrator, or Workstreams are off). */
  private orchestratorOf(info: AgentSessionInfo): string | null {
    return this.workstreamsOn() && info.sessionRole === 'orchestrator' && info.workstreamId ? info.workstreamId : null;
  }

  /** D1 ownership for a new session: the given Workstream, else the active / default one while Workstreams are on. */
  private ownerFor(workstreamId: string | undefined): string | null {
    if (workstreamId) return workstreamId;
    return this.workstreamsOn() ? this.deps.defaultWorkstreamId?.() ?? null : null;
  }

  /** Plain conversations (not a Workstream Orchestrator) get the Swarm MCP in lobby mode when enabled. */
  private lobbyFor(info: AgentSessionInfo): boolean {
    return !this.orchestratorOf(info) && info.capabilities.orchestration && Boolean(this.deps.swarmLobbyInstructions) &&
      this.deps.swarmLobby?.(info.id) === true;
  }

  private coordinatorSettled(session: Session): void {
    const idle = session.info.status === 'idle';
    if (idle && (session.info.swarmId || this.orchestratorOf(session.info))) this.deps.onSessionIdle?.(session.info.id);
    if (session.info.swarmId && idle) this.deps.onSwarmCoordinatorIdle?.(session.info.id);
  }

  private eventsFor(session: Session, generation: number): AgentSessionEvents {
    const { info, timeline } = session;
    const current = () => session.generation === generation;
    return {
      onTurnStarted: () => {},
      onTimeline: (turnKey, event) => {
        if (current() && timeline.activeTurn?.dispatchId === turnKey) timeline.apply(event);
      },
      onGoalChanged: (goal) => {
        if (!current()) return;
        info.goal = goal;
        this.notifySessions();
      },
      onPermissionStateChanged: (state) => {
        if (!current()) return;
        info.effectivePermission = structuredClone(state);
        this.notifySessions();
      },
      onAutoReviewDenied: (_turnKey, denial) => {
        if (!current()) return;
        const { event, ...shown } = denial;
        info.autoReviewDenial = { ...shown, id: `ard_${randomUUID().replace(/-/g, '').slice(0, 12)}`, approvable: Boolean(event) };
        session.autoReviewEvent = event;
        this.notifySessions();
      },
      onTurnCompleted: (_turnKey, result) => {
        if (!current()) return;
        this.cancelRequests(session, 'Turn ended');
        if (session.driver?.sessionId && session.driver.sessionId !== info.providerSessionId) {
          info.providerSessionId = session.driver.sessionId;
          timeline.setMeta({ providerSessionId: info.providerSessionId });
        }
        if (session.driver && session.driver.provider !== 'codex' && session.driver.effectiveModel && session.driver.effectiveModel !== info.model) {
          info.model = session.driver.effectiveModel;
          timeline.setMeta({ model: info.model });
        }
        const turnStatus: 'completed' | 'interrupted' | 'failed' = result.stopReason === 'interrupted'
          ? 'interrupted'
          : (result.stopReason === 'completed' && !result.error) ? 'completed' : 'failed';
        timeline.completeTurn({
          turnId: result.turnId, stopReason: result.stopReason, usage: result.usage, error: result.error,
          status: turnStatus,
        });
        info.lastTurnStatus = turnStatus;
        if (info.status === 'running') {
          if (turnStatus === 'failed') {
            // Preserve abnormal provider turn failure instead of folding back to `idle` (P1-07 / N-1).
            info.status = 'failed';
            info.error = result.error ?? `回合未正常完成（${result.stopReason}）`;
          } else {
            info.status = 'idle';
          }
        }
        if (turnStatus !== 'completed' && info.queued.length) info.queuePaused = true;
        this.sessionsChanged();
        if (!this.drainQueue(session)) this.coordinatorSettled(session);
      },
      onRequest: (turnKey, request) => {
        if (!current() || request.signal.aborted) return Promise.resolve(DECLINE);
        const requestId = `req_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
        return new Promise<AgentRuntimeResponse>((resolve) => {
          const onAbort = () => {
            if (!session.requests.has(requestId)) return;
            this.settleRequest(session, requestId, 'expired', 'Request cancelled');
            resolve(DECLINE);
          };
          session.requests.set(requestId, { turnKey, request, resolve, onAbort });
          request.signal.addEventListener('abort', onAbort, { once: true });
          if (request.kind === 'question') {
            info.pendingQuestions.push({ requestId, questions: request.questions ?? [] });
            this.sessionsChanged();
            return;
          }
          timeline.upsertApproval({
            approvalId: requestId, dispatchId: turnKey, method: request.method,
            tool: approvalToolName(request.method),
            input: request.toolInput, reason: request.message ?? null, status: 'pending',
            presentation: approvalPresentation(request),
          });
        });
      },
      onExit: (reason) => {
        if (!current()) return;
        this.cancelRequests(session, reason);
        const expected = Boolean(session.driver?.closing) && !info.error;
        timeline.endActiveTurn(expected ? 'interrupted' : 'failed', reason);
        timeline.setMeta({ alive: false });
        if (info.status !== 'failed') {
          info.status = this.disposing && info.providerSessionId ? 'suspended' : expected ? 'closed' : 'failed';
          if (info.status === 'failed') info.error ??= reason;
        }
        if (info.queued.length) info.queuePaused = true;
        if (this.sessions.has(info.id)) this.sessionsChanged();
      },
    };
  }

  private settleRequest(session: Session, requestId: string, status: 'approved' | 'denied' | 'expired', reason: string | null): void {
    const pending = session.requests.get(requestId);
    if (!pending) return;
    session.requests.delete(requestId);
    if (pending.onAbort) pending.request.signal.removeEventListener('abort', pending.onAbort);
    if (pending.request.kind === 'question') {
      session.info.pendingQuestions = session.info.pendingQuestions.filter((entry) => entry.requestId !== requestId);
      this.sessionsChanged();
      return;
    }
    session.timeline.upsertApproval({
      approvalId: requestId, dispatchId: pending.turnKey, method: pending.request.method,
      tool: approvalToolName(pending.request.method),
      input: pending.request.toolInput, reason: pending.request.message ?? null, status, resolution: reason,
      presentation: approvalPresentation(pending.request),
    });
  }

  private cancelRequests(session: Session, reason: string): void {
    for (const [requestId, pending] of [...session.requests]) {
      this.settleRequest(session, requestId, 'expired', reason);
      pending.resolve(DECLINE);
    }
  }

  private load(): void {
    const own = this.deps.storageFile?.();
    // First start with Workstreams: import the pre-Workstream file read-only (it is never written).
    const legacy = own && !existsSync(own) ? this.deps.legacyStorageFile?.() : undefined;
    const importing = Boolean(legacy && existsSync(legacy));
    const file = importing ? legacy : own;
    if (!file || !existsSync(file)) return;
    let saved: SavedSession[] = [];
    let savedModels: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
        version?: number; sessions?: SavedSession[]; providerModels?: Record<string, unknown>;
      };
      if (parsed.version === 1 && Array.isArray(parsed.sessions)) saved = parsed.sessions;
      if (parsed.version === 1 && parsed.providerModels && typeof parsed.providerModels === 'object' && !Array.isArray(parsed.providerModels)) {
        savedModels = parsed.providerModels;
      }
    } catch (error) {
      console.warn('[agent-sessions] ignoring unreadable saved sessions:', error);
    }
    if (savedModels) {
      for (const [key, list] of Object.entries(savedModels)) {
        const provider = normalizeDriverId(key);
        if (provider !== key || !Array.isArray(list)) continue;
        const valid = list.filter((entry): entry is CodexModelOption => (
          Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry) &&
          typeof (entry as CodexModelOption).id === 'string' &&
          typeof (entry as CodexModelOption).displayName === 'string' &&
          Array.isArray((entry as CodexModelOption).efforts)
        ));
        if (valid.length > 0) this.providerModels.set(provider, valid);
      }
    }
    for (const entry of saved) {
      if (!entry?.id || !AGENT_SESSION_ID.test(entry.id) || !entry.providerSessionId || !entry.timeline) continue;
      const { timeline, ...rest } = entry;
      const role = rest.sessionRole === 'orchestrator' || rest.sessionRole === 'member' || rest.sessionRole === 'standalone'
        ? rest.sessionRole
        // Files from the first W2a build marked only Orchestrators with a workstreamId.
        : typeof rest.workstreamId === 'string' ? 'orchestrator' : null;
      const owner = typeof rest.workstreamId === 'string' ? rest.workstreamId : this.ownerFor(undefined);
      // Sessions saved before multiple drivers carry no provider (or a placeholder): they are Codex.
      const provider = normalizeDriverId(rest.provider);
      const capabilities = driverCapabilities(provider);
      const handoff = rest.handoff && typeof rest.handoff.at === 'number'
        ? { ptyId: typeof rest.handoff.ptyId === 'string' ? rest.handoff.ptyId : null, at: rest.handoff.at }
        : null;
      const session = this.track({
        ...rest, provider, capabilities, handoff, ...sessionPermission(provider, rest),
        network: capabilities.network && rest.network === true,
        swarmId: capabilities.orchestration && typeof rest.swarmId === 'string' && role !== 'orchestrator' ? rest.swarmId : null,
        workstreamId: owner,
        sessionRole: owner ? (role === 'orchestrator' && !capabilities.orchestration ? 'standalone' : role ?? 'standalone') : null,
        status: 'suspended', error: null, pendingQuestions: [], queued: [], queuePaused: false, goal: null,
      }, timeline);
      session.timeline.setMeta({ alive: false });
    }
  }

  private serialize(): string {
    // Workstream Orchestrators are resident: they are always kept, outside the cap on other sessions.
    const saved = [...this.sessions.values()]
      .filter((session) => session.info.providerSessionId)
      .sort((a, b) => b.info.createdAt - a.info.createdAt);
    const plain = saved.filter((session) => session.info.sessionRole !== 'orchestrator').slice(0, MAX_SAVED_SESSIONS);
    const archives = new WeakMap<WorkerTimeline, WorkerTimelineSnapshot>();
    const sessions: SavedSession[] = saved
      .filter((session) => session.info.sessionRole === 'orchestrator' || plain.includes(session))
      .map(({ info, timeline }) => {
        const {
          status: _status, lastTurnStatus: _lastTurnStatus, error: _error, pendingQuestions: _questions, queued: _queued, queuePaused: _paused, goal: _goal,
          capabilities: _capabilities, effectivePermission: _effective, autoReviewDenial: _denial, ...rest
        } = info;
        const cached = this.archives.get(timeline);
        const archive = cached?.seq === timeline.getHeader().seq ? cached : timeline.archive();
        archives.set(timeline, archive);
        return { ...rest, timeline: archive };
      });
    this.archives = archives;
    return JSON.stringify({
      version: 1,
      sessions,
      ...(this.providerModels.size > 0 ? { providerModels: Object.fromEntries(this.providerModels) } : {}),
    });
  }

  private sessionsChanged(): void {
    if (!this.disposing) {
      void this.writer?.write(() => this.serialize()).catch((error) => {
        console.warn('[agent-sessions] failed to save sessions:', error);
      });
    }
    this.notifySessions();
  }

  private notifySessions(): void {
    const sessions = this.list();
    for (const listener of this.sessionListeners) listener(sessions);
  }
}
