/**
 * Workspace directory lookup for the clue stack.
 *
 * DSH 0.4 removed `Workspace.path`: a workspace names a default environment
 * (`defaultEnvironmentId`) and the registry's environment store owns the
 * directory (`environments.mainDirectory(id)`). Restated structurally so a
 * deployment with a different registry shape degrades to "no workspace path"
 * (references still persist; only workspace-file reads then fail with a clear
 * reason).
 */
export interface WorkspaceRegistryLike {
  get: (id: string) => { readonly defaultEnvironmentId?: unknown } | undefined
  readonly environments?: {
    mainDirectory: (environmentId: string) => string
  }
}

/** Physical directory of `workspaceId`, or undefined when the registry cannot name it. */
export function workspaceDirectoryOf(
  registry: WorkspaceRegistryLike | undefined,
  workspaceId: string,
): string | undefined {
  try {
    const environmentId = registry?.get(workspaceId)?.defaultEnvironmentId
    if (typeof environmentId !== 'string' || environmentId === '')
      return undefined
    const path = registry?.environments?.mainDirectory(environmentId)
    return typeof path === 'string' && path !== ''
      ? path
      : undefined
  }
  catch {
    return undefined
  }
}
