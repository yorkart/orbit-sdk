import type { Resources } from './resources.mjs'
export type { Resources, ToolSpec, ToolAsset } from './resources.mjs'
export type ImCapability = 'message.send' | 'message.listen' | 'message.reply' | 'message.react' | 'message.history' | 'message.context' | 'message.attachment' | 'chat.list' | 'chat.members' | 'auth.connect' | 'session.refresh'
export type Capability = ImCapability | 'git.listen' | 'git.reply' | 'git.read'
export interface ProcessRequest { kind: 'process:exec'; command: string; args: string[] }
/** One argv pattern per grant. Only a final '*' matches a variable suffix. */
export interface ProcessPermission { kind: 'process:exec'; command: string; args: string[][]; description?: string }
export interface PluginIcon {
  size: number
  paths: { fill: 'currentColor' | `#${string}`; d: string }[]
}
export interface ConnectorOptions {
  api?: 2
  resources?: Resources
  permissions?: ProcessPermission[]
  id: string
  name: string
  description?: string
  descriptionI18n?: Record<string, string>
  icon?: PluginIcon
  version: string
  origin: string
  capabilities: Capability[]
  handlers: string
  html?: string
  size?: 'small' | 'medium' | 'large' | 'fullscreen'
}
export type GitFeature = 'issues' | 'checks' | 'inline-reply' | 'context' | 'preflight' | 'markdown-mentions' | 'separate-discussions'
export type GitAuthentication = 'token' | 'plugin'
export interface GitMetadata {
  authentication?: GitAuthentication
  tokenHeader?: string
  issuePath?: string
  preserveCase?: boolean
  artifact?: string
  layout?: 'owner' | 'nested'
  features?: GitFeature[]
}
export interface GitOptions extends Omit<ConnectorOptions, 'capabilities'>, GitMetadata {
  skill: string
  replies?: boolean
  workbench?: boolean
  noun?: 'PR' | 'MR'
  reviewPath?: string
  webOrigin?: string
}
export interface Connector extends Omit<ConnectorOptions, 'html' | 'size'> {
  api: 2
  type: 'connector'
  frontend?: { html: string; size: string }
  git?: GitMetadata & { skill: string; noun: 'PR' | 'MR'; reviewPath: string; webOrigin?: string }
}
export declare function defineConnector(options: ConnectorOptions): Connector
export declare function defineGitConnector(options: GitOptions): Connector
export interface RegistryEntry extends Omit<Connector, 'handlers' | 'frontend' | 'git' | 'permissions' | 'resources'> {
  webOrigin?: string
  distribution: { url: string; sha256: string; size: number }
}
export interface RegistryOptions { name: string; version: string; baseUrl?: string }
export interface Registry { schemaVersion: 2; name: string; version: string; plugins: RegistryEntry[] }
export declare function filename(plugin: Pick<Connector, 'id' | 'version'>): string
export declare function encodeBundle(plugin: Connector): Uint8Array
export declare function decodeBundle(bytes: Uint8Array): Connector
export declare function registry(bundles: Uint8Array[], options: RegistryOptions): Registry
export interface Request {
  path: string
  /** Only origins allowed by the host network policy are accepted. */
  origin?: string
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  response?: string
  probe?: string
  body?: unknown
}
export interface LocalStorage {
  get<T = unknown>(key: string): Promise<T | null>
  set(key: string, value: unknown): Promise<void>
  compareExchange(key: string, expected: unknown, value: unknown): Promise<boolean>
  delete(key: string): Promise<boolean>
  list(): Promise<string[]>
}
export interface Runtime {
  readonly cache: Pick<LocalStorage, 'get' | 'set' | 'delete'>
  readonly storage: LocalStorage
  readonly secrets: LocalStorage
  socket(request: { action: 'open'; url: string } | { action: 'send'; bytes: string }): Promise<void>
  socket(request: { action: 'read'; timeout: number }): Promise<string | null>
  http(request: Request & { response: 'json-status' }): Promise<{ status: number; data: unknown }>
  http(request: Request & { response: 'bytes' }): Promise<{ bytes: string }>
  http<T = unknown>(request: Request): Promise<T>
  exec<T = unknown>(request: ProcessRequest): Promise<T>
  tool(request: { args: string[]; input?: string; download?: boolean }): Promise<{ ok: boolean; output: string; diagnostic: string } | { ok: true; bytes: string }>
  watch(request: { args: string[]; ready: string }): Promise<{ ready: true } | { event: unknown }>
  publish(batch: Publish): Promise<void>
  emit(event: ImEvent): Promise<void>
  delay(ms: number): Promise<void>
  nonce(): Promise<string>
  decodeFile(base64: string): Promise<{text:string|null; binary:boolean; truncated:boolean}>
}
export type Handler<T, R> = (this: Runtime, input: T) => R | Promise<R>
export type CommandFrame =
  | { id: 0; method: 'initialize'; params: { api: 2; handlers: string; root?: string } }
  | { method: 'cancel'; params: { call: number } }
  | { id: -1; method: 'ping' } | { method: 'shutdown' }
  | { id: number; method: 'invoke'; params: { name: string; input: unknown; policy?: Record<string, unknown> } }
