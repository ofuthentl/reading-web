-- Migration 0021: Bảng ghim tập sách lên mục "Thịnh hành tuần này" cho Admin (Kiểu A — Pin)
-- 100% additive (0 DROP TABLE), 0 B R2 overhead, tự hết hạn theo expires_at.

CREATE TABLE IF NOT EXISTS popular_overrides (
  book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_popular_overrides_order
  ON popular_overrides(sort_order ASC, updated_at DESC);
