import type { StudioInstancesOptions, StudioInstances, StudioProjectKitSource } from './types.js'
export function createStudioInstances(options: StudioInstancesOptions): Promise<StudioInstances & { readonly projectKitSource: StudioProjectKitSource }>
