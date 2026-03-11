import Database from 'better-sqlite3';
import type { KBDocument, SearchResult } from './types.js';

export class KnowledgeBase {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.init();
  }

  private init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kb_documents (
        id          TEXT    PRIMARY KEY,
        title       TEXT    NOT NULL,
        source      TEXT    NOT NULL,
        content     TEXT    NOT NULL,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        added_at    INTEGER NOT NULL
      );

      -- FTS5 virtual table for full-text search across chunks
      CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks USING fts5(
        chunk_id    UNINDEXED,
        document_id UNINDEXED,
        document_title,
        content,
        tokenize = 'porter ascii'
      );
    `);
  }

  addDocument(doc: { title: string; source: string; content: string }): KBDocument {
    const id = crypto.randomUUID();
    const chunks = this.chunkText(doc.content, 400, 40);

    this.db.prepare(`
      INSERT INTO kb_documents (id, title, source, content, chunk_count, added_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, doc.title, doc.source, doc.content, chunks.length, Date.now());

    const insertChunk = this.db.prepare(
      'INSERT INTO kb_chunks (chunk_id, document_id, document_title, content) VALUES (?, ?, ?, ?)'
    );
    for (let i = 0; i < chunks.length; i++) {
      insertChunk.run(`${id}_${i}`, id, doc.title, chunks[i]);
    }

    return {
      id,
      title: doc.title,
      source: doc.source,
      content: doc.content,
      chunkCount: chunks.length,
      addedAt: Date.now(),
    };
  }

  search(query: string, limit = 5): SearchResult[] {
    // Sanitise query for FTS5 (remove special chars that would break the syntax)
    const safeQuery = query.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
    if (!safeQuery) return [];

    try {
      return (this.db.prepare(`
        SELECT document_title, content, rank
        FROM kb_chunks
        WHERE kb_chunks MATCH ?
        ORDER BY rank
        LIMIT ?
      `).all(safeQuery, limit) as any[]).map(r => ({
        content: r.content,
        documentTitle: r.document_title,
        score: -r.rank, // FTS5 rank is negative; lower = better → flip
      }));
    } catch {
      return [];
    }
  }

  listDocuments(): KBDocument[] {
    return (this.db.prepare(
      'SELECT * FROM kb_documents ORDER BY added_at DESC'
    ).all() as any[]).map(r => ({
      id: r.id,
      title: r.title,
      source: r.source,
      content: r.content,
      chunkCount: r.chunk_count,
      addedAt: r.added_at,
    }));
  }

  deleteDocument(id: string): void {
    // Delete FTS chunks first, then the document row
    this.db.prepare("DELETE FROM kb_chunks WHERE document_id = ?").run(id);
    this.db.prepare("DELETE FROM kb_documents WHERE id = ?").run(id);
  }

  getDocumentCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM kb_documents').get() as any;
    return row.count;
  }

  // Split text into overlapping word-based chunks
  private chunkText(text: string, chunkWords: number, overlapWords: number): string[] {
    const words = text.split(/\s+/).filter(Boolean);
    const chunks: string[] = [];
    const step = chunkWords - overlapWords;

    for (let i = 0; i < words.length; i += step) {
      const chunk = words.slice(i, i + chunkWords).join(' ');
      if (chunk) chunks.push(chunk);
      if (i + chunkWords >= words.length) break;
    }

    return chunks;
  }

  close() {
    this.db.close();
  }
}
