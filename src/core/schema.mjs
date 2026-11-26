// Veritabanı şeması. Her sürüm PRAGMA user_version ile takip edilir; yeni değişiklik = yeni migration.

export const MIGRATIONS = [
  // 1: ilk şema
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE categories (
    id        INTEGER PRIMARY KEY,
    parent_id INTEGER REFERENCES categories(id) ON DELETE RESTRICT,
    name      TEXT NOT NULL,
    sort      INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_categories_parent ON categories(parent_id);

  CREATE TABLE locations (
    id        INTEGER PRIMARY KEY,
    parent_id INTEGER REFERENCES locations(id) ON DELETE RESTRICT,
    name      TEXT NOT NULL,
    sort      INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_locations_parent ON locations(parent_id);

  -- Bir ilaç = bir ürün (ad + güç + form). Aynı ilacın birden çok kutusu boxes tablosunda.
  CREATE TABLE medicines (
    id                INTEGER PRIMARY KEY,
    name              TEXT NOT NULL,
    active_ingredient TEXT,
    strength          TEXT,
    form              TEXT,
    pack_size         REAL CHECK (pack_size IS NULL OR pack_size > 0),
    unit              TEXT NOT NULL DEFAULT 'tablet',
    barcode           TEXT,
    manufacturer      TEXT,
    atc_code          TEXT,
    category_id       INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    location_id       INTEGER REFERENCES locations(id) ON DELETE SET NULL,
    in_use            INTEGER NOT NULL DEFAULT 0 CHECK (in_use IN (0,1)),
    in_use_since      TEXT,
    in_use_reason     TEXT,
    rx_doctor         TEXT,
    rx_number         TEXT,
    rx_date           TEXT,
    rx_type           TEXT,
    notes             TEXT,
    archived_at       TEXT,
    cover_attachment_id INTEGER,
    created_at        TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    updated_at        TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX idx_med_barcode ON medicines(barcode);
  CREATE INDEX idx_med_location ON medicines(location_id);
  CREATE INDEX idx_med_category ON medicines(category_id);

  -- Her satır bir fiziksel kutu (şişe, tüp). Karekoddaki seri numarası kutuyu tekil yapar.
  -- state: kapali | acik | bitti (kullanılıp bitti) | atildi (SKT geçti ya da bozuldu, atıldı)
  CREATE TABLE boxes (
    id                 INTEGER PRIMARY KEY,
    medicine_id        INTEGER NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    lot_no             TEXT,
    serial_no          TEXT,
    expiry_date        TEXT,
    state              TEXT NOT NULL DEFAULT 'kapali' CHECK (state IN ('kapali','acik','bitti','atildi')),
    opened_at          TEXT,
    remaining          REAL CHECK (remaining IS NULL OR remaining >= 0),
    days_after_opening INTEGER CHECK (days_after_opening IS NULL OR days_after_opening > 0),
    note               TEXT,
    created_at         TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    closed_at          TEXT
  );
  CREATE INDEX idx_box_med ON boxes(medicine_id);
  CREATE INDEX idx_box_state ON boxes(state);
  CREATE UNIQUE INDEX idx_box_serial ON boxes(medicine_id, serial_no) WHERE serial_no IS NOT NULL;

  -- Geçmiş. quantity: ilgili miktar (kutu sayısı ya da tablet/ml), yoksa NULL.
  CREATE TABLE movements (
    id          INTEGER PRIMARY KEY,
    medicine_id INTEGER NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    box_id      INTEGER REFERENCES boxes(id) ON DELETE SET NULL,
    type        TEXT NOT NULL,
    quantity    REAL,
    note        TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX idx_mov_med ON movements(medicine_id);

  -- Kutu fotoğrafı, reçete fotoğrafı ve benzeri ekler.
  CREATE TABLE attachments (
    id            INTEGER PRIMARY KEY,
    medicine_id   INTEGER NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL CHECK (kind IN ('photo','file')),
    file_name     TEXT NOT NULL,
    original_name TEXT NOT NULL,
    size          INTEGER,
    created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX idx_att_med ON attachments(medicine_id);

  -- Prospektüsler. kind: KT (kullanma talimatı) | KUB (kısa ürün bilgisi) | diger
  -- text_status: bekliyor | tamam | metin_yok (taranmış PDF) | hata
  CREATE TABLE documents (
    id            INTEGER PRIMARY KEY,
    medicine_id   INTEGER NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL CHECK (kind IN ('KT','KUB','diger')),
    file_name     TEXT NOT NULL,
    original_name TEXT NOT NULL,
    size          INTEGER,
    source        TEXT NOT NULL DEFAULT 'elle' CHECK (source IN ('elle','titck')),
    source_url    TEXT,
    source_title  TEXT,
    approved_date TEXT,
    page_count    INTEGER,
    text_status   TEXT NOT NULL DEFAULT 'bekliyor' CHECK (text_status IN ('bekliyor','tamam','metin_yok','hata')),
    created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );
  CREATE INDEX idx_doc_med ON documents(medicine_id);

  -- Prospektüs metni, sayfa sayfa. Arama dizini (FTS5) Türkçe harfleri sadeleştirilmiş metinle beslenir,
  -- vurgulu alıntı (snippet) ise bu tablodaki asıl metinden üretilir.
  CREATE TABLE document_pages (
    id          INTEGER PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page        INTEGER NOT NULL,
    text        TEXT NOT NULL
  );
  CREATE INDEX idx_pages_doc ON document_pages(document_id);
  CREATE VIRTUAL TABLE document_fts USING fts5(
    text, content='document_pages', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
  );
  `
]

// Hazır kategori listesi (düz; kullanıcı alt kategori ekleyebilir).
export const DEFAULT_CATEGORIES = [
  'Ağrı kesici ve ateş düşürücü',
  'Soğuk algınlığı ve grip',
  'Antibiyotik',
  'Mide ve sindirim',
  'Alerji',
  'Kalp, damar ve tansiyon',
  'Diyabet',
  'Hormon ve tiroid',
  'Solunum',
  'Cilt',
  'Göz ve kulak',
  'Ağız ve boğaz',
  'Kas ve eklem',
  'Vitamin ve takviye',
  'İlk yardım',
  'Diğer'
]

export const FORMS = [
  'Tablet', 'Film tablet', 'Efervesan tablet', 'Ağızda dağılan tablet', 'Kapsül', 'Şurup', 'Süspansiyon',
  'Damla', 'Sprey', 'Krem', 'Merhem', 'Jel', 'Fitil', 'İnhaler', 'Ampul', 'Poşet', 'Gargara', 'Losyon'
]

export const UNITS = ['tablet', 'kapsül', 'ml', 'g', 'doz', 'poşet', 'fitil', 'ampul', 'adet']

export const DEFAULT_SETTINGS = {
  // SKT renkleri: > uyari gün yeşil, ≤ uyari sarı, ≤ yakin turuncu, geçmiş kırmızı
  skt_uyari_gun: 90,
  skt_yakin_gun: 30
}
