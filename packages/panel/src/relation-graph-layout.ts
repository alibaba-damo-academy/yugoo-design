import type { ELK, ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk-api.js'
import { getViewportForBounds } from '@xyflow/react'

/** Automatic framing never magnifies 14px labels beyond their authored size.
 * Opening and resizing keep text at least 12px. The explicit fit control
 * can still show the whole diagram, including labels outside node bounds.
 */
export const RELATION_GRAPH_AUTO_FIT = { maxZoom: 1, padding: 0.2 } as const

export function relationGraphFitViewport(bounds: { x: number; y: number; width: number; height: number }, width: number, height: number, mode: 'read' | 'all' = 'all') {
  return getViewportForBounds(bounds, width, height, mode === 'read' ? 12 / 14 : 0.15, RELATION_GRAPH_AUTO_FIT.maxZoom, '16px')
}

export interface GraphSize { width: number; height: number }
export interface GraphPoint { x: number; y: number }
export const RELATION_SIDES = ['left', 'right', 'top', 'bottom'] as const
export type RelationSide = typeof RELATION_SIDES[number]
export const isRelationSide = (side: unknown): side is RelationSide => RELATION_SIDES.some(value => value === side)
const sideVector = (side: RelationSide): GraphPoint => ({
  left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 },
})[side]

/** A dragged node temporarily has no ELK route. Preserve side tangents and
 * separate parallel edges until the next measured auto-layout, without writes.
 */
export function relationFallbackCurve(source: GraphPoint, target: GraphPoint, sourceSide: RelationSide, targetSide: RelationSide, offset = 0) {
  const dx = target.x - source.x, dy = target.y - source.y
  const length = Math.hypot(dx, dy)
  const lane = length ? { x: -dy / length * offset, y: dx / length * offset } : { x: 0, y: offset }
  const spread = Math.max(70, length * 0.35)
  const from = sideVector(sourceSide), to = sideVector(targetSide)
  const control = (point: GraphPoint, vector: GraphPoint) => ({ x: point.x + vector.x * spread + lane.x, y: point.y + vector.y * spread + lane.y })
  const a = control(source, from), b = control(target, to)
  const annotation = (point: GraphPoint, vector: GraphPoint) => ({ x: point.x + vector.x * 80, y: point.y + vector.y * 80 - 28 })
  // Evaluate the same cubic at t=1/2, including when the handles meet at a turn.
  return {
    sourceAnnotation: annotation(source, from), targetAnnotation: annotation(target, to),
    path: `M ${source.x} ${source.y} C ${a.x} ${a.y}, ${b.x} ${b.y}, ${target.x} ${target.y}`,
    label: { x: (source.x + 3 * a.x + 3 * b.x + target.x) / 8, y: (source.y + 3 * a.y + 3 * b.y + target.y) / 8 },
  }
}
export interface RelationLayoutLink {
  id: string
  source: string
  target: string
  sourceSide?: RelationSide
  targetSide?: RelationSide
  labels: Array<GraphSize & { id: string; placement: 'CENTER' | 'TAIL' | 'HEAD' }>
}
export interface RelationRoute {
  sourceSide: RelationSide
  targetSide: RelationSide
  points: GraphPoint[]
  labels: Record<string, GraphPoint>
}

export const relationNodeId = (id: string) => `node:${encodeURIComponent(id)}`
export const relationEdgeId = (id: string) => `edge:${encodeURIComponent(id)}`

/** Layout must reserve the rendered text boxes, not just the object rectangles.
 * Fixed ports match all four shared node handles. ELK uses the layer
 * direction as its initial port preference. Hand-selected sides are transient. All
 * output is transient view geometry; it never goes into Design Files.
 */
