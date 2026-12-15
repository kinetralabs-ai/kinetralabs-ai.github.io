/* The one tabletop, defined once, in metres. Every renderer (the 2D pipeline canvas for Real, Reconstruct, Simulate
   and Train) reads this and only scales it to its own units, so the objects cannot drift apart.
   Axes: x to the right along the table, y up from the table top, z from the front edge into the scene.
   The proportions are those of the scan (the Real stage). */
(function () {
  'use strict';
  var T = {
    table: { x0: -1.071, x1: 0.714, depth: 0.536, thick: 0.029, height: 0.75 },
    crate: { x0: -0.336, x1: -0.079, h: 0.193, z0: 0.086, z1: 0.443 },
    cloth: { lenX: 0.571, lenZ: 0.336, thick: 0.0057 },
    sponge: { x0: 0.057, w: 0.2, h: 0.079, z0: 0.143, d: 0.214, radius: 0.012 },
    bead: { r: 0.0157, at: [[0.336, 0.214], [0.357, 0.257], [0.379, 0.193], [0.414, 0.293], [0.429, 0.236], [0.471, 0.179], [0.493, 0.271], [0.529, 0.221], [0.564, 0.314], [0.6, 0.207]] }
  };
  /* the scene in another unit: k units per metre */
  T.scaled = function (k) {
    var t = T.table, c = T.crate, s = T.sponge, b = T.bead, cl = T.cloth;
    return {
      TL: t.x0 * k, TE: t.x1 * k, TD: t.depth * k, TT: t.thick * k, TH: t.height * k,
      CX0: c.x0 * k, CX1: c.x1 * k, CH: c.h * k, CZ0: c.z0 * k, CZ1: c.z1 * k,
      CLX: cl.lenX * k, CLZ: cl.lenZ * k, CT: cl.thick * k,
      SX0: s.x0 * k, SPW: s.w * k, SPH: s.h * k, SZ0: s.z0 * k, SZD: s.d * k, SR: s.radius * k,
      BR: b.r * k, BEADS: b.at.map(function (p) { return [p[0] * k, p[1] * k]; })
    };
  };
  window.KLTable = T;
})();
