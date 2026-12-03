const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  sources: () => ipcRenderer.invoke('sources'),
  select: id => ipcRenderer.invoke('select', id),
  audioStart: (mode, target) => ipcRenderer.invoke('audio-start', mode, target),
  audioStop: id => ipcRenderer.invoke('audio-stop', id),
  onPcm: cb => ipcRenderer.on('pcm', (_e, id, data) => cb(id, data)),
  onRemote: cb => ipcRenderer.on('remote', (_e, cmd) => cb(cmd)),
  remoteState: s => ipcRenderer.send('remote-state', s),
  onUpdate: cb => ipcRenderer.on('update', (_e, info) => cb(info)), // { version }: scaricato e pronto
  installUpdate: () => ipcRenderer.invoke('update-install'),
});
