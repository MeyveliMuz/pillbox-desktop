import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, shell, Menu } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Cabinet } from '../core/cabinet.mjs'
import { readConfig, writeConfig } from '../core/paths.mjs'
import { indexDocuments } from '../core/pdftext.mjs'

// Ekler (fotoğraf, prospektüs PDF'i) arayüze ek://dosya/<göreli yol> adresiyle verilir.
protocol.registerSchemesAsPrivileged([
  { scheme: 'ek', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

// Arayüzün çağırabileceği dolap metotları (başka hiçbir şey çağrılamaz).
const ALLOWED = new Set([
  'summary', 'getSettings', 'setSettings', 'vocab',
  'listMedicines', 'getMedicine', 'createMedicine', 'updateMedicine', 'setInUse', 'archiveMedicine', 'unarchiveMedicine', 'deleteMedicine',
  'addBoxes', 'updateBox', 'openBox', 'useFromBox', 'finishBox', 'discardBox', 'restoreBox', 'deleteBox', 'expiryList',
  'getCategories', 'createCategory', 'updateCategory', 'deleteCategory',
  'getLocations', 'createLocation', 'updateLocation', 'deleteLocation',
  'addAttachment', 'removeAttachment', 'setCover',
  'addDocument', 'updateDocument', 'removeDocument', 'searchDocuments',
  'importMedicines'
])

const TITLEBAR = {
  light: { color: '#3a2a18', symbolColor: '#ecdcc6' },
  dark: { color: '#0c0a08', symbolColor: '#dccfbf' }
}

let cab: Cabinet
let win: BrowserWindow | null = null
let lastVersion = -1

function openCabinet() {
  cab = new Cabinet()
  lastVersion = Number(cab.dataVersion())
}

function themeSetting(): 'dark' | 'light' | 'system' {
  const t = readConfig().theme
  return t === 'dark' || t === 'system' ? t : 'light'
}

function effectiveTheme(): 'dark' | 'light' {
  const t = themeSetting()
  if (t !== 'system') return t
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

function createWindow() {
  const theme = effectiveTheme()
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 660,
    title: 'Ecza Dolabı',
    backgroundColor: theme === 'dark' ? '#110f0c' : '#f0eeeb',
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...TITLEBAR[theme], height: 40 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })
  win.once('ready-to-show', () => win?.show())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://localhost') && !url.startsWith('file://')) e.preventDefault()
  })
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win?.webContents.toggleDevTools()
  })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(path.join(__dirname, '../renderer/index.html'))
  win.on('closed', () => { win = null })
}

function notifyChanged() {
  win?.webContents.send('db-changed')
}

// Metni henüz çıkarılmamış prospektüsleri arka planda işler (yeni PDF eklenince ve açılışta).
let indexing = false
let indexAgain = false
async function indexPending() {
  if (indexing) { indexAgain = true; return }
  indexing = true
  try {
    do {
      indexAgain = false
      const done = await indexDocuments(cab)
      if (done.length) notifyChanged()
    } while (indexAgain)
  } catch (err) {
    console.error('Prospektüs metni çıkarılamadı:', err)
  } finally {
    indexing = false
  }
}

