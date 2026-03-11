import { join } from 'path';
import { app } from 'electron';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { MemoryStore } from './memory-store.js';
import { KnowledgeBase } from './knowledge-base.js';
import { AIAgent } from './ai-agent.js';
import { WhatsAppClient } from './whatsapp-client.js';
import { WebhookServer } from './webhook-server.js';
import type {
  BotConfig,
  BotStats,
  BotStatus,
  BotConversationSummary,
  CustomerConversation,
  KBDocument,
  IncomingWhatsAppMessage,
} from './types.js';
import { DEFAULT_BOT_CONFIG } from './types.js';

export type BotEventCallback = (event: BotEvent) => void;

export type BotEvent =
  | { type: 'status'; status: BotStatus; error?: string }
  | { type: 'message'; from: string; text: string; response: string; format: string }
  | { type: 'error'; message: string };

export class WhatsAppBot {
  private config: BotConfig;
  private memory: MemoryStore;
  private kb: KnowledgeBase;
  private agent: AIAgent | null = null;
  private waClient: WhatsAppClient | null = null;
  private webhookServer: WebhookServer | null = null;
  private status: BotStatus = 'stopped';
  private messagesProcessed = 0;
  private startedAt?: number;
  private lastError?: string;
  private eventCallbacks: BotEventCallback[] = [];
  private configPath: string;
  private dbPath: string;

