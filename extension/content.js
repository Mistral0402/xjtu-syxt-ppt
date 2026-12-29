(function () {
  'use strict';

  const Xjtu = window.Lecture2PptXjtu || window.Lecture2PptRunner;
  if (!Xjtu) return;

  // Automatically mount the persistent Lecture2PPT mini-window on rms-v5.xjtu.edu.cn
  if (Xjtu.isXjtuRmsHost && Xjtu.isXjtuRmsHost()) {
    Xjtu.mountXjtuAutoLauncher();
  }

  // Triggered by extension popup to open/expand the persistent mini-window or start immediately
  window.__runLecture2PptFastScan = async function (opts) {
    await Xjtu.runScannerPanel(opts || { expand: true });
  };
})();
