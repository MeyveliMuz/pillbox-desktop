import { contextBridge, ipcRenderer, webUtils } from 'electron'

// Arayüze açılan tek kapı. Arayüz doğrudan dosya sistemine ya da Node'a erişemez.
const api = {
  call: (method: string, ...args: unknown[]) => ipcRenderer.invoke('cab:call', method, args),
  app: (name: string, ...args: unknown[]) => ipcRenderer.invoke(`app:${name}`, ...args),
  onChanged: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('db-changed', handler)
    return () => { ipcRenderer.removeListener('db-changed', handler) }
  },
  pathForFile: (file: File) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
