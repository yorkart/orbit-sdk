interface Manifest {
  id: string
  version: string
  origin: string
  capabilities: readonly string[]
  resources?: object
  git?: {
    webOrigin?: string
    reviewPath: string
    issuePath?: string
    preserveCase?: boolean
    tokenHeader?: string
    authentication?: 'plugin' | 'token'
    artifact?: string
    layout?: 'owner' | 'nested'
    noun: 'PR' | 'MR'
    features?: readonly string[]
  }
}
export type InstallationContract = Pick<Manifest, 'id' | 'version' | 'origin' | 'capabilities'> & {
  archiveSha256: string
  resources: boolean
  git?: Required<NonNullable<Manifest['git']>>
}
export declare function installationContract(plugin: Manifest, archiveSha256: string): InstallationContract
export declare function upgradeIssue(previous: InstallationContract, next: InstallationContract):
  'identity' | 'kind' | 'git' | 'capabilities' | 'version' | undefined
