const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('kaytomDesktop', {
  platform: process.platform,
  version: process.versions.electron,
})

contextBridge.exposeInMainWorld('kaytomSecure', {
  get: (key) => ipcRenderer.invoke('kaytom:secure:get', key),
  set: (key, value) => ipcRenderer.invoke('kaytom:secure:set', key, value),
  remove: (key) => ipcRenderer.invoke('kaytom:secure:remove', key),
  setContentProtection: (enabled) => ipcRenderer.invoke('kaytom:privacy:set', enabled),
})

contextBridge.exposeInMainWorld('kaytomMediaDisk', {
  ensureFolders: () => ipcRenderer.invoke('kaytom:media:ensureFolders'),
  saveMedia: (options) => ipcRenderer.invoke('kaytom:media:save', options),
  streamChunk: (options) => ipcRenderer.invoke('kaytom:media:streamChunk', options),
  commitStream: (options) => ipcRenderer.invoke('kaytom:media:commitStream', options),
  cancelStream: (options) => ipcRenderer.invoke('kaytom:media:cancelStream', options),
  openUri: (options) => ipcRenderer.invoke('kaytom:media:openUri', options),
})

contextBridge.exposeInMainWorld('kaytomRelay', {
  info: () => ipcRenderer.invoke('kaytom:relay:info'),
})

contextBridge.exposeInMainWorld('kaytomTomkay', {
  info: () => ipcRenderer.invoke('kaytom:tomkay:info'),
})

contextBridge.exposeInMainWorld('kaytomAppUpdate', {
  getVersion: () => ipcRenderer.invoke('kaytom:update:getVersion'),
  downloadAndRun: (url) => ipcRenderer.invoke('kaytom:update:downloadAndRun', url),
  onProgress: (callback) => {
    ipcRenderer.on('kaytom:update:progress', (_event, value) => callback(value))
  },
})

contextBridge.exposeInMainWorld('kaytomFirewall', {
  status: () => ipcRenderer.invoke('kaytom:firewall:status'),
  ensure: () => ipcRenderer.invoke('kaytom:firewall:ensure'),
})
