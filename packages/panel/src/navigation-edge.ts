import { routeFixedGraph, graphBounds, type GraphSize, type RelationRoute } from './relation-graph-layout.ts'
import { MarkerType, Position, type Edge, type Node } from '@xyflow/react'

export const NAVIGATION_HANDLE_POSITIONS = [Position.Top, Position.Right, Position.Bottom, Position.Left] as const
export const navigationHandleId = (_type: 'source' | 'target', position: Position) => position

export interface NavigationLink { id: string; source: string; target: string; label: string; ariaLabel?: string }

/** Frames surround records and remain visible, but are not routing obstacles. */
export function navigationRoutes(nodes: Node[], links: NavigationLink[], labels: ReadonlyMap<string, GraphSize>) {
  const measured = nodes.flatMap(node => {
    const { width, height } = node.measured ?? {}
    return width && height ? [{ node, box: { ...node.position, width, height } }] : []
  })
  if (!measured.length || measured.length !== nodes.length) return
  const positions = new Map(measured.flatMap(({ node, box }) => node.type === 'navigation-record' ? [[String(node.data.record), box] as const] : []))
  const { routes, bounds } = routeFixedGraph(positions, links.map(edge => ({
    ...edge, labels: edge.label ? [{ id: 'main', placement: 'CENTER', ...(labels.get(edge.id) ?? { width: 12 * (edge.label.length + 1), height: 24 }) }] : [],
  })))
  const frames = measured.flatMap(({ node, box }) => node.type === 'navigation-frame' ? [box] : [])
  return { routes, bounds: graphBounds(bounds ? [bounds, ...frames] : frames) }
}

/** Match the native navigation map's dominant-axis routing using live positions.
 * Handle choice and selection are view state, never new canonical edge fields.
 */
export function navigationEdge(edge: NavigationLink,
  source: { x: number; y: number }, target: { x: number; y: number }, selected = false, route?: RelationRoute): Edge {
  const dx = target.x - source.x, dy = target.y - source.y
  const horizontal = Math.abs(dx) >= Math.abs(dy)
  const start = horizontal ? (dx >= 0 ? Position.Right : Position.Left) : (dy >= 0 ? Position.Bottom : Position.Top)
  const end = horizontal ? (dx >= 0 ? Position.Left : Position.Right) : (dy >= 0 ? Position.Top : Position.Bottom)
  return {
    ...edge, source: `node:${edge.source}`, target: `node:${edge.target}`,
    ariaLabel: edge.ariaLabel ?? edge.label,
    sourceHandle: navigationHandleId('source', start), targetHandle: navigationHandleId('target', end),
    ...(route ? { type: 'routed', data: { route }, sourceHandle: route.sourceSide, targetHandle: route.targetSide } : { type: 'smoothstep' }),
    zIndex: 1, selected,
    markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--ds-text-tertiary, #737780)' },
    style: { stroke: 'var(--ds-text-tertiary, #737780)', strokeWidth: selected ? 2.4 : 1.6 },
    labelStyle: { fontSize: 12, fontWeight: 500, fill: 'var(--ds-text-secondary, #454954)' },
    labelShowBg: true, labelBgPadding: [6, 4], labelBgBorderRadius: 4,
    labelBgStyle: { fill: 'var(--ds-bg-white, light-dark(#fff, #19191c))', fillOpacity: 0.94 },
  }
}
