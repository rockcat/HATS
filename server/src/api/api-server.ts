import { createServer, IncomingMessage, ServerResponse } from 'http';
import { readFile, writeFile } from 'fs/promises';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { TeamOrchestrator } from '../orchestrator/orchestrator.js';
import { StoredEvent } from '../store/event-store.js';
import { resolveConfig, MCPCatalogueEntry } from '../../../packages/core/src/mcp/mcp-catalogue.js';
import { getCatalogue } from '../../../packages/core/src/mcp/catalogue-store.js';
import { usesSharedGoogleToken } from '../../../packages/core/src/mcp/config.js';
import { SpeechGateway } from '../speech/speech-gateway.js';
import { log } from '../../../packages/core/src/logger.js';
import { KanbanManager } from './kanban-manager.js';
import { MeetingRouter } from './meeting-router.js';
import { SpeechRouter } from './speech-router.js';
import { ServiceStatusRouter, serviceTargets } from './service-status.js';
import { ProjectManager, AgentStatus } from './project-manager.js';
import { AgentRouter } from './agent-router.js';
import { AgentTransferRouter } from './agent-transfer-router.js';
import { handleCLICommand } from './cli-handler.js';
import { buildAgentStatuses, readBody, readBodyBuffer } from './api-utils.js';
import { HumanRequestStore } from './human-request-store.js';
import { checkEscalation } from './similar-request.js';
import { EmailAllowlistStore } from './email-allowlist-store.js';
import { EmailAllowlistRouter } from './email-allowlist-router.js';
import { MCPCatalogueRouter } from './mcp-catalogue-router.js';
import { handleOrchestratorEvent, bufferAgentFeedEvent } from './event-handler.js';
import { executeProjectSwitch } from './project-switcher.js';
import { rememberStartupProject, StartupProjectRouter } from './startup-project-router.js';
import { ProjectServerClient } from '../../../packages/clients/src/project-server-client.js';
import { AgentDefinitionStore } from './agent-store.js';
import { ScheduledActionStore } from './scheduled-action-store.js';
import { GoogleTokenStore } from './google-token-store.js';
import { AgentGoogleTokenStore } from './agent-google-token-store.js';
import { GOOGLE_FRESH_FOR_MS, GOOGLE_REFRESH_MS, refreshTeamGoogleServers } from './google-agent-refresh.js';
import { GoogleOAuthRouter, GOOGLE_PERSONAL_MCPS } from './google-oauth-router.js';
import { runtimeDir } from '../../../packages/core/src/runtime-dir.js';
import { UserStore } from '../../../packages/auth/src/user-store.js';
import { AuthRouter } from '../../../packages/auth/src/auth-router.js';
import { UserManagementRouter } from '../../../packages/auth/src/user-management-router.js';
import {
  localAuthenticator, rememberSession, remoteAuthenticator, sessionOf, type Authenticator,
} from '../../../packages/auth/src/authenticator.js';
import { forwardRequest, forwardToAuthService, isSharedAuthRoute } from '../../../packages/auth/src/auth-proxy.js';
import { importRefusal, ProjectTransferRouter, transferDepsFrom } from './project-transfer-router.js';
import { EmbodimentRouter } from '../embodiment/embodiment-router.js';
import { DeviceToolBridge } from '../device/device-tool-bridge.js';
import { canonicalModel, configFromEnv } from '../people/embedder.js';
import { keepDeviceImage } from '../device/image-store.js';
import { repeatFromRequest, type Repeat } from './agenda-store.js';
import { cronError } from '../../../packages/core/src/schedule/cron.js';
import { projectLocked, switchRefusal } from '../project/project-lock.js';
import { handleVisitRoutes } from './visit-router.js';
import { handleDocsRoutes } from './docs-router.js';
import type { VisitCoordinator } from '../visits/visit-coordinator.js';
import { forwardAsset, upstreamFor } from './static-assets.js';

const __dirname  = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', '..', '..', 'apps', 'web');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css',
  '.js':   'application/javascript',
  '.ico':  'image/x-icon',
  '.png':  'image/png',
  '.svg':  'image/svg+xml',
  '.glb':  'model/gltf-binary',
  '.vrm':  'model/gltf-binary',
  '.json': 'application/json',
};

// 1 day for immutable binary assets; 1 hour for mutable web source files
const AVATAR_CACHE  = { 'Cache-Control': 'public, max-age=86400' };
// The dashboard itself: revalidated on every load (a cheap 304 when nothing
// changed). max-age=3600 kept a browser on the old scripts for an hour after
// a rebuild, so a fixed bug looked unfixed.
const STATIC_CACHE  = { 'Cache-Control': 'no-cache' };

const AVATARS_DIR     = runtimeDir('avatars');
const BACKGROUNDS_DIR = runtimeDir('avatars', 'backgrounds');
const NM_DIR          = path.join(process.cwd(), 'node_modules');

