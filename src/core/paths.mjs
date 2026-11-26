// Uygulama ile komut satırı aracının ortak kullandığı dosya yolları.
// Ayar dosyası sabit bir yerde durur; veri klasörü (ecza.db + ekler) ayarlardan değiştirilebilir.
// Elektronik Envanter uygulamasından tamamen ayrı bir klasör ve ayar dosyası kullanılır.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const APP_DIR_NAME = 'EczaDolabi'

export function configDir() {
  const base = process.env.APPDATA || path.join(os.homedir(), '.config')
  return path.join(base, APP_DIR_NAME)
}

export function configPath() {
  return path.join(configDir(), 'config.json')
}

export function defaultDataDir() {
  return path.join(os.homedir(), 'Documents', APP_DIR_NAME)
}

/** @returns {{ dataDir: string, theme?: string, [k: string]: unknown }} */
export function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'))
    return { dataDir: defaultDataDir(), ...raw }
  } catch {
    return { dataDir: defaultDataDir() }
  }
}

/** @param {Record<string, unknown>} patch */
export function writeConfig(patch) {
  const next = { ...readConfig(), ...patch }
  fs.mkdirSync(configDir(), { recursive: true })
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2), 'utf8')
  return next
}

/** Veri klasöründeki dosyaların yolları. `override` verilirse ayar dosyası yerine o kullanılır. */
export function dataPaths(override) {
  const dataDir = override || process.env.ECZA_DATA_DIR || readConfig().dataDir
  return {
    dataDir,
    dbPath: path.join(dataDir, 'ecza.db'),
    attachmentsDir: path.join(dataDir, 'ekler'),
    backupsDir: path.join(dataDir, 'yedekler')
  }
}
