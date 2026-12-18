export type Capability = 'message.send' | 'git.listen' | 'git.reply'
export interface ProcessRequest { kind: 'process:exec'; command: string; args: string[] }
/** One argv pattern per grant. Only a final '*' matches a variable suffix. */
export interface ProcessPermission { kind: 'process:exec'; command: string; args: string[][]; description?: string }
export interface ConnectorOptions {
  permissions?: ProcessPermission[]
  id: string
  name: string
  description?: string
  version: string
  origin: string
  capabilities: Capability[]
  handlers: string
  html?: string
  size?: 'small' | 'medium' | 'large' | 'fullscreen'
}
export type GitFeature = 'issues' | 'checks' | 'inline-reply' | 'context' | 'preflight' | 'markdown-mentions'
export type GitAuthentication = 'token' | 'plugin'
export interface GitMetadata {
  authentication?: GitAuthentication
  permissionsHeader?: string
  artifact?: string
  layout?: 'owner' | 'nested'
  features?: GitFeature[]
}
export interface GitOptions extends Omit<ConnectorOptions, 'capabilities'>, GitMetadata {
  skill: string
  replies?: boolean
  noun?: 'PR' | 'MR'
  reviewPath?: string
  webOrigin?: string
}
export interface Connector extends Omit<ConnectorOptions, 'html' | 'size'> {
  api: 1
  type: 'connector'
  frontend?: { html: string; size: string }
  git?: GitMetadata & { skill: string; noun: 'PR' | 'MR'; reviewPath: string; webOrigin?: string }
}
export declare function defineConnector(options: ConnectorOptions): Connector
export declare function defineGitConnector(options: GitOptions): Connector
export interface RegistryEntry extends Omit<Connector, 'handlers' | 'frontend' | 'git' | 'permissions'> {
  webOrigin?: string
  distribution: { url: string; sha256: string; size: number }
}
export interface RegistryOptions { name: string; version: string; baseUrl?: string }
export interface Registry { schemaVersion: 1; name: string; version: string; plugins: RegistryEntry[] }
export declare function filename(plugin: Pick<Connector, 'id' | 'version'>): string
export declare function encodeBundle(plugin: Connector): Uint8Array
export declare function decodeBundle(bytes: Uint8Array): Connector
export declare function registry(bundles: Uint8Array[], options: RegistryOptions): Registry
export interface Request {
  path: string
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  response?: 'page' | 'optional' | 'checks'
  probe?: 'repository' | 'Issues' | 'Issue comments' | 'PR review comments' | 'CI checks' | 'branches'
  body?: unknown
}
export type Handler<T, R> = (input: T) => R | Generator<Request | ProcessRequest | Publish, R, unknown>
export interface Review { repository: string; number: number; url: string }
export type Publish = { publish: Event[] } & (
  | { next?: string; checkpoint?: never }
  | { checkpoint: string; next?: never }
)
export interface Event {
  issue?: boolean; url?: string; meta?: { root?: boolean; check?: boolean; discussion?: string }
  number: number; nativeId: string; kind: string; actor: string; human: boolean; at: string; text: string
  revision?: string; mentioned?: boolean; outcome?: 'merged' | 'closed'; address?: Record<string, string>
}
export interface Account { id: string; login: string; legacy?: boolean }
export interface Access { intake?: boolean; checks?: 'verified' | 'no_branch' | 'unavailable'; comment?: boolean; review_reply?: boolean }
export interface Reply {
  token: string; ref: Review; identity: Account; deliveryId: string; marker: string; text: string; address: Record<string, string>
}
export interface Window { token: string; identity: Account; repository: string; since: string; until: string; continuation?: string; access: Access; bots: string[] }
type WithAuth<A extends GitAuthentication, T> = A extends 'plugin' ? Omit<T, 'token'> : T
export interface GitHandlers<A extends GitAuthentication = 'token'> {
  identity: Handler<WithAuth<A, {token: string}>, Account>
  verify: Handler<WithAuth<A, {token: string; repository: string}>, boolean | Access>
  pollIntake: Handler<WithAuth<A, Window> & {tracked: string[]}, Event[]>
  pollPull: Handler<WithAuth<A, Window> & {ref: Review; trackState: boolean; intakeSince?: string}, Event[]>
  facts: Handler<WithAuth<A, {token: string; identity: Account; ref: Review}>, {url: string; state: 'open' | 'closed'; authorId: string; headRepository: string; branch: string}>
  prepareReply?: Handler<WithAuth<A, Reply>, 'sent' | 'gone' | {path: string; inline?: boolean}>
  reply?: Handler<WithAuth<A, Reply> & {plan?: {path: string; inline?: boolean}}, boolean>
  read?: Handler<WithAuth<A, {token: string; resource: string; ref: Review; access: Access}>, unknown>
  resource?(input: {resource: string; repositories: string[]}): {repository: string; number: number; issue?: boolean; resource: string} | undefined
  context?(input: {trigger: Record<string, unknown>; resource: string}): string | undefined
  messageId?(trigger: Record<string, unknown>): string
  references?(trigger: Record<string, unknown>): string[]
  message?(row: Record<string, unknown>): Record<string, unknown>
  noticeTarget?(channel: {thread: string; address: Record<string, string>}): string
}
