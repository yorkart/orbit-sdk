import type { Runtime, EventFrame } from './index.js'
export declare const api: 3
export declare const frameLimit: number
export declare function dispatch(handlers: object, name: string, input: unknown, options: {
  signal: AbortSignal
  root?: string
  platform: Runtime['platform']
  forward(frame: EventFrame): Promise<void>
  probe?: boolean
}): Promise<unknown>
export declare function failureInfo(error: unknown): import('./index.js').FailureInfo
