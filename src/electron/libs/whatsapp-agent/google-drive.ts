import { createSign } from 'crypto';
import Database from 'better-sqlite3';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ServiceAccountKey {
  type: string;
  project_id: string;
  private_key_id: string;
  private_key: string;
  client_email: string;
  client_id: string;
}

export interface GoogleDriveConfig {
  enabled: boolean;
  folderId: string;
  serviceAccountJson: string;   // Raw JSON string of the service account key file
  syncIntervalMinutes: number;  // 0 = manual only
  lastSyncedAt?: number;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
}

export type DriveOnFileCallback = (file: DriveFile, content: string) => Promise<void>;

const DRIVE_API = 'https://www.googleapis.com/drive/v3';

// Exportable Google Workspace MIME types → plain-text export format
const EXPORT_MAP: Record<string, string> = {
  'application/vnd.google-apps.document':     'text/plain',
  'application/vnd.google-apps.spreadsheet':  'text/csv',
  'application/vnd.google-apps.presentation': 'text/plain',
};

// ─── JWT helpers ──────────────────────────────────────────────────────────────

function b64url(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function buildJwt(key: ServiceAccountKey, scope: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header  = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    iss: key.client_email,
    sub: key.client_email,
    scope,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const sigInput = `${header}.${payload}`;
  const sign = createSign('RSA-SHA256');
  sign.update(sigInput);
  const sig = sign.sign(key.private_key, 'base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  return `${sigInput}.${sig}`;
}

async function getAccessToken(key: ServiceAccountKey): Promise<string> {
  const jwt = buildJwt(key, 'https://www.googleapis.com/auth/drive.readonly');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!res.ok) throw new Error(`Google auth failed ${res.status}: ${await res.text()}`);
  const data = await res.json() as { access_token: string };
  return data.access_token;
}

// ─── GoogleDriveSync ─────────────────────────────────────────────────────────

export class GoogleDriveSync {
  private db: Database.Database;
  private timer: ReturnType<typeof setInterval> | null = null;
  private onFile: DriveOnFileCallback;

  constructor(dbPath: string, onFile: DriveOnFileCallback) {
    this.db = new Database(dbPath);
    this.onFile = onFile;
    this.initDb();
  }

  private initDb() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS gdrive_seen (
        file_id      TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        processed_at INTEGER NOT NULL
      );
    `);
  }

  /** Start automatic polling based on config. */
  start(config: GoogleDriveConfig): void {
    this.stop();
    if (!config.enabled || config.syncIntervalMinutes <= 0) return;
    const ms = config.syncIntervalMinutes * 60 * 1000;
    this.timer = setInterval(() => this.sync(config).catch(() => {}), ms);
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  /** Manual / immediate sync. Returns number of new files processed. */
  async sync(config: GoogleDriveConfig): Promise<{ processed: number; errors: string[] }> {
    if (!config.enabled || !config.folderId || !config.serviceAccountJson) {
      return { processed: 0, errors: ['Google Drive sync not configured'] };
    }

    let key: ServiceAccountKey;
    try {
      key = JSON.parse(config.serviceAccountJson);
    } catch {
      return { processed: 0, errors: ['Invalid service account JSON'] };
    }

    let token: string;
    try {
      token = await getAccessToken(key);
    } catch (err) {
      return { processed: 0, errors: [`Auth error: ${err instanceof Error ? err.message : err}`] };
    }

    // List files in the target folder
    let files: DriveFile[];
    try {
      files = await this.listFolder(config.folderId, token);
    } catch (err) {
      return { processed: 0, errors: [`List folder error: ${err instanceof Error ? err.message : err}`] };
    }

    const errors: string[] = [];
    let processed = 0;

    for (const file of files) {
      if (this.hasSeen(file.id)) continue;

      try {
        const content = await this.downloadText(file, token);
        if (content.trim()) {
          await this.onFile(file, content);
          this.markSeen(file.id, file.name);
          processed++;
        }
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : err}`);
      }
    }

    return { processed, errors };
  }

  listSeen(): Array<{ fileId: string; name: string; processedAt: number }> {
    return (this.db.prepare('SELECT * FROM gdrive_seen ORDER BY processed_at DESC').all() as any[])
      .map(r => ({ fileId: r.file_id, name: r.name, processedAt: r.processed_at }));
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  private async listFolder(folderId: string, token: string): Promise<DriveFile[]> {
    const query = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const fields = encodeURIComponent('files(id,name,mimeType,modifiedTime)');
    const url = `${DRIVE_API}/files?q=${query}&fields=${fields}&pageSize=100`;

    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`List folder ${res.status}: ${await res.text()}`);
    const data = await res.json() as { files: DriveFile[] };
    return data.files ?? [];
  }

  private async downloadText(file: DriveFile, token: string): Promise<string> {
    const exportMime = EXPORT_MAP[file.mimeType];

    let url: string;
    if (exportMime) {
      // Google Workspace formats — export as plain text
      url = `${DRIVE_API}/files/${file.id}/export?mimeType=${encodeURIComponent(exportMime)}`;
    } else if (
      file.mimeType === 'application/pdf' ||
      file.mimeType.startsWith('text/')
    ) {
      // Binary download (PDF text extraction happens in the caller via pdf-parser)
      url = `${DRIVE_API}/files/${file.id}?alt=media`;
    } else {
      throw new Error(`Unsupported MIME type: ${file.mimeType}`);
    }

    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Download ${res.status}: ${await res.text()}`);

    // If it's a PDF, return the raw bytes as base64 so the caller can parse it
    if (file.mimeType === 'application/pdf') {
      const buf = Buffer.from(await res.arrayBuffer());
      return `__PDF_BASE64__${buf.toString('base64')}`;
    }

    return res.text();
  }

  private hasSeen(fileId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM gdrive_seen WHERE file_id = ?').get(fileId);
  }

  private markSeen(fileId: string, name: string): void {
    this.db.prepare(
      'INSERT OR REPLACE INTO gdrive_seen (file_id, name, processed_at) VALUES (?, ?, ?)'
    ).run(fileId, name, Date.now());
  }

  close() { this.db.close(); }
}