/** A validator that changes whenever the file does. */
export const etagOf = (stat: { size: number; mtimeMs: number }): string =>
  `"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;

function serveFile(filePath: string, dir: string, res: ServerResponse, defaultMime = 'application/octet-stream', extra?: Record<string, string>, req?: IncomingMessage, onMissing?: () => void): void {
  if (!filePath.startsWith(dir)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.stat(filePath, (statErr, stat) => {
    if (statErr || !stat.isFile()) {
      if (onMissing) { onMissing(); return; }
      res.writeHead(404); res.end('Not found'); return;
    }
    const etag = etagOf(stat);
    if (req && req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, ...extra }); res.end(); return; }
    fs.readFile(filePath, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] ?? defaultMime, ETag: etag, ...extra });
      res.end(data);
    });
  });
}

export type ProjectLoader = (projectDir: string, kanbanFile: string, stateFile: string) => Promise<TeamOrchestrator>;

export interface APIServerConfig {
  port?:            number;
  kanbanPath?:      string;
  requestsPath?:    string;
  allowlistPath?:   string;
  mcpEnabledPath?:  string;
  meetingsPath?:    string;
  envPath?:         string;
  projectId?:       string;
  projectDir?:      string;
  projectsRoot?:    string;
  projectLoader?:   ProjectLoader;
  agentStore?:      AgentDefinitionStore;
  actionStore?:     ScheduledActionStore;
  googleTokensPath?: string;
  userStore?:       UserStore;
  /** Human-readable project name shown by the Embodiment API. */
  projectName?:     string;
  /** Where the loaded project definition came from. */
  projectSource?:   'project-server' | 'local';
  /** Speech Service base URL. Absent means agents simply do not speak. */
  speechServiceUrl?: string;
  /** Agent Library / Project Server URLs; null when standalone. Shown in the header. */
  agentLibraryUrl?:  string | null;
  projectServerUrl?: string | null;
  /** The shared auth service, so one sign-in works on every runner; null for this runner's own users. */
  authServiceUrl?:   string | null;
  /** Lists every runner and starts new ones; the dashboard reaches it through /api/runners. */
  runnerManagerUrl?: string | null;
}

export class APIServer {
  private server;
  private wss: WebSocketServer;
  private orchestrator: TeamOrchestrator;
  private port: number;
  private mcpEnabledPath: string;
  private envPath: string;
  private projectId: string;
  private projectDir: string | null;
  private projectsRoot: string | null;
  private projectLoader: ProjectLoader | null;
  /** Fetches /nm/, /avatars/ and /backgrounds/ files the runner lacks. */
  private agentLibraryUrl: string | null;
  private agentStore: AgentDefinitionStore | null;
  private actionStore: ScheduledActionStore | null;
  private projectSwitchCallback: ((orchestrator: TeamOrchestrator) => void) | null = null;
  private enabledMCPIds: Set<string> = new Set();
  private meetingsPath: string | null;
  private meetingScheduler: ReturnType<typeof setInterval> | null = null;
  private sseClients: ServerResponse[] = [];
  private agentActivity = new Map<string, { activity: string; talkingTo?: string }>();
  private talkingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private agentTicketMap = new Map<string, string>();
  private humanRequestStore: HumanRequestStore;
  private emailAllowlistStore: EmailAllowlistStore;
  private emailAllowlistRouter: EmailAllowlistRouter;
  private projectTransferRouter: ProjectTransferRouter;
  private startupProjectRouter: StartupProjectRouter;
  private startupProjectServer: ProjectServerClient | null;
  private agentFeeds = new Map<string, StoredEvent[]>();
  private readonly FEED_LIMIT = 200;
  private nudgeScheduler: ReturnType<typeof setInterval> | null = null;
  private sseHeartbeat: ReturnType<typeof setInterval> | null = null;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribeEvents: (() => void) | null = null;
  // Voice is stored by name; the Speech Service resolves it to a running model.
  private speechInterest = new Map<WebSocket, { agentName: string; voiceName?: string; speakerName?: string }>();
  private speech: SpeechGateway;
  private pendingHumanTurns = new Map<string, (input: string | null) => void>();
  private pendingTurnAcks = new Map<string, () => void>();

  // Service objects
  private kanbanManager: KanbanManager;
  private meetingRouter: MeetingRouter;
  private speechRouter: SpeechRouter;
  private serviceStatusRouter: ServiceStatusRouter;
  private docsUrls: { projectServerUrl: string | null; agentLibraryUrl: string | null };
  private projectManager: ProjectManager;
  private agentRouter: AgentRouter;
  private agentTransferRouter: AgentTransferRouter;
  private mcpCatalogueRouter: MCPCatalogueRouter;
  private googleTokenStore:      GoogleTokenStore;
  private agentGoogleTokenStore: AgentGoogleTokenStore;
  private googleOAuthRouter:     GoogleOAuthRouter;
  private userStore: UserStore;
  private authRouter: AuthRouter;
  private userManagementRouter: UserManagementRouter;
  private authServiceUrl: string | null;
  private runnerManagerUrl: string | null;
  private authenticator: Authenticator;
  private embodimentRouter: EmbodimentRouter;
  private deviceTools: DeviceToolBridge;
  private projectName: string;
  private projectSource: 'project-server' | 'local';
  private googleRefreshTimer: ReturnType<typeof setInterval> | null = null;

  /** The project open now, which a runner that is not locked can change. */
  get currentProjectId(): string { return this.projectId; }
  /** The team running now, which a project switch replaces. */
  get teamOrchestrator(): TeamOrchestrator { return this.orchestrator; }

  constructor(orchestrator: TeamOrchestrator, config: APIServerConfig = {}) {
    this.orchestrator  = orchestrator;
    this.port          = config.port ?? 3001;
    this.mcpEnabledPath = config.mcpEnabledPath ?? './mcp-enabled.json';
    this.meetingsPath   = config.meetingsPath ?? null;
    this.envPath        = config.envPath ?? './.env';
    this.projectId      = config.projectId ?? 'default';
    this.projectDir     = config.projectDir ?? null;
    this.agentLibraryUrl = config.agentLibraryUrl ?? null;
    this.projectsRoot   = config.projectsRoot ?? null;
    this.projectLoader  = config.projectLoader ?? null;
    this.agentStore     = config.agentStore  ?? null;
    this.actionStore    = config.actionStore ?? null;
    this.projectName    = config.projectName ?? config.projectId ?? 'default';
    this.projectSource  = config.projectSource ?? 'local';
    this.speech = new SpeechGateway(config.speechServiceUrl ?? process.env['SPEECH_SERVICE_URL'] ?? 'http://localhost:3050');
    this.humanRequestStore   = new HumanRequestStore(config.requestsPath ?? null);
    this.emailAllowlistStore = new EmailAllowlistStore(config.allowlistPath ?? null);

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.kanbanManager = new KanbanManager(config.kanbanPath ?? null, {
      getOrchestrator:  () => self.orchestrator,
      agentTicketMap:   self.agentTicketMap,
      agentActivity:    self.agentActivity,
      resolveAgentName: (n) => self.resolveAgentName(n),
      agentIdForName:   (n) => self.orchestrator.agentIdForName(n) ?? n,
      sseBroadcast: (d) => self.sseBroadcast(d),
      // The orchestrator owns the board, because it owns the project. Read
      // through a getter rather than captured, so switching project swaps
      // the board underneath without anything having to be rebuilt.
      getKanbanStore: () => self.orchestrator.kanbanStore(),
      json: (r, s, b) => self.json(r, s, b),
      readBody,
    });
    this.meetingRouter = new MeetingRouter({
      getOrchestrator: () => self.orchestrator,
      pendingHumanTurns: self.pendingHumanTurns,
      pendingTurnAcks:   self.pendingTurnAcks,
      sseBroadcast: (d) => self.sseBroadcast(d),
      json: (r, s, b) => self.json(r, s, b),
      readBody,
      resolveAgentName: (n) => self.resolveAgentName(n),
    });
    this.speechRouter = new SpeechRouter({
      speech:         self.speech,
      json: (r, s, b) => self.json(r, s, b),
      readBody,
      readBodyBuffer,
    });
    this.projectTransferRouter = new ProjectTransferRouter({
      getTransfer: () => transferDepsFrom({
        projectServerUrl: config.projectServerUrl ?? null,
        agentLibraryUrl:  config.agentLibraryUrl ?? null,
        projectsRoot:     self.projectsRoot,
        agentStore:       self.agentStore,
        actionStore:      self.actionStore,
        ...(self.runnerManagerUrl !== null && { runnerPerProject: { currentProjectId: self.projectId } }),
      }),
      importRefusal:    () => importRefusal(self.runnerManagerUrl !== null, projectLocked()),
      getProjectId:     () => self.projectId,
      saveCurrentState: () => self.saveCurrentState(),
      reloadAgents:     async () => { await self.agentStore?.load(); },
      isAdmin:          (req) => sessionOf(req)?.role === 'admin',
      json: (r, s, b) => self.json(r, s, b),
      readBodyBuffer,
    });
    this.startupProjectServer = config.projectServerUrl ? new ProjectServerClient(config.projectServerUrl) : null;
    this.startupProjectRouter = new StartupProjectRouter({
      projectServer:    self.startupProjectServer,
      projectsRoot:     () => self.projectsRoot,
      currentProjectId: () => self.projectId,
      locked:           () => projectLocked(),
      // In a container Docker starts a runner that exits again; the SIGTERM
      // handler saves first. Anywhere else nothing would start it.
      restart: process.env['HATS_HEADLESS'] === '1' && fs.existsSync('/.dockerenv')
        ? () => { process.kill(process.pid, 'SIGTERM'); }
        : null,
      isAdmin:  (req) => sessionOf(req)?.role === 'admin',
      json:     (r, s, b) => self.json(r, s, b),
      readBody,
    });
    this.docsUrls = { projectServerUrl: config.projectServerUrl ?? null, agentLibraryUrl: config.agentLibraryUrl ?? null };
    this.serviceStatusRouter = new ServiceStatusRouter({
      targets: () => serviceTargets({
        agentLibraryUrl:  config.agentLibraryUrl ?? null,
        projectServerUrl: config.projectServerUrl ?? null,
        speechServiceUrl: self.speech.serviceUrl,
      }, () => self.speech.refresh(), process.env),
      json: (r, s, b) => self.json(r, s, b),
    });
    this.projectManager = new ProjectManager({
      getOrchestrator:  () => self.orchestrator,
      getProjectDir:    () => self.projectDir,
      setProjectDir:    (d) => { self.projectDir = d; },
      getProjectId:     () => self.projectId,
      setProjectId:     (id) => { self.projectId = id; },
      getProjectsRoot:  () => self.projectsRoot,
      getEnvPath:       () => self.envPath,
      isAdmin:          (req) => sessionOf(req)?.role === 'admin',
      switchProject:    (id) => self.switchProject(id),
      // Only a runner with a runner manager has others to collide with.
      switchRefusal:    () => switchRefusal(self.runnerManagerUrl !== null),
      buildAgentStatuses: () => self.buildAgentStatuses(),
      readTickets:      () => self.kanbanManager.readTickets(),
      saveCurrentState: () => self.saveCurrentState(),
      avatarsDir:       AVATARS_DIR,
      backgroundsDir:   BACKGROUNDS_DIR,
      sseBroadcast: (d) => self.sseBroadcast(d),
      json: (r, s, b) => self.json(r, s, b),
      readBody,
      readBodyBuffer,
    });
    this.agentRouter = new AgentRouter({
      getOrchestrator:    () => self.orchestrator,
      agentFeeds:         self.agentFeeds,
      humanRequestStore:  self.humanRequestStore,
      agentTicketMap:     self.agentTicketMap,
      agentActivity:      self.agentActivity,
      talkingTimers:      self.talkingTimers,
      getProjectDir:      () => self.projectDir,
      getKanbanPath:      () => self.kanbanManager.kanbanPath,
      readKanban:         () => self.kanbanManager.readKanban(),
      writeKanban:        (b) => self.kanbanManager.writeKanban(b),
      buildAgentStatuses: () => self.buildAgentStatuses(),
      buildRequestsList:  () => self.buildRequestsList(),
      updateKanbanColumn: (id, col) => self.kanbanManager.updateKanbanColumn(id, col),
      saveCurrentState:   () => self.saveCurrentState(),
      resolveAgentName:   (n) => self.resolveAgentName(n),
      resolveMCPConfig:   (id, entry) => self.resolveMCPConfig(id, entry),
      saveMCPEnabled:     () => self.saveMCPEnabled(),
      enabledMCPIds:      self.enabledMCPIds,
      getAgentStore:      () => self.agentStore,
      getActionStore:     () => self.actionStore,
      sseBroadcast: (d) => self.sseBroadcast(d),
      json: (r, s, b) => self.json(r, s, b),
      readBody,
      avatarsDir: AVATARS_DIR,
    });
    this.agentTransferRouter = new AgentTransferRouter({
      getOrchestrator:  () => self.orchestrator,
      getAgentStore:    () => self.agentStore,
      getActionStore:   () => self.actionStore,
      dataRoot:         runtimeDir(),
      resolveAgentName: (n) => self.resolveAgentName(n),
      isAdmin:          (req) => sessionOf(req)?.role === 'admin',
      agentsChanged:    () => {
        self.sseBroadcast({ type: 'agent_update', agents: self.buildAgentStatuses() });
        self.saveCurrentState().catch(() => {});
      },
      json: (r, s, b) => self.json(r, s, b),
      readBody,
      readBodyBuffer,
    });
    this.mcpCatalogueRouter = new MCPCatalogueRouter({
      json:         (r, s, b) => self.json(r, s, b),
      readBody,
      sseBroadcast: (d) => self.sseBroadcast(d),
    });
    this.emailAllowlistRouter = new EmailAllowlistRouter({
      store:        self.emailAllowlistStore,
      sseBroadcast: (d) => self.sseBroadcast(d),
      json:         (r, s, b) => self.json(r, s, b),
      readBody,
      onStatusChange: (entry) => {
        const verb = entry.status === 'approved' ? 'approved' : 'rejected';
        const detail = entry.status === 'approved'
          ? `You may now send emails to ${entry.email}.`
          : `Do not contact ${entry.email}.`;
        self.orchestrator.humanMessage(
          entry.requestedBy,
          `Your email permission request for ${entry.email} has been ${verb}. ${detail}`,
        ).catch(() => {});
      },
    });

    // Delivery goes out over the embodiment event stream, which the router
    // owns — so the bridge is given a late binding to it rather than the
    // router being constructed first.
    this.deviceTools = new DeviceToolBridge({
      // Half of the capability exchange. Without naming the model the runner
      // stores people in, every device was told to embed nowhere — which is
      // to say face recognition was switched off on the device side no
      // matter what the device could do.
      runner: () => ({
        faceEmbedding: canonicalModel(configFromEnv()),
        canEmbed: self.orchestrator.canEmbedFaces(),
      }),
      deliver: (deviceId, request) => {
        self.embodimentRouter.publish({ type: 'device_request', deviceId, ...request });
        return true;
      },
      // A photo lives for one turn unless it is written down. Kept in the
      // project so the agent can refer back to it with the file tools it
      // already has, rather than in a store only the camera knows about.
      keepImage: (tool, image) =>
        keepDeviceImage(self.orchestrator.getProjectDir(), tool, image),
    });
    this.orchestrator.setDeviceTools(this.deviceTools);
    // Loading a face model takes a moment and most runners have none, so this
    // settles in the background; until it does, only devices that embed for
    // themselves can be recognised.
    void this.orchestrator.prepareFaceEmbedder();

    this.embodimentRouter = new EmbodimentRouter({
      getOrchestrator:   () => self.orchestrator,
      getProjectContext: () => ({
        id:        self.projectId,
        name:      self.projectName,
        goal:      self.orchestrator.getProjectGoal() ?? '',
        humanName: self.orchestrator.getHumanName(),
        source:    self.projectSource,
      }),
      activityFor:    (agentId) => self.agentActivity.get(agentId),
      speech:         self.speech,
      avatarsDir:     AVATARS_DIR,
      backgroundsDir: BACKGROUNDS_DIR,
      version:        '1.0.0',
      devices:        self.deviceTools,
    });

    const tokensPath = config.googleTokensPath ?? runtimeDir('data', 'google-tokens.json');
    this.googleTokenStore      = new GoogleTokenStore(tokensPath);
    this.agentGoogleTokenStore = new AgentGoogleTokenStore(runtimeDir('data', 'google-agent-tokens'));
    this.googleOAuthRouter     = new GoogleOAuthRouter(this.googleTokenStore, this.port);
    this.googleOAuthRouter.setAgentTokenStore(this.agentGoogleTokenStore);
    this.googleOAuthRouter.onAuthenticated(async () => {
      await this.reconnectGoogleMCPs();
      this.sseBroadcast({ type: 'google_auth_status', authenticated: true });
    });
    this.googleOAuthRouter.onAgentAuthenticated(async (agentName, accessToken, refreshToken, expiresIn, email) => {
      await this.agentGoogleTokenStore.saveTokens(agentName, accessToken, refreshToken, expiresIn, email);
      await this._applyAgentGoogleToken(agentName, accessToken);
    });

    this.userStore            = config.userStore ?? new UserStore(runtimeDir('data', 'users.json'));
    this.authRouter           = new AuthRouter(this.userStore, this.port);
    this.userManagementRouter = new UserManagementRouter(this.userStore);
    this.authServiceUrl       = config.authServiceUrl ?? null;
    this.runnerManagerUrl     = config.runnerManagerUrl ?? null;
    this.authenticator        = this.authServiceUrl
      ? remoteAuthenticator(this.authServiceUrl)
      : localAuthenticator(this.userStore);

    this.server = createServer((req, res) => {
      this.handleRequest(req, res).catch((err) => {
        log.error('[API] Request error:', err);
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: (err as Error).message ?? 'Internal error' }));
        }
      });
    });
    this.wss = new WebSocketServer({ server: this.server });
    this.wss.on('connection', (ws) => this.handleWsConnection(ws));
  }

  onProjectSwitch(cb: (orchestrator: TeamOrchestrator) => void): void {
    this.projectSwitchCallback = cb;
  }

  /** Take an agent off the team, as the dashboard's remove does. */
  retireAgent(name: string): Promise<void> { return this.agentRouter.retireAgent(name); }

  /** Tell the dashboard the team changed underneath it, and save it. */
  teamChanged(): void { this.agentRouter.teamChanged(); }

  /** Show team news, such as a member joining, on the dashboard. */
  teamNews(news: string[]): void { this.sseBroadcast({ type: 'team_news', news }); }

  /** The open project's visit coordinator, as the runner keeps it. */
  private visitsFor: () => VisitCoordinator | null = () => null;
  useVisits(current: () => VisitCoordinator | null): void { this.visitsFor = current; }

  /** The board changed underneath the dashboard, as when a visit adds a ticket. */
  async boardChanged(): Promise<void> {
    await this.kanbanManager.broadcast();
  }

  /** Act on what agents' board tools change: show it, and hand reassigned work over. */
  private followBoard(orchestrator: TeamOrchestrator): void {
    orchestrator.onKanbanChange((change) => { this.kanbanManager.agentChanged(change).catch(() => {}); });
  }

  async start(): Promise<void> {
    this.speech.start().catch((err: Error) => log.warn('[API] Speech Service probe failed:', err.message));

    if (this.projectDir) {
      await this.projectManager.ensureProjectFolders(this.projectDir);
      this.orchestrator.setProjectDir(this.projectDir);
      const goal = await this.projectManager.getProjectGoal();
      if (goal) this.orchestrator.setProjectGoal(goal);
      const humanName = await this.projectManager.getProjectMeta('humanName');
      if (humanName) this.orchestrator.setHumanName(humanName);
    }

    const telemetryPath = this.projectDir
      ? path.join(this.projectDir, 'telemetry.jsonl')
      : runtimeDir('data', 'telemetry.jsonl');
    await this.projectManager.initTelemetryStore(telemetryPath);

    this.unsubscribeEvents = this.orchestrator.onEvent((ev) => {
      this.handleOrchestratorEvent(ev);
      this.wsBroadcast(ev);
    });
    this.followBoard(this.orchestrator);

    this.orchestrator.setHumanMeetingTurnHandler(async (meetingId, _turns, topic) => {
      this.sseBroadcast({ type: 'meeting_human_turn', meetingId, topic });
      return new Promise<string | null>((resolve) => {
        this.pendingHumanTurns.set(meetingId, resolve);
        setTimeout(() => { if (this.pendingHumanTurns.delete(meetingId)) resolve(null); }, 30 * 60 * 1000);
      });
    });

    this.orchestrator.setMeetingTurnPacer(async (meetingId: string, _participant: string) => {
      return new Promise<void>((resolve) => {
        this.pendingTurnAcks.set(meetingId, resolve);
        setTimeout(() => { if (this.pendingTurnAcks.delete(meetingId)) resolve(); }, 3 * 60 * 1000);
      });
    });

    await this.humanRequestStore.load();
    await this.emailAllowlistStore.load();
    this.orchestrator.setEmailAllowlistStore(this.emailAllowlistStore);
    this.orchestrator.setEscalationCheck((agent, message) => checkEscalation(this.humanRequestStore, agent, message));
    this.orchestrator.setTicketCommentHandler(
      (agentName, text) => this.kanbanManager.addComment(
        this.agentTicketMap.get(this.orchestrator.agentIdForName(agentName) ?? agentName) ?? '',
        agentName,
        text,
      ),
      (agentName) => this.agentTicketMap.get(this.orchestrator.agentIdForName(agentName) ?? agentName),
      (agentName) => this.agentTicketMap.delete(this.orchestrator.agentIdForName(agentName) ?? agentName),
    );
    await this.googleTokenStore.load();
    await this.googleTokenStore.syncToEnv(GOOGLE_FRESH_FOR_MS);
    await this.agentGoogleTokenStore.loadAll();
    // Agents start on the token saved last time, which has usually run out.
    this.refreshAgentGoogleTokens().catch((err: Error) => log.warn('[GoogleAuth] Refresh at start failed:', err.message));
    this.googleRefreshTimer = setInterval(async () => {
      const ok = await this.googleTokenStore.syncToEnv(GOOGLE_FRESH_FOR_MS);
      if (ok) await this.reconnectGoogleMCPs();
      await this.refreshAgentGoogleTokens();
    }, GOOGLE_REFRESH_MS);
    this.loadMCPEnabled().catch(() => {});
    if (this.meetingsPath) this.orchestrator.initMeetingStore(this.meetingsPath).catch(() => {});

    this.meetingScheduler = setInterval(() => this.meetingRouter.launchDueMeetings().catch(() => {}), 60_000);

    if (this.projectDir) this.projectManager.assignDefaultVisuals().catch(() => {});
    if (this.kanbanManager.kanbanPath) this.kanbanManager.dispatchUnstartedTickets().catch(() => {});

    this.nudgeScheduler = setInterval(() => this.kanbanManager.nudgeStaleTickets().catch(() => {}), 30 * 60 * 1000);
    // An SSE comment line every 25s keeps quiet streams from being closed as
    // idle by proxies; EventSource ignores it.
    this.sseHeartbeat = setInterval(() => this.sseWrite(': ping\n\n'), 25_000);

    this.server.listen(this.port, () => {
      log.info(`[API] UI         http://localhost:${this.port}`);
      log.info(`[API] REST       http://localhost:${this.port}/api`);
      log.info(`[API] WS         ws://localhost:${this.port}/ws`);
      log.info(`[API] Embodiment http://localhost:${this.port}/api/embodiment/v1  (spec: /api/embodiment/v1/openapi.yaml)`);
      if (this.speech.isAvailable()) {
        const voices = this.speech.getVoices();
        if (voices.length > 0)
          log.info(`[API] Speech TTS — ${voices.length} voice(s): ${voices.map(v => v.name).join(', ')}`);
        else
          log.info(`[API] Speech TTS enabled (model: ${process.env['PIPER_MODEL'] ?? 'server'})`);
      }
    });
  }

  stop(): void {
    this.unsubscribeEvents?.();
    if (this.meetingScheduler)    { clearInterval(this.meetingScheduler);    this.meetingScheduler    = null; }
    if (this.nudgeScheduler)      { clearInterval(this.nudgeScheduler);      this.nudgeScheduler      = null; }
    if (this.sseHeartbeat)        { clearInterval(this.sseHeartbeat);        this.sseHeartbeat        = null; }
    if (this.googleRefreshTimer)  { clearInterval(this.googleRefreshTimer);  this.googleRefreshTimer  = null; }
    this.orchestrator.stopAgendaRunner();
    this.embodimentRouter.close();
    this.speech.stop();
    this.wss.close();
    this.server.close();
  }

  async shutdown(): Promise<void> {
    this.stop();
    await this.saveCurrentState();
  }

  // ── WebSocket ──────────────────────────────────────────────────────────────

  private handleWsConnection(ws: WebSocket): void {
    const snapshot = { agents: this.buildAgentStatuses(), tasks: this.orchestrator.listTasks(), meetings: this.orchestrator.listMeetings() };
    ws.send(JSON.stringify({ type: 'snapshot', data: snapshot }));
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; name?: string; voice?: string; speakerName?: string };
        if (msg.type === 'set_speech_agent') {
          if (msg.name) {
            this.speechInterest.set(ws, {
                agentName: msg.name,
                ...(msg.voice && { voiceName: msg.voice }),
                ...(msg.speakerName && { speakerName: msg.speakerName }),
              });
          } else {
            this.speechInterest.delete(ws);
          }
        }
      } catch { /* ignore malformed */ }
    });
    ws.on('close', () => this.speechInterest.delete(ws));
    ws.on('error', () => {});
  }

  private wsBroadcast(event: StoredEvent): void {
    const msg = JSON.stringify({ type: 'event', data: event });
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(msg);
    }
  }

  // ── SSE ───────────────────────────────────────────────────────────────────

  private async sseInit(res: ServerResponse): Promise<void> {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'Access-Control-Allow-Origin': '*' });
    const agents   = this.buildAgentStatuses();
    const tickets  = this.kanbanManager.kanbanPath ? await this.kanbanManager.readTickets() : [];
    const meta     = await this.projectManager.readProjectMeta();
    const project  = { id: this.projectId, dir: this.projectDir, goal: meta['goal'] ?? '', humanName: meta['humanName'] ?? 'Human' };
    const requests  = this.buildRequestsList();
    const allowlist = this.emailAllowlistStore.list();
    res.write(`data: ${JSON.stringify({ type: 'init', agents, tickets, project, requests, allowlist })}\n\n`);
    this.sseClients.push(res);
  }

  private sseBroadcast(data: object): void {
    this.sseWrite(`data: ${JSON.stringify(data)}\n\n`);
  }

  private sseWrite(msg: string): void {
    for (let i = this.sseClients.length - 1; i >= 0; i--) {
      try { this.sseClients[i].write(msg); }
      catch { this.sseClients.splice(i, 1); }
    }
  }

  // ── Orchestrator events ───────────────────────────────────────────────────

  private agentIdForName(name: string): string {
    return this.orchestrator.agentIdForName(name) ?? name;
  }

  private scheduleAutosave(): void {
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => {
      this.autosaveTimer = null;
      this.saveCurrentState().catch(() => {});
    }, 3000);
  }

  private handleOrchestratorEvent(ev: StoredEvent): void {
    if (ev.type === 'agent_response') this.scheduleAutosave();
    if (ev.type === 'needs_unmet') {
      const { agent, missing } = ev as unknown as { agent: string; missing: string[] };
      this.teamNews([`${agent} needs ${missing.join(', ')}, which this team does not have working. `
        + 'Add it to the team in the Project Designer, or check why it did not start.']);
    }
    handleOrchestratorEvent(ev, {
      agentActivity:        this.agentActivity,
      talkingTimers:        this.talkingTimers,
      pendingHumanTurns:    this.pendingHumanTurns,
      pendingTurnAcks:      this.pendingTurnAcks,
      humanRequestStore:    this.humanRequestStore,
      emailAllowlistStore:  this.emailAllowlistStore,
      agentTicketMap:       this.agentTicketMap,
      kanban:               this.kanbanManager,
      getOrchestrator:      () => this.orchestrator,
      agentIdForName:       (n) => this.agentIdForName(n),
      speechInterest:       this.speechInterest,
      speech:               this.speech,
      sseBroadcast:         (d) => this.sseBroadcast(d),
      buildAgentStatuses:   () => this.buildAgentStatuses(),
    });
    bufferAgentFeedEvent(ev, this.agentFeeds, this.FEED_LIMIT, (d) => this.sseBroadcast(d), (n) => this.agentIdForName(n));
    // Mirror onto the public stream. Runs last so activity labels set above are
    // already in place when the embodiment event is built.
    this.embodimentRouter.publishOrchestratorEvent(ev);
  }

  private buildRequestsList() { return this.humanRequestStore.list(); }
  private buildAgentStatuses(): AgentStatus[]  { return buildAgentStatuses(this.orchestrator, this.agentActivity); }

  // ── HTTP routing ──────────────────────────────────────────────────────────

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, PUT, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const url      = new URL(req.url ?? '/', `http://localhost:${this.port}`);
    const pathname = url.pathname;
    const method   = req.method ?? 'GET';

    // ── Auth check — all /api/* and /events require a valid session or API key.
    // Public exceptions: login, and the mobile pairing confirmation endpoint.
    // The Embodiment API sits under /api/, so it is authenticated too: external
    // clients present a static API key via X-API-Key.
    const isPublic = (pathname === '/api/auth/login' && method === 'POST')
                  || (pathname.startsWith('/api/auth/pair/') && method === 'GET');
    if (!isPublic && (pathname.startsWith('/api/') || pathname === '/events')) {
      const session = await this.authenticator.authenticate(req);
      if (!session) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not authenticated' }));
        return;
      }
      rememberSession(req, session);
    }

    // Sharing sign-in: users, sessions and pairing are the auth service's.
    if (this.authServiceUrl && isSharedAuthRoute(pathname)) {
      await forwardToAuthService(this.authServiceUrl, req, res, this.port);
      return;
    }

    // The project switcher: every runner, and launching one. Same origin, so
    // the sign-in cookie goes along and the manager can check who is asking.
    if (pathname === '/api/runners' || pathname.startsWith('/api/runners/')) {
      if (!this.runnerManagerUrl) { this.json(res, 404, { error: 'This runner has no runner manager.' }); return; }
      const target = `${this.runnerManagerUrl.replace(/\/$/, '')}/api/v1${pathname.slice(4)}${url.search}`;
      await forwardRequest(target, req, res, this.port, 'The runner manager');
      return;
    }

    // The Embodiment API is the public contract — matched before any dashboard
    // route so an internal refactor can never shadow it.
    if (await this.embodimentRouter.handleRoutes(pathname, method, req, res)) return;

    if (pathname === '/events' && method === 'GET') {
      await this.sseInit(res);
      req.on('close', () => { const i = this.sseClients.indexOf(res); if (i >= 0) this.sseClients.splice(i, 1); });
      return;
    }

    if (method !== 'GET' && method !== 'POST' && method !== 'PATCH' && method !== 'DELETE' && method !== 'PUT') {
      this.json(res, 405, { error: 'Method not allowed' }); return;
    }

    if (pathname === '/api/cli' && method === 'POST') {
      const body = await readBody(req);
      const { line, threadId } = JSON.parse(body) as { line: string; threadId?: string };
      const output = await handleCLICommand(line?.trim() ?? '', {
        orchestrator: this.orchestrator,
        agentTicketMap: this.agentTicketMap,
        updateKanbanColumn: (id, col) => this.kanbanManager.updateKanbanColumn(id, col),
        dispatchUnstartedTickets: () => this.kanbanManager.dispatchUnstartedTickets(),
        resolveAgentName: (n) => this.resolveAgentName(n),
        threadId,
      });
      this.json(res, 200, { output });
      return;
    }

    if (await this.authRouter.handleRoutes(pathname, method, req, res))               return;
    if (await this.userManagementRouter.handleRoutes(pathname, method, req, res))     return;
    if (await handleVisitRoutes({
      visits: () => this.visitsFor(),
      isAdmin: (r) => sessionOf(r)?.role === 'admin',
      json: (r, s, b) => this.json(r, s, b),
      readBody,
    }, pathname, method, req, res)) return;
    if (await this.kanbanManager.handleRoutes(pathname, method, url, req, res))       return;
    if (await this.meetingRouter.handleRoutes(pathname, method, req, res))            return;
    if (await this.speechRouter.handleRoutes(pathname, method, req, res))             return;
    if (await this.serviceStatusRouter.handleRoutes(pathname, method, req, res))      return;
    if (await handleDocsRoutes({ ...this.docsUrls, json: (r, s, b) => this.json(r, s, b) }, pathname, method, req, res)) return;
    if (await this.projectTransferRouter.handleRoutes(pathname, method, url, req, res)) return;
    if (await this.startupProjectRouter.handleRoutes(pathname, method, req, res)) return;
    if (await this.projectManager.handleRoutes(pathname, method, url, req, res))      return;
    if (await this.agentTransferRouter.handleRoutes(pathname, method, url, req, res)) return;
    if (await this.agentRouter.handleRoutes(pathname, method, url, req, res))         return;
    if (await this.mcpCatalogueRouter.handleRoutes(pathname, method, req, res))       return;
    if (await this.emailAllowlistRouter.handleRoutes(pathname, method, req, res))     return;
    if (await this.googleOAuthRouter.handleRoutes(pathname, method, req, res))        return;

    // ── Agent agenda ────────────────────────────────────────────────────────
    if (pathname === '/api/agenda' && method === 'GET') {
      const agentName = url.searchParams.get('agent') ?? undefined;
      const store = this.orchestrator.getAgendaStore();
      this.json(res, 200, store ? store.list(agentName) : []);
      return;
    }
    if (pathname === '/api/agenda' && method === 'POST') {
      const body = JSON.parse(await readBody(req)) as { agentName: string; label: string; description: string; intervalMinutes?: number; cron?: string; delayMinutes?: number };
      const store = this.orchestrator.getAgendaStore();
      if (!store) { this.json(res, 503, { error: 'Agenda store not ready' }); return; }
      if (!body.agentName || !body.label || !body.description) {
        this.json(res, 400, { error: 'agentName, label, and description are required' }); return;
      }
      let repeat: Repeat;
      try { repeat = repeatFromRequest(body); } catch (err) { this.json(res, 400, { error: (err as Error).message }); return; }
      const delaySeconds    = body.delayMinutes != null ? Math.round(body.delayMinutes * 60) : undefined;
      const entry = await store.add({ agentName: body.agentName, label: body.label, description: body.description, ...repeat, delaySeconds });
      this.json(res, 201, entry);
      return;
    }
    // Fire one entry now, to try it
    if (pathname.match(/^\/api\/agenda\/[^/]+\/run$/) && method === 'POST') {
      const id = decodeURIComponent(pathname.slice('/api/agenda/'.length, -'/run'.length));
      try {
        this.json(res, 200, await this.orchestrator.runAgendaEntry(id));
      } catch (err) { this.json(res, 404, { error: (err as Error).message }); }
      return;
    }
    if (pathname.startsWith('/api/agenda/') && method === 'DELETE') {
      const id = pathname.slice('/api/agenda/'.length);
      const store = this.orchestrator.getAgendaStore();
      const ok = store ? await store.remove(id) : false;
      this.json(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'Not found' });
      return;
    }
    if (pathname.startsWith('/api/agenda/') && method === 'PATCH') {
      const id    = pathname.slice('/api/agenda/'.length);
      const body  = JSON.parse(await readBody(req)) as Partial<import('./agenda-store.js').AgendaEntry>;
      const store = this.orchestrator.getAgendaStore();
      if (!store) { this.json(res, 503, { error: 'Agenda store not ready' }); return; }
      const badCron = body.cron?.trim() ? cronError(body.cron.trim()) : null;
      if (badCron) { this.json(res, 400, { error: `Bad cron expression: ${badCron}` }); return; }
      const updated = await store.update(id, body);
      this.json(res, updated ? 200 : 404, updated ?? { error: 'Not found' });
      return;
    }

    if (pathname.startsWith('/api/')) { this.json(res, 404, { error: 'Not found' }); return; }

    // Local first, then the library: see static-assets.ts.
    const fromLibrary = (cache: Record<string, string>) => {
      const upstream = upstreamFor(pathname, this.agentLibraryUrl);
      return upstream ? () => { void forwardAsset(upstream, res, cache); } : undefined;
    };
    if (pathname.startsWith('/nm/'))          { serveFile(path.join(NM_DIR,          pathname.slice(4)),  NM_DIR,          res, 'application/javascript',   AVATAR_CACHE, undefined, fromLibrary(AVATAR_CACHE)); return; }
    if (pathname.startsWith('/avatars/'))     { serveFile(path.join(AVATARS_DIR,     pathname.slice(9)),  AVATARS_DIR,     res, 'application/octet-stream', AVATAR_CACHE, undefined, fromLibrary(AVATAR_CACHE)); return; }
    if (pathname.startsWith('/backgrounds/')) { serveFile(path.join(BACKGROUNDS_DIR, pathname.slice(13)), BACKGROUNDS_DIR, res, 'image/png',                AVATAR_CACHE, undefined, fromLibrary(AVATAR_CACHE)); return; }
    // /api-docs is public, like the dashboard page; the documents it reads are not.
    const page = pathname === '/' ? 'index.html' : pathname === '/api-docs' ? 'api-docs.html' : pathname.slice(1);
    serveFile(path.join(PUBLIC_DIR, page), PUBLIC_DIR, res, 'application/octet-stream', STATIC_CACHE, req);
  }

  // ── Shared helpers ────────────────────────────────────────────────────────

  private json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  private resolveMCPConfig(id: string, entry: MCPCatalogueEntry) {
    const config = resolveConfig(entry.config, this.projectDir);
    if (id === 'filesystem' && this.projectDir && config.transport === 'stdio') {
      return { ...config, args: [...(config.args ?? []), this.projectDir] };
    }
    return config;
  }

  /** Write a fresh access token into all five personal Google MCP credentials for one agent. */
  /** Renew each agent's own Google sign-in, and restart its servers on the new token. */
  private async refreshAgentGoogleTokens(): Promise<void> {
    if (!(await refreshTeamGoogleServers(this.orchestrator, this.agentGoogleTokenStore))) return;
    this.saveCurrentState().catch(() => {});
    this.sseBroadcast({ type: 'agent_update', agents: buildAgentStatuses(this.orchestrator, this.agentActivity) });
  }

  private async _applyAgentGoogleToken(agentName: string, accessToken: string): Promise<void> {
    for (const { id, tokenVar } of GOOGLE_PERSONAL_MCPS) {
      try {
        await this.orchestrator.enablePersonalMcp(agentName, id, { [tokenVar]: accessToken });
      } catch {
        // Agent may not exist or MCP not in catalogue — not an error
      }
    }
    this.saveCurrentState().catch(() => {});
    this.sseBroadcast({ type: 'agent_update', agents: buildAgentStatuses(this.orchestrator, this.agentActivity) });
  }

  private async reconnectGoogleMCPs(): Promise<void> {
    // Every enabled server that signs in with the shared Google account.
    for (const entry of getCatalogue().filter(e => usesSharedGoogleToken(e.config))) {
      const id = entry.id;
      if (!this.enabledMCPIds.has(id)) continue;
      try {
        if (this.orchestrator.hasMCPServer(id)) await this.orchestrator.removeMCPServer(id);
        const config = this.resolveMCPConfig(id, entry);
        await this.orchestrator.addMCPServer({ name: id, config, toolArgMappings: entry.toolArgMappings });
        log.info(`[MCP] Reconnected "${id}" with fresh Google token`);
      } catch (err) {
        log.warn(`[MCP] Failed to reconnect "${id}":`, (err as Error).message);
      }
    }
  }

  /**
   * Reconcile the dashboard's enabled set with what is actually connected.
   *
   * Team MCP servers now arrive two ways: from the project definition, which
   * the Project Designer edits, and from this file, which the dashboard's
   * toggles write. Without this the dashboard showed a definition-started
   * server as off while it was plainly running, and a later toggle would
   * write a list that left it out.
   */
  private async loadMCPEnabled(): Promise<void> {
    for (const name of this.orchestrator.mcpServerNames()) this.enabledMCPIds.add(name);
    try {
      const raw  = await readFile(this.mcpEnabledPath, 'utf-8');
      const data = JSON.parse(raw) as { ids: string[] };
      for (const id of data.ids ?? []) {
        const entry = getCatalogue().find(e => e.id === id);
        if (!entry) {
          // Kanban was one of these: it used to be an MCP server and is now
          // built in. Skipping in silence leaves an operator looking at an
          // enabled list with no matching server and no explanation.
          log.info(`[MCP] "${id}" is enabled for this project but is not in the `
            + 'catalogue — it has been removed or is built in now. Ignoring it.');
          continue;
        }
        if (this.orchestrator.hasMCPServer(id)) continue;
        try {
          const config = this.resolveMCPConfig(id, entry);
          await this.orchestrator.addMCPServer({ name: id, config, toolArgMappings: entry.toolArgMappings });
          this.enabledMCPIds.add(id);
        } catch (err) {
          log.warn(`[MCP] Failed to reconnect "${id}":`, (err as Error).message);
        }
      }
    } catch { /* file doesn't exist yet */ }
  }

  private async saveMCPEnabled(): Promise<void> {
    await writeFile(this.mcpEnabledPath, JSON.stringify({ ids: Array.from(this.enabledMCPIds) }, null, 2), 'utf-8');
  }

  private async saveCurrentState(): Promise<void> {
    if (!this.projectDir) return;
    await this.orchestrator.saveState(path.join(this.projectDir, 'team-state.json'));
  }

  private resolveAgentName(input: string): string {
    const lower = input.toLowerCase();
    const match = this.orchestrator.listAgents().find(a => a.name.toLowerCase() === lower);
    return match ? match.name : input;
  }

  // ── Project switching ─────────────────────────────────────────────────────

  private async switchProject(newId: string): Promise<void> {
    if (!this.projectLoader || !this.projectsRoot) throw new Error('Project loader not configured');
    const refusal = switchRefusal(this.runnerManagerUrl !== null);
    if (refusal) throw new Error(refusal);
    await executeProjectSwitch(newId, {
      projectLoader:        this.projectLoader,
      projectsRoot:         this.projectsRoot,
      projectDir:           this.projectDir,
      orchestrator:         this.orchestrator,
      kanbanManager:        this.kanbanManager,
      humanRequestStore:    this.humanRequestStore,
      emailAllowlistStore:  this.emailAllowlistStore,
      projectManager:       this.projectManager,
      enabledMCPIds:    this.enabledMCPIds,
      agentActivity:    this.agentActivity,
      agentFeeds:       this.agentFeeds,
      agentTicketMap:   this.agentTicketMap,
      talkingTimers:    this.talkingTimers,
      unsubscribeEvents: this.unsubscribeEvents,
      onStateChange: (u) => {
        if (u.orchestrator     !== undefined) this.orchestrator     = u.orchestrator;
        if (u.projectDir       !== undefined) this.projectDir       = u.projectDir;
        if (u.projectId        !== undefined) this.projectId        = u.projectId;
        if (u.mcpEnabledPath   !== undefined) this.mcpEnabledPath   = u.mcpEnabledPath;
        if (u.meetingsPath     !== undefined) this.meetingsPath     = u.meetingsPath;
        if ('unsubscribeEvents' in u)         this.unsubscribeEvents = u.unsubscribeEvents ?? null;
      },
      subscribeToOrchestrator: (o) => {
        this.followBoard(o);
        return o.onEvent((ev) => { this.handleOrchestratorEvent(ev); this.wsBroadcast(ev); });
      },
      loadMCPEnabled:     () => this.loadMCPEnabled(),
      buildAgentStatuses: () => this.buildAgentStatuses(),
      sseBroadcast:       (d) => this.sseBroadcast(d),
      projectSwitchCallback: this.projectSwitchCallback,
      agentStore: this.agentStore,
    });
    // The project a runner was switched to is the one it starts with next time.
    await rememberStartupProject(newId, {
      projectServer: this.startupProjectServer,
      projectsRoot:  () => this.projectsRoot,
    }).catch(() => {});
  }
}
