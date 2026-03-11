import Database from 'better-sqlite3';
import type { CustomerConversation, ConversationTurn, BotConversationSummary } from './types.js';

export class MemoryStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.init();
  }

  private init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS wa_conversations (
        customer_id TEXT PRIMARY KEY,
        saved_data  TEXT    NOT NULL DEFAULT '{}',
        last_updated INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wa_turns (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id TEXT    NOT NULL,
        role        TEXT    NOT NULL CHECK(role IN ('user', 'assistant')),
        content     TEXT    NOT NULL,
        timestamp   INTEGER NOT NULL,
        FOREIGN KEY(customer_id) REFERENCES wa_conversations(customer_id)
      );

      CREATE INDEX IF NOT EXISTS wa_turns_customer_idx
        ON wa_turns(customer_id, timestamp);
    `);
  }

  getOrCreateConversation(customerId: string, maxTurns = 20): CustomerConversation {
    // Ensure the conversation row exists
    this.db.prepare(`
      INSERT OR IGNORE INTO wa_conversations (customer_id, saved_data, last_updated)
      VALUES (?, '{}', ?)
    `).run(customerId, Date.now());

    const row = this.db.prepare(
      'SELECT * FROM wa_conversations WHERE customer_id = ?'
    ).get(customerId) as any;

    // Fetch the most recent N turns (oldest first)
    const turns = (this.db.prepare(`
      SELECT role, content, timestamp
      FROM (
        SELECT role, content, timestamp
        FROM wa_turns
        WHERE customer_id = ?
        ORDER BY timestamp DESC
        LIMIT ?
      ) ORDER BY timestamp ASC
    `).all(customerId, maxTurns) as any[]).map(
      (t): ConversationTurn => ({ role: t.role, content: t.content, timestamp: t.timestamp })
    );

    return {
      customerId,
      turns,
      savedData: JSON.parse(row.saved_data),
      lastUpdated: row.last_updated,
    };
  }

  addTurn(customerId: string, turn: ConversationTurn): void {
    this.db.prepare(`
      INSERT OR IGNORE INTO wa_conversations (customer_id, saved_data, last_updated)
      VALUES (?, '{}', ?)
    `).run(customerId, Date.now());

    this.db.prepare(
      'INSERT INTO wa_turns (customer_id, role, content, timestamp) VALUES (?, ?, ?, ?)'
    ).run(customerId, turn.role, turn.content, turn.timestamp);

    this.db.prepare(
      'UPDATE wa_conversations SET last_updated = ? WHERE customer_id = ?'
    ).run(Date.now(), customerId);
  }

  updateSavedData(customerId: string, key: string, value: string): void {
    const row = this.db.prepare(
      'SELECT saved_data FROM wa_conversations WHERE customer_id = ?'
    ).get(customerId) as any;

    if (!row) return;

    const data = JSON.parse(row.saved_data) as Record<string, string>;
    data[key] = value;

    this.db.prepare(
      'UPDATE wa_conversations SET saved_data = ?, last_updated = ? WHERE customer_id = ?'
    ).run(JSON.stringify(data), Date.now(), customerId);
  }

  listConversations(limit = 50): BotConversationSummary[] {
    return (this.db.prepare(`
      SELECT
        c.customer_id,
        COUNT(t.id)                                              AS message_count,
        (
          SELECT content FROM wa_turns
          WHERE customer_id = c.customer_id
          ORDER BY timestamp DESC LIMIT 1
        )                                                        AS last_message,
        c.last_updated
      FROM wa_conversations c
      LEFT JOIN wa_turns t ON t.customer_id = c.customer_id
      GROUP BY c.customer_id
      ORDER BY c.last_updated DESC
      LIMIT ?
    `).all(limit) as any[]).map(r => ({
      customerId: r.customer_id,
      messageCount: r.message_count,
      lastMessage: r.last_message ?? '',
      lastUpdated: r.last_updated,
    }));
  }

  getActiveCount(): number {
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const row = this.db.prepare(
      'SELECT COUNT(*) AS count FROM wa_conversations WHERE last_updated > ?'
    ).get(oneDayAgo) as any;
    return row.count;
  }

  close() {
    this.db.close();
  }
}
