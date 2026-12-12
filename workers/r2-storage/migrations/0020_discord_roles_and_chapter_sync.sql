-- Migration 0020: Phân quyền Role đặc biệt Discord (QĐ-1 = 1A) & đồng bộ khoá chương với Bộ/Tập (QĐ-2 = 2A)
-- 100% additive, tương thích ngược toàn diện với D1 production (0 DROP TABLE, 0 B R2).

ALTER TABLE discord_access ADD COLUMN discord_roles_json TEXT;
ALTER TABLE discord_access ADD COLUMN roles_synced_at INTEGER NOT NULL DEFAULT 0;

ALTER TABLE chapter_access_rules ADD COLUMN inherit_parent INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS shelf_role_grants (
  shelf_key TEXT NOT NULL,
  role_id TEXT NOT NULL,
  role_name TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (shelf_key, role_id)
);

CREATE INDEX IF NOT EXISTS idx_shelf_role_grants_role
  ON shelf_role_grants(role_id);

CREATE TABLE IF NOT EXISTS book_role_grants (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL,
  role_name TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (book_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_book_role_grants_role
  ON book_role_grants(role_id);

CREATE TABLE IF NOT EXISTS chapter_role_grants (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  chapter_key TEXT NOT NULL,
  role_id TEXT NOT NULL,
  role_name TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (book_id, chapter_key, role_id)
);

CREATE INDEX IF NOT EXISTS idx_chapter_role_grants_role
  ON chapter_role_grants(role_id);
