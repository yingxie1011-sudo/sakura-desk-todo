const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  load: () => ipcRenderer.invoke('state:load'),
  save: (state) => ipcRenderer.invoke('state:save', state),
  nudge: (dx, dy) => ipcRenderer.send('window:nudge', { dx, dy }),
  collapse: (collapsed) => ipcRenderer.invoke('window:collapse', collapsed),
  close: () => ipcRenderer.invoke('window:close'),
  exportTodos: (payload) => ipcRenderer.invoke('todo:export', payload),
  importTodos: () => ipcRenderer.invoke('todo:import'),
});
