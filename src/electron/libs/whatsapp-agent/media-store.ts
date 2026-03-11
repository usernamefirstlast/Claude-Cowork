import Database from 'better-sqlite3';

export interface MediaAsset {
  id: string;
  name: string;
  type: 'image' | 'video' | 'document';
  url: string;
  description: string;
  tags: string[];
  addedAt: number;
}

export class MediaStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.init();
  }

  private init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS media_assets (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        type        TEXT NOT NULL CHECK(type IN ('image','video','document')),
        url         TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        tags        TEXT NOT NULL DEFAULT '',  -- comma-separated
        added_at    INTEGER NOT NULL
      );
    `);
  }

  add(asset: Omit<MediaAsset, 'id' | 'addedAt'>): MediaAsset {
    const id = crypto.randomUUID();
    const addedAt = Date.now();
    this.db.prepare(
      'INSERT INTO media_assets (id, name, type, url, description, tags, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, asset.name, asset.type, asset.url, asset.description, asset.tags.join(','), addedAt);
    return { ...asset, id, addedAt };
  }

  list(): MediaAsset[] {
    return (this.db.prepare('SELECT * FROM media_assets ORDER BY added_at DESC').all() as any[])
      .map(this.toAsset);
  }

  /**
   * Simple keyword search across name, description, and tags.
   * Returns results sorted by how many query terms matched.
   */
  search(query: string, type?: MediaAsset['type'], limit = 5): MediaAsset[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = this.db.prepare('SELECT * FROM media_assets').all() as any[];
    const assets = rows.map(this.toAsset);

    const scored = assets
      .filter(a => !type || a.type === type)
      .map(a => {
        const haystack = `${a.name} ${a.description} ${a.tags.join(' ')}`.toLowerCase();
        const hits = terms.filter(t => haystack.includes(t)).length;
        return { asset: a, hits };
      })
      .filter(s => s.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, limit);

    return scored.map(s => s.asset);
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM media_assets WHERE id = ?').run(id);
  }

  getCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM media_assets').get() as any).n;
  }

  private toAsset(r: any): MediaAsset {
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      url: r.url,
      description: r.description,
      tags: r.tags ? r.tags.split(',').filter(Boolean) : [],
      addedAt: r.added_at,
    };
  }

  close() { this.db.close(); }
}
