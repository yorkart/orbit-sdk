export interface ImAttachment {
  id: string
  kind: 'image' | 'file' | 'audio' | 'video'
  name?: string
  mimeType?: string
  size?: number
}
export interface ImAttachmentRead { chat: string; messageId: string; attachment: ImAttachment; offset: number }
export interface ImAttachmentChunk { offset: number; total: number; bytes: string }
export declare function isImAttachment(value: unknown): value is ImAttachment
export declare function isImAttachmentList(value: unknown): value is ImAttachment[]
export declare function isImAttachmentRead(value: unknown): value is ImAttachmentRead
export declare function isImAttachmentChunk(value: unknown, offset: number): value is ImAttachmentChunk
export declare const imAttachmentChunkBytes: number
export interface ImMessage {
  id: string; chat: string; sender: string; direct: boolean; mentioned: boolean
  thread: string; parent: string; time: number; text: string; root: string; human: boolean; attachments?:ImAttachment[]
}
export type ImEvent = { type:'ready' } | { type:'message'; message:ImMessage } | { type:'invalid'; reason:string; resource:string; chat:string; direct:boolean }
export declare const maxImIdLength: number
export declare const maxImAttachments: number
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