function registerIpc() {
  ipcMain.handle('cab:call', (_e, method: string, args: unknown[]) => {
    if (!ALLOWED.has(method)) return { ok: false, error: `İzin verilmeyen işlem: ${method}` }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = (cab as any)[method](...(args || []))
      if (method === 'addDocument' || method === 'importMedicines') void indexPending()
      return { ok: true, data }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('app:getSettings', () => ({
    ...readConfig(),
    theme: themeSetting(),
    paths: cab.paths,
    version: app.getVersion(),
    cliCommand: 'npm run cli -- yardim'
  }))

  ipcMain.handle('app:setTheme', (_e, theme: 'dark' | 'light' | 'system') => {
    writeConfig({ theme })
    nativeTheme.themeSource = theme
    win?.setTitleBarOverlay({ ...TITLEBAR[effectiveTheme()], height: 40 })
    return effectiveTheme()
  })

  ipcMain.handle('app:pickFiles', async (_e, kind: 'pdf' | 'photo' | 'any') => {
    if (!win) return []
    const filters = kind === 'pdf'
      ? [{ name: 'PDF', extensions: ['pdf'] }]
      : kind === 'photo'
        ? [{ name: 'Fotoğraf', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'] }]
        : [{ name: 'Fotoğraf ve belgeler', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'pdf'] }, { name: 'Tüm dosyalar', extensions: ['*'] }]
    const r = await dialog.showOpenDialog(win, {
      title: kind === 'pdf' ? 'Prospektüs PDF’i seç' : 'Dosya seç',
      properties: ['openFile', 'multiSelections'],
      filters
    })
    return r.canceled ? [] : r.filePaths
  })

  ipcMain.handle('app:openFile', (_e, fileName: string) => shell.openPath(cab.attachmentAbsPath(fileName)))
  ipcMain.handle('app:showFile', (_e, fileName: string) => shell.showItemInFolder(cab.attachmentAbsPath(fileName)))
  ipcMain.handle('app:openExternal', (_e, url: string) => {
    if (/^https:\/\//i.test(url)) return shell.openExternal(url)
  })
  ipcMain.handle('app:openDataDir', () => shell.openPath(cab.paths.dataDir))

  ipcMain.handle('app:backup', async (_e, chooseFolder: boolean) => {
    let dest: string | undefined
    if (chooseFolder && win) {
      const r = await dialog.showOpenDialog(win, { title: 'Yedeğin kaydedileceği klasör', properties: ['openDirectory', 'createDirectory'] })
      if (r.canceled || !r.filePaths[0]) return null
      dest = r.filePaths[0]
    }
    const dir = cab.backup(dest)
    shell.showItemInFolder(path.join(dir, 'ecza.db'))
    return dir
  })

  // copy=true: mevcut verileri yeni klasöre taşı. copy=false: seçilen klasördeki dolabı aç (yoksa boş başla).
  ipcMain.handle('app:changeDataDir', async (_e, copy: boolean) => {
    if (!win) return null
    const r = await dialog.showOpenDialog(win, { title: 'Veri klasörü seç', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    const target = r.filePaths[0]
    if (path.resolve(target) === path.resolve(cab.paths.dataDir)) return cab.paths
    const targetDb = path.join(target, 'ecza.db')
    if (copy) {
      if (fs.existsSync(targetDb)) throw new Error('Seçilen klasörde zaten bir ecza.db var. Onu açmak için "Klasördeki dolabı aç" seçeneğini kullanın.')
      cab.db.exec(`VACUUM INTO '${targetDb.replace(/'/g, "''")}'`)
      if (fs.existsSync(cab.paths.attachmentsDir)) fs.cpSync(cab.paths.attachmentsDir, path.join(target, 'ekler'), { recursive: true })
    }
    cab.close()
    writeConfig({ dataDir: target })
    openCabinet()
    notifyChanged()
    return cab.paths
  })
}

function registerProtocol() {
  protocol.handle('ek', (req) => {
    const url = new URL(req.url)
    const rel = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
    const root = path.resolve(cab.paths.attachmentsDir)
    const abs = path.resolve(root, rel)
    if (!abs.startsWith(root + path.sep)) return new Response('Erişim yok', { status: 403 })
    return net.fetch(pathToFileURL(abs).toString())
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus() }
  })
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    nativeTheme.themeSource = themeSetting()
    openCabinet()
    registerProtocol()
    registerIpc()
    createWindow()
    void indexPending()
    // Komut satırı aracı (Claude) veritabanını değiştirirse arayüzü yenile.
    setInterval(() => {
      try {
        const v = Number(cab.dataVersion())
        if (v !== lastVersion) { lastVersion = v; notifyChanged(); void indexPending() }
      } catch { /* veri klasörü değişirken kısa süre kapalı olabilir */ }
    }, 1500)
  })
  app.on('window-all-closed', () => {
    cab?.close()
    app.quit()
  })
}
