  // Phone companion (off by default): { available, enabled, running, error, url, devices, pairing }.
  // Device keys never come here; pairing.qr is the QR code's rows of '0'/'1'.
  phone: () => ipcRenderer.invoke('phone:get'),
  setPhone: (on) => ipcRenderer.invoke('phone:set', on === true),
  phonePair: () => ipcRenderer.invoke('phone:pair'),
  phoneEndPair: () => ipcRenderer.invoke('phone:endPair'),
  phoneRemove: (id) => ipcRenderer.invoke('phone:remove', String(id)),
  onPhone: (cb) => {
    ipcRenderer.on('phone', (_event, info) => cb(info));
  },

