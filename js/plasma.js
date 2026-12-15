/* Kinetra Labs: the one heat colour scale used by every heatmap on the site (matplotlib "plasma").
   Shared by js/main.js (Simulate stage), js/scenes3d.js (uncertainty figure), js/heat.js (chart A) and
   src/hero3d.js (hero cloth). The same nine stops are the CSS variable --heat in style.css and the SVG
   gradients in index.html; change all of them together. */
(function () {
  'use strict';
  var HEX = ['0d0887', '4c02a1', '7e03a8', 'a92395', 'cc4778', 'e56b5d', 'f89540', 'fdc527', 'f0f921'];
  var STOPS = HEX.map(function (h) { return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; });
  var LUT = new Uint8Array(256 * 4);
  for (var i = 0; i < 256; i++) {
    var t = i / 255 * (STOPS.length - 1), k = Math.min(STOPS.length - 2, Math.floor(t)), f = t - k, a = STOPS[k], b = STOPS[k + 1];
    for (var c = 0; c < 3; c++) LUT[i * 4 + c] = Math.round(a[c] + (b[c] - a[c]) * f);
    LUT[i * 4 + 3] = 255;
  }
  /* v in 0..1 -> [r, g, b] in 0..255 */
  function rgb(v) { var j = Math.max(0, Math.min(255, Math.round(v * 255))) * 4; return [LUT[j], LUT[j + 1], LUT[j + 2]]; }
  window.KLHeat = { hex: HEX, stops: STOPS, lut: LUT, rgb: rgb };
})();
