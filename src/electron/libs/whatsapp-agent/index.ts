import { join } from 'path';
import { app } from 'electron';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { MemoryStore } from './memory-store.js';
import { KnowledgeBase } from './knowledge-base.js';
import { MediaStore } from './media-store.js';
import { AIAgent } from './ai-agent.js';
import { WhatsAppClient } from './whatsapp-client.js';
import { WebhookServer } from './webhook-server.js';
import { GoogleDriveSync } from './google-drive.js';
import { parsePdf } from './pdf-parser.js';
import type {
  BotConfig, BotStats, BotStatus,
  BotConversationSummary, CustomerConversation,
  KBDocument, MediaAsset,
  IncomingWhatsAppMessage,
} from './types.js';
import { DEFAULT_BOT_CONFIG } from './types.js';
import type { MediaStore as MediaStoreType } from './media-store.js';

export type BotEvent =
  | { type: 'status';  status: BotStatus; error?: string }
  | { type: 'message'; from: string; text: string; response: string; format: string }
  | { type: 'gdrive';  processed: number; errors: string[] }
  | { type: 'error';   message: string };

export type BotEventCallback = (event: BotEvent) => void;

export class WhatsAppBot {
  private config: BotConfig;
  private memory: MemoryStore;
  private kb: KnowledgeBase;
  private media: MediaStore;
  private driveSync: GoogleDriveSync;
  private agent: AIAgent | null = null;
  private waClient: WhatsAppClient | null = null;
  private webhookServer: WebhookServer | null = null;
  private status: BotStatus = 'stopped';
  private messagesProcessed = 0;
  private startedAt?: number;
  private lastError?: string;
  private callbacks: BotEventCallback[] = [];
  private configPath: string;
  private dbPath: string;

