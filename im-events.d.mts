export interface ImMessage {
  id: string; chat: string; sender: string; direct: boolean; mentioned: boolean
  thread: string; parent: string; time: number; text: string; root: string; human: boolean; images?:string[]
}
export type ImEvent = { type:'ready' } | { type:'message'; message:ImMessage } | { type:'invalid'; reason:string; resource:string; chat:string; direct:boolean }
export declare const maxImIdLength: number
export declare const maxImImages: number
export declare function isImMessage(value: unknown): value is ImMessage
export declare function isImEvent(value: unknown): value is ImEvent
export declare const maxImEventBytes: number
export declare function assertImEventSize(event: ImEvent): void
export interface ImFailureInfo {
  kind: 'im'
  category: 'configuration' | 'credentials' | 'authorization' | 'gone' | 'api' | 'invalid'
  message: string
  retryable: boolean
  code?: number
}
export declare function imFailureInfo(info: unknown): ImFailureInfo | undefined
export declare class ImFailure extends Error {
  readonly info: ImFailureInfo
  constructor(category: ImFailureInfo['category'], message: string, options?: { retryable?: boolean; code?: number })
}