export function relationLayoutInput(nodes: Array<GraphSize & { id: string }>, links: RelationLayoutLink[]): ElkNode {
  return {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': '48', 'elk.layered.spacing.nodeNodeBetweenLayers': '32',
      'elk.spacing.edgeLabel': '8', 'elk.spacing.labelLabel': '12',
      'elk.layered.spacing.edgeNodeBetweenLayers': '24', 'elk.spacing.edgeNode': '24',
      'elk.layered.mergeEdges': 'false', 'elk.edgeLabels.inline': 'false',
    },
    children: nodes.map(node => ({
      ...node, id: relationNodeId(node.id),
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
      ports: RELATION_SIDES.map(side => ({ id: `${relationNodeId(node.id)}:${side}`,
        x: side === 'left' ? 0 : side === 'right' ? node.width : node.width / 2,
        y: side === 'top' ? 0 : side === 'bottom' ? node.height : node.height / 2, width: 0, height: 0,
        layoutOptions: { 'elk.port.side': { left: 'WEST', right: 'EAST', top: 'NORTH', bottom: 'SOUTH' }[side] },
      })),
    })),
    edges: links.map(link => ({
      id: relationEdgeId(link.id), sources: [`${relationNodeId(link.source)}:${link.sourceSide ?? 'right'}`], targets: [`${relationNodeId(link.target)}:${link.targetSide ?? 'left'}`],
      labels: link.labels.map(label => ({ id: label.id, text: label.id, width: label.width, height: label.height,
        layoutOptions: { 'elk.edgeLabels.placement': label.placement } })),
    })),
  }
}