  constructor() {
    const dataDir = join(app.getPath('userData'), 'whatsapp-bot');
    mkdirSync(dataDir, { recursive: true });
    this.configPath = join(dataDir, 'config.json');
    this.dbPath = join(dataDir, 'bot.db');

    this.config = this.loadConfig();
    const openaiKey = this.config.openaiApiKey ?? this.config.whisperApiKey;

    this.memory = new MemoryStore(this.dbPath);
    this.kb     = new KnowledgeBase(this.dbPath, openaiKey);
    this.media  = new MediaStore(this.dbPath);

    this.driveSync = new GoogleDriveSync(this.dbPath, async (file, rawContent) => {
      // PDFs arrive as "__PDF_BASE64__<data>" — parse them with Claude
      let text: string;
      if (rawContent.startsWith('__PDF_BASE64__')) {
        if (!this.config.anthropicApiKey) {
          text = rawContent.slice(14); // Skip marker, store raw base64 as placeholder
        } else {
          const tmpPath = join(app.getPath('temp'), `gdrive_${file.id}.pdf`);
          const { writeFileSync: wf } = await import('fs');
          wf(tmpPath, Buffer.from(rawContent.slice(14), 'base64'));
          text = await parsePdf(tmpPath, this.config.anthropicApiKey);
        }
      } else {
        text = rawContent;
      }

      await this.kb.addDocument({ title: file.name, source: `google-drive:${file.id}`, content: text });
      this.emit({ type: 'gdrive', processed: 1, errors: [] });
    });

    if (this.config.googleDrive?.enabled) {
      this.driveSync.start(this.config.googleDrive);
    }
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async start(): Promise<{ success: boolean; error?: string }> {
    if (this.status === 'running') return { success: true };
    if (!this.config.anthropicApiKey)
      return { success: false, error: 'Anthropic API key is not configured' };
    if (!this.config.whatsappPhoneNumberId || !this.config.whatsappAccessToken)
      return { success: false, error: 'WhatsApp credentials are not configured' };

    this.setStatus('starting');
    try {
      const openaiKey = this.config.openaiApiKey ?? this.config.whisperApiKey;

      this.waClient = new WhatsAppClient(
        this.config.whatsappPhoneNumberId,
        this.config.whatsappAccessToken,
        openaiKey
      );
      this.agent = new AIAgent(this.config, this.kb, this.memory, this.media);

      this.webhookServer = new WebhookServer(this.config.webhookPort, {
        onVerify: (mode, token, challenge) =>
          mode === 'subscribe' && token === this.config.webhookVerifyToken ? challenge : null,
        onMessage: (body) => { this.handlePayload(body); },
        onError:   (err)  => { this.emit({ type: 'error', message: err.message }); },
      });
      await this.webhookServer.start();

      this.startedAt = Date.now();
      this.setStatus('running');
      return { success: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.setStatus('error');
      return { success: false, error: msg };
    }
  }

  async stop(): Promise<void> {
    await this.webhookServer?.stop();
    this.webhookServer = null;
    this.agent = null;
    this.waClient = null;
    this.startedAt = undefined;
    this.setStatus('stopped');
  }

  // ─── Message handling ─────────────────────────────────────────────────────

  private handlePayload(body: unknown): void {
    if (!this.waClient) return;
    for (const msg of this.waClient.parseWebhookPayload(body)) {
      this.processMessage(msg).catch(err => {
        this.emit({ type: 'error', message: `Message error (${msg.from}): ${err.message}` });
      });
    }
  }

  private async processMessage(msg: IncomingWhatsAppMessage): Promise<void> {
    if (!this.agent || !this.waClient) return;

    let userText: string;
    switch (msg.type) {
      case 'text':
        userText = msg.text ?? ''; break;
      case 'audio':
        userText = msg.mediaId
          ? await this.waClient.transcribeAudio(msg.mediaId, msg.mimeType)
          : '[Voice message]';
        break;
      case 'image':
        userText = msg.caption ? `[Image: ${msg.caption}]` : '[Image sent]'; break;
      case 'video':
        userText = msg.caption ? `[Video: ${msg.caption}]` : '[Video sent]'; break;
      case 'document':
        userText = msg.caption
          ? `[Document "${msg.filename ?? 'file'}" — ${msg.caption}]`
          : `[Document "${msg.filename ?? 'file'}"]`;
        break;
      default:
        userText = `[${msg.type}]`;
    }
    if (!userText.trim()) return;

    try {
      const result = await this.agent.processMessage(msg.from, userText);
      await this.waClient.sendResponse(msg.from, result.text, result.format, result.mediaUrl);
      this.messagesProcessed++;
      this.emit({ type: 'message', from: msg.from, text: userText, response: result.text, format: result.format });
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      this.lastError = m;
      try { await this.waClient.sendText(msg.from, 'Sorry, something went wrong. Please try again.'); } catch { /* ignore */ }
      this.emit({ type: 'error', message: m });
    }
  }

  // ─── Test interface ───────────────────────────────────────────────────────

  async testMessage(message: string, customerId = 'test-user') {
    if (!this.config.anthropicApiKey) return { success: false, error: 'Anthropic API key not configured' };
    const agent = this.agent ?? new AIAgent(this.config, this.kb, this.memory, this.media);
    try {
      const result = await agent.processMessage(customerId, message);
      return { success: true, response: result.text, format: result.format, mediaUrl: result.mediaUrl };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // ─── Config ───────────────────────────────────────────────────────────────

  getConfig(): BotConfig { return { ...this.config }; }

  saveConfig(config: BotConfig): { success: boolean; error?: string } {
    try {
      this.config = config;
      writeFileSync(this.configPath, JSON.stringify(config, null, 2), 'utf-8');
      const openaiKey = config.openaiApiKey ?? config.whisperApiKey;
      this.kb.updateApiKey(openaiKey);
      this.agent?.updateConfig(config);
      this.waClient?.updateCredentials(config.whatsappPhoneNumberId, config.whatsappAccessToken, openaiKey);
      // Restart Google Drive sync with new settings
      this.driveSync.stop();
      if (config.googleDrive?.enabled) this.driveSync.start(config.googleDrive);
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private loadConfig(): BotConfig {
    if (!existsSync(this.configPath)) return { ...DEFAULT_BOT_CONFIG };
    try {
      return { ...DEFAULT_BOT_CONFIG, ...JSON.parse(readFileSync(this.configPath, 'utf-8')) };
    } catch { return { ...DEFAULT_BOT_CONFIG }; }
  }

  // ─── Knowledge base ───────────────────────────────────────────────────────

  async addDocument(doc: { title: string; source: string; content: string }): Promise<KBDocument> {
    return this.kb.addDocument(doc);
  }

  async addPdfDocument(filePath: string, title?: string): Promise<{ success: boolean; document?: KBDocument; error?: string }> {
    if (!this.config.anthropicApiKey) return { success: false, error: 'Anthropic API key required for PDF parsing' };
    try {
      const text = await parsePdf(filePath, this.config.anthropicApiKey);
      if (!text.trim()) return { success: false, error: 'PDF appears to be empty or unreadable' };
      const doc = await this.kb.addDocument({
        title: title ?? filePath.split(/[\\/]/).pop() ?? 'Document',
        source: filePath,
        content: text,
      });
      return { success: true, document: doc };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  listDocuments(): KBDocument[] { return this.kb.listDocuments(); }
  deleteDocument(id: string): void { this.kb.deleteDocument(id); }

  // ─── Google Drive ─────────────────────────────────────────────────────────

  async syncGoogleDrive(): Promise<{ processed: number; errors: string[] }> {
    if (!this.config.googleDrive?.enabled) return { processed: 0, errors: ['Google Drive sync not configured'] };
    const result = await this.driveSync.sync(this.config.googleDrive);
    this.emit({ type: 'gdrive', ...result });
    return result;
  }

  listDriveSeen() { return this.driveSync.listSeen(); }

  // ─── Media assets ─────────────────────────────────────────────────────────

  addMediaAsset(asset: Omit<MediaAsset, 'id' | 'addedAt'>): MediaAsset {
    return this.media.add(asset);
  }
  listMediaAssets(): MediaAsset[] { return this.media.list(); }
  deleteMediaAsset(id: string): void { this.media.delete(id); }

  // ─── Conversations ────────────────────────────────────────────────────────

  listConversations(): BotConversationSummary[] { return this.memory.listConversations(); }
  getConversation(customerId: string): CustomerConversation {
    return this.memory.getOrCreateConversation(customerId, 100);
  }

  // ─── Stats ────────────────────────────────────────────────────────────────

  getStats(): BotStats {
    const openaiKey = this.config.openaiApiKey ?? this.config.whisperApiKey;
    return {
      messagesProcessed:   this.messagesProcessed,
      activeConversations: this.memory.getActiveCount(),
      documentsInKB:       this.kb.getDocumentCount(),
      mediaAssets:         this.media.getCount(),
      status:              this.status,
      lastError:           this.lastError,
      startedAt:           this.startedAt,
      embeddingsEnabled:   !!openaiKey,
      googleDriveEnabled:  !!this.config.googleDrive?.enabled,
    };
  }

  // ─── Events ───────────────────────────────────────────────────────────────

  onEvent(cb: BotEventCallback): () => void {
    this.callbacks.push(cb);
    return () => { this.callbacks = this.callbacks.filter(c => c !== cb); };
  }

  private emit(event: BotEvent): void {
    for (const cb of this.callbacks) { try { cb(event); } catch { /* never crash */ } }
  }

  private setStatus(status: BotStatus): void {
    this.status = status;
    this.emit({ type: 'status', status, error: status === 'error' ? this.lastError : undefined });
  }

  async destroy(): Promise<void> {
    await this.stop();
    this.driveSync.stop();
    this.memory.close();
    this.kb.close();
    this.media.close();
    this.driveSync.close();
  }
}
