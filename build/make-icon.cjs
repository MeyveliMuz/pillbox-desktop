// Uygulama ikonunu (build/icon.png, 512×512) SVG'den üretir. Çalıştırma:
//   node_modules\electron\dist\electron.exe build\make-icon.cjs
// Renkler tasarım seçimindeki "Amber Şişe" paletinden.
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const SIZE = 512
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#523c22"/><stop offset="1" stop-color="#2e2112"/>
    </linearGradient>
    <clipPath id="cap"><rect x="-70" y="-170" width="140" height="340" rx="70"/></clipPath>
  </defs>
  <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#bg)"/>
  <g transform="translate(256 256) rotate(45)">
    <g clip-path="url(#cap)">
      <rect x="-70" y="-170" width="140" height="170" fill="#f6b863"/>
      <rect x="-70" y="0" width="140" height="170" fill="#f6e6d0"/>
    </g>
    <rect x="-70" y="-170" width="140" height="340" rx="70" fill="none" stroke="#ecdcc6" stroke-width="10"/>
    <line x1="-70" y1="0" x2="70" y2="0" stroke="#3a2a18" stroke-width="10"/>
    <rect x="-44" y="-140" width="22" height="90" rx="11" fill="#ffffff" opacity=".45"/>
  </g>
</svg>`

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: SIZE, height: SIZE, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
    `<html><body style="margin:0;background:transparent">${svg}</body></html>`
  ))
  await new Promise((r) => setTimeout(r, 300))
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE })
  const out = path.join(__dirname, 'icon.png')
  fs.writeFileSync(out, img.resize({ width: SIZE, height: SIZE }).toPNG())
  console.log('yazıldı', out)
  app.quit()
})