type Box = GraphPoint & GraphSize
const center = (r: Box) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
const distance = (a: GraphPoint, b: GraphPoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
const touches = (a: Box, b: Box, gap: number) => a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
  && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y
const segments = (points: GraphPoint[]) => points.slice(1).map((b, i) => {
  const a = points[i]!
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
})

/** Try clear corridors on either axis, using the same four handle centers
 * as the renderer. Include the next lane for return and parallel routes. */
function connections(a: Box, b: Box, size: GraphSize, usage = new Map<Box, Partial<Record<RelationSide, number>>>()) {
  const choices: Array<{ sourceSide: RelationSide; targetSide: RelationSide; points: GraphPoint[]; length: number }> = []
  const attach = (r: Box, side: RelationSide) => {
    const d = sideVector(side), c = center(r)
    return { x: c.x + d.x * r.width / 2, y: c.y + d.y * r.height / 2 }
  }
  const add = (sourceSide: RelationSide, targetSide: RelationSide, ...via: GraphPoint[]) => {
    const points = [attach(a, sourceSide), ...via, attach(b, targetSide)]
    const submit = (points: GraphPoint[]) => {
      const length = points.slice(1).reduce((sum, point, i) => sum + distance(points[i]!, point), 0)
      choices.push({ sourceSide, targetSide, points, length })
    }
    submit(points)
    // Reuse the real port, then split into separate tracks before the first
    // bend. Retain the original path if the fan would hit a node or label.
    if (via.length !== 2) return
    const branch = (box: Box, side: RelationSide, port: GraphPoint, bend: GraphPoint, next: GraphPoint) => {
      const count = usage.get(box)?.[side] ?? 0
      const along = side === 'top' || side === 'bottom' ? 'y' : 'x'
      const across = along === 'x' ? 'y' : 'x'
      const shift = 18 * count * Math.sign(next[across] - bend[across])
      if (!count || Math.abs(shift) * 2 >= distance(bend, next) || distance(port, bend) < 30) return [bend]
      const split = { ...port, [along]: port[along] + Math.sign(bend[along] - port[along]) * 16 }
      return [split, { ...split, [across]: split[across] + shift }, { ...bend, [across]: bend[across] + shift }]
    }
    const head = branch(a, sourceSide, points[0]!, via[0]!, via[1]!)
    const tail = branch(b, targetSide, points.at(-1)!, via[1]!, via[0]!)
    if (head.length > 1 || tail.length > 1) submit([points[0]!, ...head, ...tail.reverse(), points.at(-1)!])
  }
  for (const [axis, cross, extent, low, high] of [
    ['x', 'y', 'width', 'left', 'right'], ['y', 'x', 'height', 'top', 'bottom'],
  ] as const) {
    const forward = center(a)[axis] < center(b)[axis]
    const start = forward ? high : low, end = forward ? low : high
    const from = attach(a, start), to = attach(b, end)
    const gap = (to[axis] - from[axis]) * (forward ? 1 : -1)
    const via = (lane: number) => [{ ...from, [axis]: lane }, { ...to, [axis]: lane }]
    if (gap > 0) {
      if (from[cross] === to[cross]) add(start, end)
      else {
        const middle = (from[axis] + to[axis]) / 2
        add(start, end, ...via(middle))
        // A bend near either end leaves room for a label along the longer leg.
        const inset = Math.min(gap / 2, axis === 'x' ? 24 : size.height / 2 + 10)
        for (const point of [from, to]) add(start, end, ...via(point[axis] + Math.sign(middle - point[axis]) * inset))
        const turn = axis === 'x' ? (from.y < to.y ? 'top' : 'bottom') : (from.x < to.x ? 'left' : 'right')
        if (Math.abs(from[cross] - to[cross]) > b[axis === 'x' ? 'height' : 'width'] / 2) add(start, turn, { ...from, [axis]: center(b)[axis] })
      }
    }
    if (from[cross] !== to[cross]) {
      const lane = size[extent] + 20
      const depth = Math.max(2, ...[a, b].flatMap(box => [low, high].map(side => (usage.get(box)?.[side] ?? 0) + 1)))
      for (let i = 0; i < depth; i++) {
        const margin = (i + 0.5) * lane + 10
        add(low, low, ...via(Math.min(a[axis], b[axis]) - margin))
        add(high, high, ...via(Math.max(a[axis] + a[extent], b[axis] + b[extent]) + margin))
      }
    }
  }
  return choices.sort((a, b) => a.length - b.length || a.points.length - b.points.length)
}

export function routedPath(route: RelationRoute, source: GraphPoint, target: GraphPoint) {
  // Handles project beyond the box by a few pixels. Use the rendered ends so
  // the arrow and the interactive path terminate at the same real handle.
  return [source, ...route.points.slice(1, -1), target]
    .map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')
}

export function facingPorts(a: Box, b: Box) {
  const { sourceSide, targetSide } = connections(a, b, { width: 0, height: 0 })[0] ?? { sourceSide: 'right', targetSide: 'left' }
  return { sourceSide, targetSide }
}

const extent = (line: Box) => line.width + line.height

export function supportsFixedRoute(link: RelationLayoutLink) {
  return link.source !== link.target && link.labels.length <= 1 && link.labels.every(label => label.placement === 'CENTER')
}

/** Fold consecutive records into rows. Try either alignment of the last
 * partial row. Prefer fewer line conflicts, then readable scale, then length.
 * Loops, crowded junctions and other constrained cases retain ELK routing. */
function foldedLayout(nodes: Array<GraphSize & { id: string }>, links: RelationLayoutLink[], aspect: number) {
  if (!nodes.length || !links.length || !links.every(supportsFixedRoute)) return
  const width = Math.max(...nodes.map(n => n.width)), height = Math.max(...nodes.map(n => n.height))
  const dx = width + Math.max(40, ...links.map(l => l.labels[0]?.width ?? 0)) + 40
  const dy = height + Math.max(24, ...links.map(l => l.labels[0]?.height ?? 0)) + 48
  const ideal = Math.max(1, Math.min(nodes.length, Math.round(Math.sqrt(nodes.length * aspect * dy / dx))))
  const layouts: Array<{ graph: ElkNode; conflicts: number; span: number; length: number }> = []
  for (const columns of [ideal, ideal + 1, ideal - 1]) {
    if (columns < 1 || columns > nodes.length) continue
    const remainder = nodes.length % columns
    for (const alignEnd of remainder ? [false, true] : [false]) {
      const graph = relationLayoutInput(nodes, links)
      const positions = new Map<string, Box>()
      graph.children!.forEach((node, i) => {
        const row = Math.floor(i / columns)
        const reverse = i >= nodes.length - remainder ? alignEnd : row % 2 === 1
        node.x = (reverse ? columns - 1 - i % columns : i % columns) * dx + (width - node.width!) / 2
        node.y = row * dy + (height - node.height!) / 2
        positions.set(nodes[i]!.id, node as Box)
      })
      const score = routeFold(graph, positions, links)
      if (!score) continue
      const bounds = relationBounds(graph)!
      layouts.push({ graph: { ...graph, width: bounds.width, height: bounds.height }, ...score,
        span: Math.max(bounds.width / aspect, bounds.height) })
    }
  }
  return layouts.sort((a, b) => a.conflicts - b.conflicts || a.span - b.span || a.length - b.length)[0]?.graph
}

/** Route live, measured rectangles without moving records. No graph-specific
 * label semantics here: callers supply the text boxes that really exist.
 * A blocked link can keep its native fallback without erasing other routes. */
export function routeFixedGraph(positions: ReadonlyMap<string, Box>, links: RelationLayoutLink[]) {
  const boxes = [...positions.values()], tracks: Box[] = []
  const routes = new Map<string, RelationRoute>()
  const usage = new Map<Box, Partial<Record<RelationSide, number>>>()
  let conflicts = 0, length = 0
  const pending = links.flatMap(link => {
    const a = positions.get(link.source), b = positions.get(link.target)
    if (!a || !b || a === b || !supportsFixedRoute(link)) return []
    return [{ link, a, b, distance: distance(center(a), center(b)) }]
  })
  for (const { link, a, b } of pending.sort((u, v) => u.distance - v.distance)) {
    const label = link.labels[0], size = label ?? { width: 0, height: 0 }
    const choices = connections(a, b, size, usage).flatMap(choice => {
      if ((link.sourceSide && choice.sourceSide !== link.sourceSide) || (link.targetSide && choice.targetSide !== link.targetSide)) return []
      const path = segments(choice.points)
      if (path.some((line, i) => boxes.some(box => !(box === a && i === 0) && !(box === b && i === path.length - 1) && touches(line, box, 6)))) return []
      let hits = 0
      for (const line of path) for (const track of tracks) {
        if (!touches(line, track, 6)) continue
        // A shared stroke obscures direction for its whole length. A crossing
        // only costs one junction, as does a short stem at a common handle.
        const overlap = Math.min(line.x + line.width, track.x + track.width) - Math.max(line.x, track.x)
          + Math.min(line.y + line.height, track.y + track.height) - Math.max(line.y, track.y)
        hits += 1 + Math.max(0, overlap - 12) / 12
      }
      return [{ ...choice, path, hits }]
    })
    for (const { points, sourceSide, targetSide, path, hits } of choices.sort((a, b) => a.hits - b.hits)) {
      const slot = label && labelSlot(path, size, boxes, tracks)
      if (label && !slot) continue
      const labels: Record<string, GraphPoint> = {}
      if (label && slot) { boxes.push(slot); labels[label.id] = center(slot) }
      routes.set(link.id, { sourceSide, targetSide, points, labels })
      for (const [node, side] of [[a, sourceSide], [b, targetSide]] as const) {
        const ports = usage.get(node) ?? {}
        ports[side] = (ports[side] ?? 0) + 1
        usage.set(node, ports)
      }
      tracks.push(...path)
      conflicts += hits
      length += path.reduce((sum, line) => sum + extent(line), 0)
      break
    }
  }
  return { routes, conflicts, length, bounds: graphBounds([...boxes, ...tracks]) }
}

/** Prefer the middle, then slide along the same leg to either side of
 * occupied space. Test the whole label, independent of the viewport zoom. */
function labelSlot(path: Box[], size: GraphSize, boxes: Box[], tracks: Box[]) {
  for (const line of [...path].sort((a, b) => extent(b) - extent(a))) {
    const axis = line.width ? 'x' : 'y'
    const step = (line.width ? size.width : size.height) / 2 + 6
    const middle = center(line)
    for (let shift = 0; shift <= extent(line) / 2 - Math.min(step, extent(line) / 2); shift += step) {
      for (const delta of shift ? [-shift, shift] : [0]) {
        const box = { x: middle.x - size.width / 2, y: middle.y - size.height / 2, width: size.width, height: size.height }
        box[axis] += delta
        if (!boxes.some(other => touches(box, other, 12)) && !tracks.some(track => touches(box, track, 6))) return box
      }
    }
  }
}

function routeFold(graph: ElkNode, positions: Map<string, Box>, links: RelationLayoutLink[]) {
  const { routes, conflicts, length } = routeFixedGraph(positions, links)
  if (routes.size !== links.length) return
  links.forEach((link, index) => {
    const { sourceSide, targetSide, points, labels } = routes.get(link.id)!
    const edge = graph.edges![index]!
    edge.sources = [`${relationNodeId(link.source)}:${sourceSide}`]
    edge.targets = [`${relationNodeId(link.target)}:${targetSide}`]
    edge.sections = [{ id: edge.id + ':0', incomingShape: edge.sources[0], outgoingShape: edge.targets[0],
      startPoint: points[0]!, endPoint: points.at(-1)!, bendPoints: points.slice(1, -1) }]
    for (const label of edge.labels ?? []) {
      const anchor = labels[label.id!]!
      label.x = anchor.x - label.width! / 2
      label.y = anchor.y - label.height! / 2
    }
  })
  return { conflicts, length }
}

export function relationBounds(graph: ElkNode) {
  const boxes = [...graph.children ?? [], ...(graph.edges ?? []).flatMap(edge =>
    [...edge.labels ?? [], ...segments(relationRoute(edge)?.points ?? [])])] as Box[]
  return graphBounds(boxes)
}

export function graphBounds(boxes: Box[]) {
  if (!boxes.length) return
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y))
  return { x, y, width: Math.max(...boxes.map(box => box.x + box.width)) - x,
    height: Math.max(...boxes.map(box => box.y + box.height)) - y }
}

