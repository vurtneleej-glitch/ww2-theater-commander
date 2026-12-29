import type { MapNode } from '../types/engine';

/**
 * Pure, campaign-agnostic axial hex grid utilities (pointy-top orientation).
 * Zero scenario hardcoding: any scenario using (q, r) coordinates automatically
 * derives its 6-way adjacency graph, hex distances, and shortest-path routing.
 */

export const HEX_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

export function hexKey(q: number, r: number): string {
  return `${q},${r}`;
}

/**
 * Converts odd-r offset coordinates (col, row) to axial coordinates (q, r)
 * for neat rectangular wargame maps (pointy-top hexes).
 */
export function offsetToAxial(col: number, row: number): { q: number; r: number } {
  const q = col - (row - (row & 1)) / 2;
  const r = row;
  return { q, r };
}

export function hexDistance(
  a: { q: number; r: number },
  b: { q: number; r: number }
): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

export function getNodeDistance(a: MapNode, b: MapNode): number {
  if (a.q !== undefined && a.r !== undefined && b.q !== undefined && b.r !== undefined) {
    return hexDistance({ q: a.q, r: a.r }, { q: b.q, r: b.r });
  }
  return Infinity;
}

/**
 * Populates `neighbors` on every node with axial (q, r) coordinates using
 * standard 6-neighbor hex adjacency. Non-hex nodes keep their explicit neighbors.
 */
export function populateHexNeighbors(nodes: MapNode[]): MapNode[] {
  const byCoord = new Map<string, MapNode>();
  for (const node of nodes) {
    if (node.q !== undefined && node.r !== undefined) {
      byCoord.set(hexKey(node.q, node.r), node);
    }
  }

  return nodes.map((node) => {
    if (node.q === undefined || node.r === undefined) return node;
    const adj: string[] = [];
    for (const [dq, dr] of HEX_DIRECTIONS) {
      const nb = byCoord.get(hexKey(node.q + dq, node.r + dr));
      if (nb) adj.push(nb.id);
    }
    return { ...node, neighbors: adj };
  });
}

/**
 * Returns a map of nodeId -> distance for all nodes within `range` hexes
 * (uses axial hex distance when coordinates exist, otherwise falls back to BFS hops).
 */
export function getNodesInHexRange(
  originNodeId: string,
  range: number,
  nodesById: Record<string, MapNode>
): Map<string, number> {
  const origin = nodesById[originNodeId];
  const result = new Map<string, number>();
  if (!origin) return result;

  if (origin.q !== undefined && origin.r !== undefined) {
    for (const node of Object.values(nodesById)) {
      if (node.q === undefined || node.r === undefined) continue;
      const d = hexDistance({ q: origin.q, r: origin.r }, { q: node.q, r: node.r });
      if (d <= range) {
        result.set(node.id, d);
      }
    }
    return result;
  }

  // Fallback to graph BFS for legacy non-hex scenarios
  result.set(originNodeId, 0);
  const queue: { id: string; dist: number }[] = [{ id: originNodeId, dist: 0 }];
  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    if (curr.dist >= range) continue;
    const node = nodesById[curr.id];
    if (!node) continue;
    for (const nId of node.neighbors) {
      if (result.has(nId) || !nodesById[nId]) continue;
      result.set(nId, curr.dist + 1);
      queue.push({ id: nId, dist: curr.dist + 1 });
    }
  }
  return result;
}

/**
 * Computes shortest passable hex/graph path from `startId` to `goalId`,
 * returning the list of nodeIds to step through (EXCLUDING `startId`, INCLUDING `goalId`).
 * Returns `[]` if unreachable or if `startId === goalId`.
 */
export function findShortestPath(
  startId: string,
  goalId: string,
  nodesById: Record<string, MapNode>,
  isPassable: (node: MapNode) => boolean
): string[] {
  if (startId === goalId) return [];
  const goal = nodesById[goalId];
  if (!goal || !isPassable(goal)) return [];

  const prev = new Map<string, string>();
  const visited = new Set<string>([startId]);
  const queue: string[] = [startId];

  let head = 0;
  while (head < queue.length) {
    const currId = queue[head++];
    if (currId === goalId) {
      const path: string[] = [];
      let step: string | undefined = goalId;
      while (step && step !== startId) {
        path.push(step);
        step = prev.get(step);
      }
      path.reverse();
      return path;
    }

    const curr = nodesById[currId];
    if (!curr) continue;
    for (const nId of curr.neighbors) {
      if (visited.has(nId)) continue;
      const nb = nodesById[nId];
      if (!nb || !isPassable(nb)) continue;
      visited.add(nId);
      prev.set(nId, currId);
      queue.push(nId);
    }
  }

  return [];
}

/**
 * Returns all passable nodeIds reachable from `startId` (excluding `startId`).
 */
export function getReachableNodeIds(
  startId: string,
  nodesById: Record<string, MapNode>,
  isPassable: (node: MapNode) => boolean
): Set<string> {
  const visited = new Set<string>([startId]);
  const result = new Set<string>();
  const queue: string[] = [startId];

  let head = 0;
  while (head < queue.length) {
    const currId = queue[head++];
    const curr = nodesById[currId];
    if (!curr) continue;
    for (const nId of curr.neighbors) {
      if (visited.has(nId)) continue;
      const nb = nodesById[nId];
      if (!nb || !isPassable(nb)) continue;
      visited.add(nId);
      result.add(nId);
      queue.push(nId);
    }
  }

  return result;
}

/**
 * Pointy-top axial coordinate to SVG pixel center.
 */
export function hexToPixel(q: number, r: number, size: number): { x: number; y: number } {
  const x = size * (Math.sqrt(3) * q + (Math.sqrt(3) / 2) * r);
  const y = size * ((3 / 2) * r);
  return { x, y };
}

/**
 * Returns SVG polygon `points` string for a pointy-top hex centered at (cx, cy).
 */
export function hexPolygonPoints(cx: number, cy: number, size: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    const px = cx + size * Math.cos(angle);
    const py = cy + size * Math.sin(angle);
    pts.push(`${px.toFixed(2)},${py.toFixed(2)}`);
  }
  return pts.join(' ');
}

export function formatHexCoord(node: MapNode): string {
  if (node.q === undefined || node.r === undefined) return node.id;
  // Convert back to human-friendly odd-r col/row label like A1, D4
  const col = node.q + (node.r - (node.r & 1)) / 2;
  const row = node.r;
  const colChar = String.fromCharCode(65 + Math.max(0, Math.min(25, col)));
  return `${colChar}${row + 1}`;
}

export function isHexScenario(nodes: MapNode[]): boolean {
  return nodes.length > 0 && nodes.every((n) => n.q !== undefined && n.r !== undefined);
}
