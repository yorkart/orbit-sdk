import type { ImEvent, ImMessage, ImAttachment, ImAttachmentRead, ImAttachmentChunk, ImFailureInfo } from './im-events.mjs'
export type { ImEvent, ImMessage, ImAttachment, ImAttachmentRead, ImAttachmentChunk } from './im-events.mjs'
export type ImCapability = 'message.send' | 'message.listen' | 'message.reply' | 'message.react' | 'message.history' | 'message.context' | 'message.attachment' | 'chat.list' | 'chat.members' | 'auth.connect' | 'session.refresh'
export type Capability = ImCapability | 'git.listen' | 'git.reply' | 'git.read'
export interface PluginIcon {
  size: number
  paths: { fill: 'currentColor' | `#${string}`; d: string }[]
}
export interface ConnectorOptions {
  api?: 3
  id: string
  name: string
  nameI18n?: Record<string, string>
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
  api: 3
  type: 'connector'
  frontend?: { html: string; size: NonNullable<ConnectorOptions['size']> }
  git?: GitMetadata & { skill: string; noun: 'PR' | 'MR'; reviewPath: string; webOrigin?: string }
}
export declare function defineConnector(options: ConnectorOptions): Connector
export declare function defineGitConnector(options: GitOptions): Connector
export interface RegistryEntry extends Omit<Connector, 'handlers' | 'frontend' | 'git'> {
  webOrigin?: string
  distribution: { url: string; sha256: string; size: number }
}
export interface RegistryOptions { name: string; version: string; baseUrl?: string }
export interface Registry { schemaVersion: 3; name: string; version: string; plugins: RegistryEntry[] }
export declare const archiveLimit: number
export declare const reserved: ReadonlySet<string>
export declare function validateConnector(value: unknown): asserts value is Connector
export declare function validateRegistry(value: unknown): asserts value is Registry
export declare function requiredHandlers(plugin: Pick<Connector, 'git' | 'capabilities'>): string[]
export declare function filename(plugin: Pick<Connector, 'id' | 'version'>): string
export declare function encodeBundle(plugin: Connector): Uint8Array
export declare function decodeBundle(bytes: Uint8Array): Connector
export declare function registry(bundles: Uint8Array[], options: RegistryOptions): Registry
export type GitReport = {kind:'write'} | {kind:'checks'; value:'verified'|'unavailable'}
export type EventFrame = {kind:'event'; value:ImEvent; receipt?:string} | {kind:'batch'; value:Publish; failed:boolean} | GitReport
export type FailureInfo = ImFailureInfo | {
  kind: 'execution' | 'network' | 'http'; status?: number; forbidden?: boolean; gone?: boolean; permissions?: string; delay?: number
  probe?: string; invalid?: boolean; redirect?: boolean; timeout?: boolean; code?: string
}
export interface Runtime {
  readonly signal: AbortSignal
  readonly root: string | undefined
  readonly operation: string
  readonly probe: boolean
  readonly platform: { id:string; origin:string; webOrigin:string }
  publish(batch: Publish, failed?:boolean): Promise<void>
  emit(event: ImEvent): Promise<void>
  report(event: GitReport): Promise<void>
}
export type Handler<T, R> = (this: Runtime, input: T) => R | Promise<R>
export type CommandFrame =
  | { id: 0; method: 'initialize'; params: { api: 3; handlers: string; platform: Runtime['platform']; root?: string } }
  | { method: 'cancel'; params: { call: number } }
  | { id: -1; method: 'ping' } | { method: 'shutdown' }
  | { id: number; method: 'invoke'; params: { name: string; input: unknown; probe?: boolean } }
export type OutputFrame = { id: number } & (
  | { type: 'event'; sequence: number; value: EventFrame }
  | { type: 'cancelled' }
  | { type: 'result'; result: unknown }
  | { type: 'error'; error: FailureInfo })
/** Opaque IDs. A message, topic or attachment is only unique within its chat. */
export type ImTarget = { chat: string; target: string; uuid: string }
export declare const imReadyTimeoutMs: number
export interface Notification {
  title: string; body: string; body_label: string; markdown: boolean; error: boolean
  fields: {label: string; value: string; url: string | null}[]
}
export type ImChoice = { id:string; name:string }
export type ImPage<T> = { items:T[]; continuation?:unknown }
export type ImReceipt = {status:'sent'; data?:{chat_id?:string; thread_id?:string; root_id?:string}} | {status:'gone'|'ignored'}
export interface ImContextMessage {
  id:string; chat_id:string; from:string; at:string; text:string; attachments?:ImAttachment[]; bot?:boolean; deleted?:boolean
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
  readAttachment?: Handler<Auth & ImAttachmentRead, ImAttachmentChunk>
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
  identity: Handler<WithAuth<A, {token: string}>, Account>
  verify: Handler<WithAuth<A, {token: string; repository: string; continuation?:unknown}>, boolean | Access | {continuation:unknown}>
  pollIntake: Handler<WithAuth<A, Window> & {tracked: string[]}, GitEvent[] | {paused:true}>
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