/** ELK's wrapped routing can overlap annotations on converging or cyclic edges.
 * Prefer its compact layout only when every measured text box remains distinct;
 * otherwise retain the existing full-label layout, without changing Design data.
 */
export async function layoutRelationGraph(elk: Pick<ELK, 'layout'>, nodes: Array<GraphSize & { id: string }>, links: RelationLayoutLink[], aspectRatio = 1.6): Promise<ElkNode> {
  const folded = foldedLayout(nodes, links, aspectRatio)
  if (folded) return folded
  const input = relationLayoutInput(nodes, links)
  input.layoutOptions = { ...input.layoutOptions, 'elk.layered.wrapping.strategy': 'MULTI_EDGE', 'elk.aspectRatio': String(aspectRatio) }
  try {
    const result = await elk.layout(input)
    const boxes = [...result.children ?? [], ...(result.edges ?? []).flatMap(edge => edge.labels ?? [])]
    const positioned = boxes.every(box => [box.x, box.y, box.width, box.height].every(Number.isFinite))
    const overlaps = positioned && boxes.some((a, i) => boxes.slice(i + 1).some(b =>
      a.x! < b.x! + b.width! - 0.1 && a.x! + a.width! > b.x! + 0.1
      && a.y! < b.y! + b.height! - 0.1 && a.y! + a.height! > b.y! + 0.1))
    if (positioned && !overlaps && result.edges?.every(edge => edge.sections?.length === 1)) return result
  } catch { /* Some wrapped graph topologies are unsupported; use ordinary routing. */ }
  return elk.layout(relationLayoutInput(nodes, links))
}

export function relationRoute(edge: ElkExtendedEdge): RelationRoute | undefined {
  const section = edge.sections?.[0]
  if (!section) return
  const sourceSide = edge.sources[0]?.split(':').at(-1), targetSide = edge.targets[0]?.split(':').at(-1)
  if (!isRelationSide(sourceSide) || !isRelationSide(targetSide)) return
  return { sourceSide, targetSide, points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint],
    labels: Object.fromEntries((edge.labels ?? []).filter(label => label.id && label.x !== undefined && label.y !== undefined)
      .map(label => [label.id!, { x: label.x! + (label.width ?? 0) / 2, y: label.y! + (label.height ?? 0) / 2 }])) }
}
