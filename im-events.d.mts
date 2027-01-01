export interface ImMessage {
  id: string; chat: string; sender: string; direct: boolean; mentioned: boolean
  thread: string; parent: string; time: number; text: string; root: string; human: boolean; images?:string[]
}
export type ImEvent = { type:'ready' } | { type:'message'; message:ImMessage } | { type:'invalid'; reason:string; resource:string; chat:string; direct:boolean }
export declare const maxImIdLength: number
export declare const maxImImages: number
export declare function isImMessage(value: unknown): value is ImMessage
export declare function isImEvent(value: unknown): value is ImEvent
