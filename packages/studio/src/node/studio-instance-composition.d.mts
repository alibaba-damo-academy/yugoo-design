import type { DesignKit } from 'dsh-design-core'
import type { StudioInstanceTrustedCaptures, StudioInstanceAdapters, StudioKitSourceCapture, StudioSourceEntry } from './types.js'
export function captureStudioKitSources(kit: DesignKit, files: readonly StudioSourceEntry[]): StudioKitSourceCapture
export function createStudioInstanceAdapters(trusted: StudioInstanceTrustedCaptures): StudioInstanceAdapters
