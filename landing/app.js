"use strict";
(function () {
  var pre = document.getElementById("art");
  var W = 96, H = 26, ramp = " .:oO0";
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var t = 0;
  function frame() {
    var bx = [
      [0.30 + 0.05 * Math.sin(t * 0.7), 0.62 + 0.08 * Math.sin(t * 0.9), 0.20, 0.30],
      [0.70 + 0.04 * Math.cos(t * 0.6), 0.36 + 0.09 * Math.sin(t * 1.1), 0.15, 0.24],
      [0.50 + 0.10 * Math.sin(t * 0.4), 0.52 + 0.06 * Math.cos(t * 0.8), 0.07, 0.12]
    ];
    var rows = [];
    for (var y = 0; y < H; y++) {
      var line = "";
      for (var x = 0; x < W; x++) {
        var px = x / W, py = y / H, f = 0;
        for (var i = 0; i < bx.length; i++) {
          var dx = (px - bx[i][0]) / bx[i][2], dy = (py - bx[i][1]) / bx[i][3];
          f += Math.exp(-(dx * dx + dy * dy) * 1.6);
        }
        var k = Math.min(ramp.length - 1, Math.floor(f * (ramp.length - 1) * 0.95));
        line += ramp[k];
      }
      rows.push(line);
    }
    pre.textContent = rows.join("\n");
    if (!reduce) { t += 0.045; setTimeout(function () { requestAnimationFrame(frame); }, 70); }
  }
  frame();
})();