export type OutputFrame = { id: number } & (
  | { type: 'event'; sequence: number; value: {kind:'event'; value:ImEvent; receipt?:string} | {kind:'batch'; value:Publish; failed:boolean} |
      {kind:'write'} | {kind:'checks'; value:'verified'|'unavailable'} }
  | { type: 'result'; result: unknown }
  | { type: 'error'; error: {kind:string} })
/** Opaque IDs. A message, topic or attachment is only unique within its chat. */
export type ImTarget = { chat: string; target: string; uuid: string }
export declare const imReadyTimeoutMs: number
export interface ImMessage {
  id: string; chat: string; sender: string; direct: boolean; mentioned: boolean
  thread: string; parent: string; time: number; text: string; root: string; human: boolean; images?:string[]
}
export type ImEvent = { type:'ready' } | { type:'message'; message:ImMessage } | { type:'invalid'; reason:string; resource:string; chat:string; direct:boolean }
export interface Notification {
  title: string; body: string; body_label: string; markdown: boolean; error: boolean
  fields: {label: string; value: string; url: string | null}[]
}
export type ImChoice = { id:string; name:string }
export type ImPage<T> = { items:T[]; continuation?:unknown }
export type ImReceipt = {status:'sent'; data?:{chat_id?:string; thread_id?:string; root_id?:string}} | {status:'gone'|'ignored'}
export interface ImContextMessage {
  id:string; chat_id:string; from:string; at:string; text:string; images?:string[]; bot?:boolean; deleted?:boolean
}
export type ImContext = {status:'ok'; messages:ImContextMessage[]; next?:string|null}
  | {status:'unavailable'; reason:string; code?:string}
export interface ImPrompt { text: string; qr?: string; input?: boolean }
export type ImAuthentication =
  | {state:'pending'; continuation:unknown; prompt:ImPrompt}
  | {state:'verified'; account:ImChoice; credential?:string}
