'use strict';

// Deployment values belong to the consuming project. Empty API uses same-origin.
// Empty signalling URL uses ws(s)://<page-host>:8889, matching the UE dev server.
window.sceneBridgeConfig = {
  apiBase: '',
  signallingUrl: '',
  programStreamId: 'sports-program',
  multiviewStreamId: 'sports-multiview',
  pollIntervalMs: 1000,
  cameras: [
    { id: 'cam-ue-main', name: '主相机', ptz: false },
    { id: 'cam-ue-wide', name: '广角', ptz: true },
    { id: 'cam-ue-close', name: '近景', ptz: true },
    { id: 'cam-ue-baseline', name: '底线', ptz: true },
    { id: 'cam-ue-top', name: '俯视', ptz: true },
    { id: 'cam-ue-sideline', name: '侧线', ptz: true }
  ]
};
