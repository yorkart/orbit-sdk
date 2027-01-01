export interface ToolAsset {
  url: string
  format: 'tar.gz' | 'zip'
  sha256: string
  binarySha256: string
}
export interface ToolSpec {
  binary: string
  version: string
  env: Record<string, '$profile' | '$data' | '1' | '0'>
  targets: Record<string, ToolAsset>
}
export interface Resources {
  tool?: ToolSpec
  socketDomains?: string[]
  domains?: string[]
  headers?: string[]
}
export declare function validResources(value: unknown, origin: string): value is Resources | undefined
export declare function provisionTool(spec: ToolSpec, root: string, request?: typeof fetch, signal?: AbortSignal): Promise<string>
