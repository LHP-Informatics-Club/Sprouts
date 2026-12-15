/*
 * Planar-map analysis of a Sprouts position, shared by the browser and the server.
 *
 * A position is { spots, lines }:
 *   spots[i] = { x, y, d }        d = number of line ends attached (a spot allows 3)
 *   lines[k] = { p, a, b }        p = polyline [[x, y], …] from spot a to spot b
 *
 * In the browser this file defines the globals lives / faceSets / movesLeft;
 * in Node it is a CommonJS module (required by server/game.js).
 */
(function (globalScope) {

  /** How many more line ends a spot can take. */
  function lives(spot) {
    return 3 - spot.d;
  }

  /**
   * Exact face structure of the drawing (no pixels): walks every face of the planar map and
   * returns Map(faceId → Set of spot indices on that face's boundary). Isolated spots and
   * whole components are placed into the face that encloses them.
   */
  function faceSets(spots, lines) {
    // 1. Two half-edges per line, one leaving each end. Half-edge i and i^1 are twins.
    const halfEdges = [];
    lines.forEach((line) => [0, 1].forEach((dir) => {
      const P = dir ? line.p.slice().reverse() : line.p;
      halfEdges.push({
        u: dir ? line.b : line.a,                                  // spot it leaves from
        P,                                                         // its points, in walking order
        ang: Math.atan2(P[1][1] - P[0][1], P[1][0] - P[0][0]),     // direction it leaves at
      });
    }));

    // 2. Around every spot, its outgoing half-edges sorted by angle.
    const rotation = spots.map(() => []);
    halfEdges.forEach((h, i) => rotation[h.u].push(i));
    rotation.forEach((r) => r.sort((a, b) => halfEdges[a].ang - halfEdges[b].ang));

    // Next half-edge along the same face: arrive through the twin, turn to the neighbour.
    const next = (i) => {
      const r = rotation[halfEdges[i ^ 1].u];
      return r[(r.indexOf(i ^ 1) + r.length - 1) % r.length];
    };

    // 3. Walk every boundary cycle; record its spots, outline polygon and signed area.
    const cycles = [];
    const seen = new Array(halfEdges.length).fill(false);
    halfEdges.forEach((h, i) => {
      if (seen[i]) return;
      const cycle = { spots: new Set(), poly: [], area: 0 };
      let j = i;
      do {
        seen[j] = true;
        cycle.spots.add(halfEdges[j].u);
        halfEdges[j].P.forEach((q) => cycle.poly.push(q));
        j = next(j);
      } while (j != i);
      for (let a = 0; a < cycle.poly.length; a++) {
        const p = cycle.poly[a], q = cycle.poly[(a + 1) % cycle.poly.length];
        cycle.area += p[0] * q[1] - q[0] * p[1];
      }
      cycle.area /= 2;
      cycles.push(cycle);
    });

    // 4. Connected components of the drawing (union-find over the lines).
    const parent = spots.map((_, i) => i);
    const find = (x) => (parent[x] == x ? x : (parent[x] = find(parent[x])));
    lines.forEach((l) => { parent[find(l.a)] = find(l.b); });

    const components = new Map();   // root spot → indices of its cycles
    spots.forEach((_, i) => { if (find(i) == i) components.set(i, []); });
    cycles.forEach((c, i) => {
      c.comp = find([...c.spots][0]);
      components.get(c.comp).push(i);
    });

    // 5. Which face of the rest of the drawing encloses a component (-1 = the outside).
    const inside = (pt, poly) => {
      let c = false;
      for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
        const p = poly[a], q = poly[b];
        if ((p[1] > pt[1]) != (q[1] > pt[1]) && pt[0] < (q[0] - p[0]) * (pt[1] - p[1]) / (q[1] - p[1]) + p[0]) c = !c;
      }
      return c;
    };
    const hostFace = (root) => {
      const pt = [spots[root].x, spots[root].y];
      let best = -1;
      cycles.forEach((c, i) => {
        if (c.comp != root && c.area > 1e-6 && inside(pt, c.poly) && (best < 0 || c.area < cycles[best].area)) best = i;
      });
      return best;
    };

    // 6. Collect the spots of every face. A component's outer cycle (smallest signed area)
    //    belongs to the face that hosts the component.
    const faces = new Map();
    const add = (face, spot) => {
      if (!faces.has(face)) faces.set(face, new Set());
      faces.get(face).add(spot);
    };
    components.forEach((ids, root) => {
      const host = hostFace(root);
      let outer = -1;
      ids.forEach((i) => { if (outer < 0 || cycles[i].area < cycles[outer].area) outer = i; });
      if (!ids.length) add(host, root);   // a lone spot
      ids.forEach((i) => {
        const face = i == outer ? host : i;
        cycles[i].spots.forEach((s) => add(face, s));
      });
    });
    return faces;
  }

  /**
   * Can the player to move still move? True if some face touches two spots that still have
   * a life, or one spot that has two (it can loop back to itself).
   */
  function movesLeft(spots, lines) {
    for (const set of faceSets(spots, lines).values()) {
      let live = 0;
      for (const s of set) {
        const l = lives(spots[s]);
        if (l > 1) return true;
        if (l > 0) live++;
      }
      if (live > 1) return true;
    }
    return false;
  }

  const api = { lives, faceSets, movesLeft };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else Object.assign(globalScope, api);

})(typeof globalThis !== 'undefined' ? globalThis : this);