export interface ImSession { ready:boolean }
export interface ImHandlers<Auth = { config: Record<string,unknown>; secret: string }> {
  authenticate?: Handler<Auth & {continuation?:unknown; answer?:string}, ImAuthentication>
  session?: Handler<Auth & {account: {id:string}}, ImSession>
  refresh?: Handler<Auth & {account: {id:string}}, ImSession>
  send?: Handler<Auth & {message: Notification; deliveryId:string}, true>
  identity?: Handler<Auth, ImChoice>
  listen?: Handler<Auth & {account:{id:string}}, void>
  history?: Handler<Auth & {account:{id:string}; chat:string; direct:boolean; start:number; end:number; cursor?:string; thread?:string},
    {items: ({event:ImMessage}|{deleted:string}|{error:string; resource:string})[]; more:boolean; cursor?:string}>
  reply?: Handler<Auth & ImTarget & {text:string}, ImReceipt>
  react?: Handler<Auth & ImTarget, ImReceipt>
  chats?: Handler<Auth & {continuation?:unknown}, ImPage<ImChoice>>
  members?: Handler<Auth & {chat:string; continuation?:unknown}, ImPage<ImChoice>>
  context?: Handler<Auth & {meta:Record<string,unknown>; at:string; part:string; cursor?:string; continuation?:unknown}, ImContext | {continuation:unknown}>
  attachment?: Handler<Auth & {chat:string; messageId:string; key:string}, {bytes:string}>
}
export declare const imHandlers: Readonly<Record<ImCapability, readonly string[]>>
export declare function validImCapabilities(caps: unknown): caps is ImCapability[]
export declare function validateImProvider(capabilities: readonly string[], handlers: object): void
export declare function defineImConnector(options: Omit<ConnectorOptions, 'capabilities'> & {
  capabilities: ImCapability[]
  html:string
}): Connector
export interface Review { repository: string; number: number; url: string }
export type Publish = { publish: GitEvent[] } & (
  | { next?: string; checkpoint?: never }
  | { checkpoint: string; next?: never }
)
export interface GitEvent {
  issue?: boolean; url?: string; meta?: { root?: boolean; check?: boolean; discussion?: string }
  number: number; nativeId: string; kind: string; actor: string; human: boolean; at: string; text: string
  revision?: string; mentioned?: boolean; outcome?: 'merged' | 'closed'; address?: Record<string, string>
}
export interface Account { id: string; login: string }
export interface Access { intake?: boolean; checks?: 'verified' | 'no_branch' | 'unavailable'; comment?: boolean; review_reply?: boolean }
export interface Reply {
  token: string; ref: Review; identity: Account; deliveryId: string; marker: string; text: string; address: Record<string, string>
}
export interface Window { token: string; identity: Account; repository: string; since: string; until: string; continuation?: string; access: Access; bots: string[] }
type WithAuth<A extends GitAuthentication, T> = A extends 'plugin' ? Omit<T, 'token'> : T
export interface GitHttpResponse {
  status: number; method: 'GET' | 'POST'; headers: Record<string,string>; message: string
  response?: string; verifying: boolean
}
export interface GitHttpDecision {
  next?: string | null; checks?: 'verified' | 'unavailable'; permissions?: string
  forbidden?: boolean; gone?: boolean; missing?: boolean; optional?: boolean
}
export interface ReviewUser { id: string; username: string; display_name: string }
export interface ReviewSummary {
  number: number; status: 'open' | 'merged' | 'closed'; draft: boolean; title: string
  source_branch: string; target_branch: string; url: string | null; created_at: string; updated_at: string
}
export interface ReviewThread {
  id: string; path: string | null; line: number | null; status: string; author: string; body: string; updated_at: string | null
  comments: Array<{id:string; author:string; body:string; created_at:string; updated_at:string}>
}
export interface ReviewDetail extends ReviewSummary {
  description: string; changes_count: number; commits_count: number; review_status: string
  check_summary_status: string; mergeable: boolean | null; reviewers: ReviewUser[]
  checks: Array<{id:string; name:string; status:string; conclusion:string; details_url:string|null; description:string;
    text:string; required:boolean; started_at:string|null; completed_at:string|null}>
  unresolved_threads: ReviewThread[]; threads: ReviewThread[]; author: ReviewUser | null; labels: string[]
  files: Array<{path:string;change_type:string;additions:number|null;deletions:number|null}>
  merge_checks: Array<{name:string; passed:boolean|null; reason:string}>
  warnings:string[]; diverged_commits_count:number; milestone:string|null
}
export interface ReviewDiff {
  number:number; path:string; original_path:string|null; original:string|null; modified:string|null
  patch:string|null; binary:boolean; truncated:boolean
}
type RepositoryInput<A extends GitAuthentication> = WithAuth<A, {token:string; repository:string; identity:Account}>
export interface GitWorkbench<A extends GitAuthentication = 'token'> {
  listPullRequests: Handler<RepositoryInput<A> & {state:'open'|'all'}, {current_user:ReviewUser;pull_requests:ReviewSummary[]}>
  pullRequest: Handler<RepositoryInput<A> & {number:number}, ReviewDetail>
  pullRequestDiff: Handler<RepositoryInput<A> & {number:number;path:string;patch_only:boolean}, ReviewDiff>
  repositoryInfo: Handler<RepositoryInput<A>, {avatar_url:string|null}>
  commitLinks: Handler<RepositoryInput<A> & {commit:string}, {remote_url:string;commit_url:string}>
}
export interface GitHandlers<A extends GitAuthentication = 'token'> extends Partial<GitWorkbench<A>> {
  decodeHttp?(response: GitHttpResponse): GitHttpDecision
  identity: Handler<WithAuth<A, {token: string}>, Account>
  verify: Handler<WithAuth<A, {token: string; repository: string; continuation?:unknown}>, boolean | Access | {continuation:unknown}>
  pollIntake: Handler<WithAuth<A, Window> & {tracked: string[]}, GitEvent[]>
  pollPull: Handler<WithAuth<A, Window> & {ref: Review; trackState: boolean; intakeSince?: string}, GitEvent[]>
  facts: Handler<WithAuth<A, {token: string; identity: Account; ref: Review}>, {url: string; state: 'open' | 'closed'; authorId: string; headRepository: string; branch: string}>
  prepareReply?: Handler<WithAuth<A, Reply>, 'sent' | 'gone' | {path: string; inline?: boolean}>
  reply?: Handler<WithAuth<A, Reply> & {plan?: {path: string; inline?: boolean}}, boolean>
  read?: Handler<WithAuth<A, {token: string; resource: string; ref: Review; access: Access}>, unknown>
  resource?(input: {resource: string; repositories: string[]}): {repository: string; number: number; issue?: boolean; resource: string} | undefined
  context?(input: {trigger: Record<string, unknown>; resource: string}): string | undefined
  messageId?(trigger: Record<string, unknown>): string
  references?(trigger: Record<string, unknown>): string[]
  message?(row: Record<string, unknown>): Record<string, unknown>
}
