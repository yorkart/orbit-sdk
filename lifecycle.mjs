// Retain only the semantics needed to interpret existing connections,
// subscriptions, review links, replies and cursors after an uninstall.
export function installationContract(plugin, archiveSha256) {
  const { id, version, origin, capabilities, git } = plugin;
  if (!/^[a-f0-9]{64}$/.test(archiveSha256)) throw Error('Expected a verified archive digest');
  return {
    id, version, archiveSha256, origin, capabilities: [...capabilities], resources: !!plugin.resources,
    ...(git && { git: {
      webOrigin: git.webOrigin ?? origin, reviewPath: git.reviewPath, issuePath: git.issuePath ?? '',
      preserveCase: !!git.preserveCase, tokenHeader: git.tokenHeader ?? '',
      authentication: git.authentication ?? 'token', artifact: git.artifact ?? 'review',
      layout: git.layout ?? 'nested', noun: git.noun, features: [...(git.features ?? [])],
    } }),
  };
}

// Both inputs must come from validated manifests. Publisher authentication
// and approval of new permissions are separate host checks.
export function upgradeIssue(previous, next) {
  if (previous.id !== next.id || previous.origin !== next.origin) return 'identity';
  const a = previous.git, b = next.git;
  if (!!a !== !!b) return 'kind';
  if (a && (a.webOrigin !== b.webOrigin || a.reviewPath !== b.reviewPath ||
      a.authentication !== b.authentication || a.artifact !== b.artifact ||
      a.issuePath !== b.issuePath || a.preserveCase !== b.preserveCase || a.tokenHeader !== b.tokenHeader ||
      a.layout !== b.layout || a.noun !== b.noun ||
      a.features.some(feature => !b.features.includes(feature)))) return 'git';
  // Dropping privileged resources is allowed. The host binds any new grants to the new archive.
  if (previous.capabilities.some(cap => !next.capabilities.includes(cap))) return 'capabilities';
  if (previous.archiveSha256 !== next.archiveSha256 &&
      next.version.localeCompare(previous.version, 'en', { numeric: true }) <= 0) return 'version';
}
