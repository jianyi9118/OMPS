/* 组织与人员管理 → 请假管理 (v0.54): the page around O.perfLeaves (leaves.js) */
(function () {
  "use strict";
  var view = document.getElementById("view");
  view.style.display = "grid";
  view.style.gap = "12px";
  window.OMPS.perfLeaves.mount(view);
})();
