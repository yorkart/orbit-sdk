import type { ImSession } from './index.js'

/** The settings frame receives only the host-rendered prompt, never a continuation or credential. */
export type SaveResult =
  | { prompt: { text: string; qr_image?: string; input?: boolean } }
  | { id: string; revision: number }
export interface Verification {
  test_id: string
  receipt: 'sent' | 'confirmed' | 'missing'
}
export interface SettingsBridge<Config extends Record<string, unknown> = Record<string, unknown>> {
  ready(): Promise<void>
  getContext(): Promise<{ language: string; theme?: string; plugin: string }>
  getConfig(): Promise<{ value: Config; revision: number; configured: boolean }>
  saveConfig(value: Config, revision: number, secret?: string): Promise<SaveResult>
  continueAuth(answer?: string): Promise<SaveResult>
  cancelAuth(): Promise<void>
  session(): Promise<ImSession & { verification: Verification | null }>
  testDelivery(): Promise<{ message: string; verification?: Verification }>
  receipt(testId: string, received: boolean): Promise<{ verification: Verification }>
  invoke(action: string, input?: unknown): Promise<unknown>
  setDirty(dirty: boolean): Promise<void>
  close(): Promise<void>
}

export declare function connect(): SettingsBridge