  constructor() {
    const dataDir = join(app.getPath('userData'), 'whatsapp-bot');
    mkdirSync(dataDir, { recursive: true });

    this.configPath = join(dataDir, 'config.json');
    this.dbPath = join(dataDir, 'bot.db');

    this.config = this.loadConfig();

    // Always keep memory and KB open (they're cheap SQLite handles)
    this.memory = new MemoryStore(this.dbPath);
    this.kb = new KnowledgeBase(this.dbPath);
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async start(): Promise<{ success: boolean; error?: string }> {
    if (this.status === 'running') {
      return { success: true };
    }

    if (!this.config.anthropicApiKey) {
      return { success: false, error: 'Anthropic API key is not configured' };
    }
    if (!this.config.whatsappPhoneNumberId || !this.config.whatsappAccessToken) {
      return { success: false, error: 'WhatsApp credentials are not configured' };
    }

    this.setStatus('starting');

    try {
      // Build service instances
      this.waClient = new WhatsAppClient(
        this.config.whatsappPhoneNumberId,
        this.config.whatsappAccessToken,
        this.config.whisperApiKey
      );

      this.agent = new AIAgent(this.config, this.kb, this.memory);

      // Start webhook HTTP server
      this.webhookServer = new WebhookServer(this.config.webhookPort, {
        onVerify: (mode, token, challenge) => {
          if (mode === 'subscribe' && token === this.config.webhookVerifyToken) {
            return challenge;
          }
          return null;
        },
        onMessage: (body) => {
          this.handleIncomingPayload(body);
        },
        onError: (err) => {
          this.emit({ type: 'error', message: err.message });
        },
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
    if (this.webhookServer) {
      await this.webhookServer.stop();
      this.webhookServer = null;
    }
    this.agent = null;
    this.waClient = null;
    this.startedAt = undefined;
    this.setStatus('stopped');
  }

  // ─── Incoming message handling ────────────────────────────────────────────

  private handleIncomingPayload(body: unknown): void {
    if (!this.waClient) return;

    const messages = this.waClient.parseWebhookPayload(body);
    for (const msg of messages) {
      this.processMessage(msg).catch(err => {
        this.emit({ type: 'error', message: `Failed to process message from ${msg.from}: ${err.message}` });
      });
    }
  }

  private async processMessage(msg: IncomingWhatsAppMessage): Promise<void> {
    if (!this.agent || !this.waClient) return;

    // Route message to text content
    let userText: string;

    switch (msg.type) {
      case 'text':
        userText = msg.text ?? '';
        break;
      case 'audio':
        userText = msg.mediaId
          ? await this.waClient.transcribeAudio(msg.mediaId, msg.mimeType)
          : '[Voice message]';
        break;
      case 'image':
        userText = msg.caption
          ? `[Image with caption: ${msg.caption}]`
          : '[Image sent]';
        break;
      case 'video':
        userText = msg.caption
          ? `[Video with caption: ${msg.caption}]`
          : '[Video sent]';
        break;
      case 'document':
        userText = msg.caption
          ? `[Document "${msg.filename ?? 'file'}" with caption: ${msg.caption}]`
          : `[Document "${msg.filename ?? 'file'}" sent]`;
        break;
      default:
        userText = `[${msg.type} message]`;
    }

    if (!userText.trim()) return;

    try {
      const result = await this.agent.processMessage(msg.from, userText);
      await this.waClient.sendResponse(msg.from, result.text, result.format);

      this.messagesProcessed++;
      this.emit({
        type: 'message',
        from: msg.from,
        text: userText,
        response: result.text,
        format: result.format,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.lastError = errMsg;
      // Try to notify the customer
      try {
        await this.waClient.sendText(
          msg.from,
          'Sorry, I encountered an issue. Please try again in a moment.'
        );
      } catch { /* ignore secondary failure */ }
      this.emit({ type: 'error', message: errMsg });
    }
  }

  // ─── Test interface ───────────────────────────────────────────────────────

  async testMessage(
    message: string,
    customerId = 'test-user'
  ): Promise<{ success: boolean; response?: string; format?: string; error?: string }> {
    if (!this.config.anthropicApiKey) {
      return { success: false, error: 'Anthropic API key is not configured' };
    }

    // Lazily create agent for testing even if webhook server isn't started
    const testAgent = this.agent ?? new AIAgent(this.config, this.kb, this.memory);

    try {
      const result = await testAgent.processMessage(customerId, message);
      return { success: true, response: result.text, format: result.format };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  // ─── Config ───────────────────────────────────────────────────────────────

  getConfig(): BotConfig {
    return { ...this.config };
  }

  saveConfig(config: BotConfig): { success: boolean; error?: string } {
    try {
      this.config = config;
      writeFileSync(this.configPath, JSON.stringify(config, null, 2), 'utf-8');

      // Hot-reload services if running
      if (this.agent) this.agent.updateConfig(config);
      if (this.waClient) {
        this.waClient.updateCredentials(
          config.whatsappPhoneNumberId,
          config.whatsappAccessToken,
          config.whisperApiKey
        );
      }

      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private loadConfig(): BotConfig {
    if (!existsSync(this.configPath)) return { ...DEFAULT_BOT_CONFIG };
    try {
      const raw = readFileSync(this.configPath, 'utf-8');
      return { ...DEFAULT_BOT_CONFIG, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_BOT_CONFIG };
    }
  }

  // ─── Knowledge base ───────────────────────────────────────────────────────

  addDocument(doc: { title: string; source: string; content: string }): KBDocument {
    return this.kb.addDocument(doc);
  }

  listDocuments(): KBDocument[] {
    return this.kb.listDocuments();
  }

  deleteDocument(id: string): void {
    this.kb.deleteDocument(id);
  }

  // ─── Conversations ────────────────────────────────────────────────────────

  listConversations(): BotConversationSummary[] {
    return this.memory.listConversations();
  }

  getConversation(customerId: string): CustomerConversation {
    return this.memory.getOrCreateConversation(customerId, 100);
  }

  // ─── Stats ────────────────────────────────────────────────────────────────

  getStats(): BotStats {
    return {
      messagesProcessed: this.messagesProcessed,
      activeConversations: this.memory.getActiveCount(),
      documentsInKB: this.kb.getDocumentCount(),
      status: this.status,
      lastError: this.lastError,
      startedAt: this.startedAt,
    };
  }

  // ─── Events ───────────────────────────────────────────────────────────────

  onEvent(callback: BotEventCallback): () => void {
    this.eventCallbacks.push(callback);
    return () => {
      this.eventCallbacks = this.eventCallbacks.filter(c => c !== callback);
    };
  }

  private emit(event: BotEvent): void {
    for (const cb of this.eventCallbacks) {
      try { cb(event); } catch { /* never let a listener crash the bot */ }
    }
  }

  private setStatus(status: BotStatus): void {
    this.status = status;
    this.emit({ type: 'status', status, error: status === 'error' ? this.lastError : undefined });
  }

  // ─── Cleanup ──────────────────────────────────────────────────────────────

  async destroy(): Promise<void> {
    await this.stop();
    this.memory.close();
    this.kb.close();
  }
}
