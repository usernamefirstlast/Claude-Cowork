export type MessageType =
  | 'text'
  | 'audio'
  | 'image'
  | 'video'
  | 'document'
  | 'sticker'
  | 'location'
  | 'contacts'
  | 'interactive'
  | 'unknown';

export type ResponseFormat = 'text' | 'image' | 'video' | 'document';

export type BotStatus = 'stopped' | 'starting' | 'running' | 'error';

export interface IncomingWhatsAppMessage {
  messageId: string;
  from: string;        // Customer phone number (E.164 format)
  type: MessageType;
  timestamp: number;
  // Text messages
  text?: string;
  // Media messages (audio, image, video, document)
  mediaId?: string;
  caption?: string;
  mimeType?: string;
  filename?: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface CustomerConversation {
  customerId: string;
  turns: ConversationTurn[];
  savedData: Record<string, string>;
  lastUpdated: number;
}

export interface KBDocument {
  id: string;
  title: string;
  source: string;
  content: string;
  chunkCount: number;
  addedAt: number;
}

export interface SearchResult {
  content: string;
  documentTitle: string;
  score: number;
}

export interface BotConfig {
  businessName: string;
  businessDescription: string;
  systemPrompt: string;
  whatsappPhoneNumberId: string;
  whatsappAccessToken: string;
  webhookVerifyToken: string;
  anthropicApiKey: string;
  maxMemoryTurns: number;
  webhookPort: number;
  // OpenAI key — used for Whisper transcription AND text-embedding-3-small
  openaiApiKey?: string;
  /** @deprecated use openaiApiKey */
  whisperApiKey?: string;
  // Google Drive sync
  googleDrive?: {
    enabled: boolean;
    folderId: string;
    serviceAccountJson: string;
    syncIntervalMinutes: number;
    lastSyncedAt?: number;
  };
}

export interface MediaAsset {
  id: string;
  name: string;
  type: 'image' | 'video' | 'document';
  url: string;
  description: string;
  tags: string[];
  addedAt: number;
}

export interface BotStats {
  messagesProcessed: number;
  activeConversations: number;
  documentsInKB: number;
  mediaAssets: number;
  status: BotStatus;
  lastError?: string;
  startedAt?: number;
  embeddingsEnabled: boolean;
  googleDriveEnabled: boolean;
}

export interface BotConversationSummary {
  customerId: string;
  messageCount: number;
  lastMessage: string;
  lastUpdated: number;
}

export const DEFAULT_BOT_CONFIG: BotConfig = {
  businessName: 'My Business',
  businessDescription: '',
  systemPrompt: '',
  whatsappPhoneNumberId: '',
  whatsappAccessToken: '',
  webhookVerifyToken: 'my-verify-token',
  anthropicApiKey: '',
  maxMemoryTurns: 20,
  webhookPort: 3000,
  googleDrive: {
    enabled: false,
    folderId: '',
    serviceAccountJson: '',
    syncIntervalMinutes: 30,
  },
};

export const DEFAULT_SYSTEM_PROMPT = `You are a helpful customer service assistant for {businessName}.
{businessDescription}

You have access to these tools:
- get_info: Search the business knowledge base for product/service information, prices, policies, etc.
- save_info: Log important customer data such as their name, interests, order info, or complaints.
- get_media: Find a product image, demo video, or document/catalog from the media library to attach.

Guidelines:
1. Be friendly, professional, and concise.
2. Use get_info BEFORE answering product/service questions to ensure accuracy.
3. Use save_info to log customer intents, preferences, or issues for owner review.
4. When a customer asks to see a product, demo, or catalog use get_media first — if it returns a result, set FORMAT:image/video/document accordingly.
5. After crafting your reply, pick the best response FORMAT:
   - text: For normal text answers (default)
   - image: When a product photo is available (use get_media first)
   - video: For demos or how-to content (use get_media first)
   - document: For price lists, catalogs, or detailed PDFs (use get_media first)
6. Always end your message with "FORMAT:text" or "FORMAT:image" or "FORMAT:video" or "FORMAT:document".
   If a media asset was found, also append "MEDIA_URL:<url>" on a new line.

The customer's full conversation history is provided above for context.`;
