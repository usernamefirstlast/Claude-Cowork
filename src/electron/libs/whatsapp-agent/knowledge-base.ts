import Database from 'better-sqlite3';
import type { KBDocument, SearchResult } from './types.js';
import { createEmbedding, createEmbeddingsBatch, cosineSimilarity } from './embeddings.js';

export class KnowledgeBase {
  private db: Database.Database;
  private openaiApiKey?: string;

  constructor(dbPath: string, openaiApiKey?: string) {
    this.db = new Database(dbPath);
    this.openaiApiKey = openaiApiKey;
    this.init();
  }

  private init() {
    this.db.exec(`
      -- Document metadata
      CREATE TABLE IF NOT EXISTS kb_documents (
        id          TEXT    PRIMARY KEY,
        title       TEXT    NOT NULL,
        source      TEXT    NOT NULL,
        content     TEXT    NOT NULL,
        chunk_count INTEGER NOT NULL DEFAULT 0,
        added_at    INTEGER NOT NULL
      );

      -- FTS5 index for keyword search (fallback / hybrid)
      CREATE VIRTUAL TABLE IF NOT EXISTS kb_chunks USING fts5(
        chunk_id    UNINDEXED,
        document_id UNINDEXED,
        document_title,
        content,
        tokenize = 'porter ascii'
      );

      -- Separate table for semantic vector storage
      CREATE TABLE IF NOT EXISTS kb_chunks_vec (
        chunk_id       TEXT PRIMARY KEY,
        document_id    TEXT NOT NULL,
        document_title TEXT NOT NULL,
        content        TEXT NOT NULL,
        embedding      TEXT          -- JSON float array, nullable
      );
    `);
  }

  async addDocument(doc: { title: string; source: string; content: string }): Promise<KBDocument> {
    const id = crypto.randomUUID();
    const chunks = this.chunkText(doc.content, 400, 40);

    // Try to create embeddings in batch; silently degrade if it fails
    let embeddings: number[][] | null = null;
    if (this.openaiApiKey && chunks.length > 0) {
      try {
        embeddings = await createEmbeddingsBatch(chunks, this.openaiApiKey);
      } catch {
        // Fall through — store without vectors
      }
    }

    this.db.prepare(`
      INSERT INTO kb_documents (id, title, source, content, chunk_count, added_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, doc.title, doc.source, doc.content, chunks.length, Date.now());

    const insFts = this.db.prepare(
      'INSERT INTO kb_chunks (chunk_id, document_id, document_title, content) VALUES (?, ?, ?, ?)'
    );
    const insVec = this.db.prepare(
      'INSERT INTO kb_chunks_vec (chunk_id, document_id, document_title, content, embedding) VALUES (?, ?, ?, ?, ?)'
    );

    for (let i = 0; i < chunks.length; i++) {
      const chunkId = `${id}_${i}`;
      insFts.run(chunkId, id, doc.title, chunks[i]);
      insVec.run(
        chunkId, id, doc.title, chunks[i],
        embeddings ? JSON.stringify(embeddings[i]) : null
      );
    }

    return { id, title: doc.title, source: doc.source, content: doc.content, chunkCount: chunks.length, addedAt: Date.now() };
  }

  async search(query: string, limit = 5): Promise<SearchResult[]> {
    if (this.openaiApiKey) {
      try {
        return await this.semanticSearch(query, limit);
      } catch {
        // Fall through to keyword search
      }
    }
    return this.keywordSearch(query, limit);
  }

  private async semanticSearch(query: string, limit: number): Promise<SearchResult[]> {
    const queryVec = await createEmbedding(query, this.openaiApiKey!);

    const rows = this.db.prepare(
      'SELECT document_title, content, embedding FROM kb_chunks_vec WHERE embedding IS NOT NULL'
    ).all() as any[];

    if (rows.length === 0) return this.keywordSearch(query, limit);

    return rows
      .map(r => ({
        content: r.content as string,
        documentTitle: r.document_title as string,
        score: cosineSimilarity(queryVec, JSON.parse(r.embedding) as number[]),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  private keywordSearch(query: string, limit: number): SearchResult[] {
    const safe = query.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
    if (!safe) return [];
    try {
      return (this.db.prepare(`
        SELECT document_title, content, rank
        FROM kb_chunks WHERE kb_chunks MATCH ?
        ORDER BY rank LIMIT ?
      `).all(safe, limit) as any[]).map(r => ({
        content: r.content,
        documentTitle: r.document_title,
        score: -r.rank,
      }));
    } catch {
      return [];
    }
  }

  listDocuments(): KBDocument[] {
    return (this.db.prepare('SELECT * FROM kb_documents ORDER BY added_at DESC').all() as any[])
      .map(r => ({ id: r.id, title: r.title, source: r.source, content: r.content, chunkCount: r.chunk_count, addedAt: r.added_at }));
  }

  deleteDocument(id: string): void {
    this.db.prepare('DELETE FROM kb_chunks WHERE chunk_id LIKE ?').run(`${id}_%`);
    this.db.prepare('DELETE FROM kb_chunks_vec WHERE document_id = ?').run(id);
    this.db.prepare('DELETE FROM kb_documents WHERE id = ?').run(id);
  }

  getDocumentCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM kb_documents').get() as any).n;
  }

  hasEmbeddings(): boolean {
    const row = this.db.prepare(
      'SELECT COUNT(*) AS n FROM kb_chunks_vec WHERE embedding IS NOT NULL'
    ).get() as any;
    return row.n > 0;
  }

  updateApiKey(key: string | undefined): void {
    this.openaiApiKey = key;
  }

  private chunkText(text: string, chunkWords: number, overlapWords: number): string[] {
    const words = text.split(/\s+/).filter(Boolean);
    const chunks: string[] = [];
    const step = Math.max(1, chunkWords - overlapWords);
    for (let i = 0; i < words.length; i += step) {
      const chunk = words.slice(i, i + chunkWords).join(' ');
      if (chunk) chunks.push(chunk);
      if (i + chunkWords >= words.length) break;
    }
    return chunks;
  }

  close() { this.db.close(); }
}
