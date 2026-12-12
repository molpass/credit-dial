import { contextBridge, ipcRenderer } from 'electron';
import type { Api, CardView } from '../shared/types';

// The only bridge between the pages and the main process. Secrets never cross it towards a page.
const api: Api = {
  getStrings: () => ipcRenderer.invoke('strings'),
  getCards: () => ipcRenderer.invoke('cards'),
  refresh: () => ipcRenderer.invoke('refresh'),
  onCards: (cb) => {
    ipcRenderer.on('cards', (_event, cards: CardView[]) => cb(cards));
  },
  openSettings: (tab) => ipcRenderer.invoke('openSettings', tab),
  quit: () => ipcRenderer.invoke('quit'),
  getSettings: () => ipcRenderer.invoke('getSettings'),
  saveSettings: (s) => ipcRenderer.invoke('saveSettings', s),
  setApiKey: (id, key) => ipcRenderer.invoke('setApiKey', id, key),
  clearSecret: (id, everything) => ipcRenderer.invoke('clearSecret', id, everything === true),
  login: (id) => ipcRenderer.invoke('login', id),
  resize: (height) => ipcRenderer.invoke('resize', height),
  openExternal: (url) => ipcRenderer.invoke('openExternal', url),
  getUpdate: () => ipcRenderer.invoke('getUpdate'),
  openDiagnostics: () => ipcRenderer.invoke('openDiagnostics'),
};

contextBridge.exposeInMainWorld('creditDial', api);
