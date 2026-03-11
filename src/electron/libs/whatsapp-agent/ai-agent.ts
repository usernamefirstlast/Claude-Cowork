import Anthropic from '@anthropic-ai/sdk';
import type { KnowledgeBase } from './knowledge-base.js';
import type { MemoryStore } from './memory-store.js';
import type { MediaStore } from './media-store.js';
import type { BotConfig, ResponseFormat } from './types.js';
import { DEFAULT_SYSTEM_PROMPT } from './types.js';

const MODEL = 'claude-opus-4-6';

export interface AgentResult {
  text: string;
  format: ResponseFormat;
  mediaUrl?: string;
}

export class AIAgent {
  private client: Anthropic;
  private config: BotConfig;
  private kb: KnowledgeBase;
  private memory: MemoryStore;
  private media: MediaStore;

  constructor(config: BotConfig, kb: KnowledgeBase, memory: MemoryStore, media: MediaStore) {
    this.client = new Anthropic({ apiKey: config.anthropicApiKey });
    this.config = config;
    this.kb = kb;
    this.memory = memory;
    this.media = media;
  }

  async processMessage(customerId: string, userMessage: string): Promise<AgentResult> {
    const conversation = this.memory.getOrCreateConversation(customerId, this.config.maxMemoryTurns);

    this.memory.addTurn(customerId, { role: 'user', content: userMessage, timestamp: Date.now() });

    const messages: Anthropic.MessageParam[] = [
      ...conversation.turns.map(t => ({ role: t.role as 'user' | 'assistant', content: t.content })),
      { role: 'user', content: userMessage },
    ];

    const tools: Anthropic.Tool[] = [
      {
        name: 'get_info',
        description: 'Search the business knowledge base for product information, pricing, policies, or any other business data. Use this before answering questions about products or services.',
        input_schema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'The search query' },
          },
          required: ['query'],
        },
      },
      {
        name: 'save_info',
        description: 'Save important customer data: name, email, interest, complaint, order details.',
        input_schema: {
          type: 'object',
          properties: {
            key:   { type: 'string', description: 'Category (e.g. "name", "interest", "complaint")' },
            value: { type: 'string', description: 'The value to store' },
          },
          required: ['key', 'value'],
        },
      },
      {
        name: 'get_media',
        description: 'Find a product image, demo video, or PDF catalog from the media library. Call this when a customer wants to see a product or receive a catalog. Returns a URL if found.',
        input_schema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'What media to look for (e.g. "red bag product photo", "installation video", "price list")' },
            type:  { type: 'string', enum: ['image', 'video', 'document', 'any'], description: 'Type of media' },
          },
          required: ['query'],
        },
      },
    ];

    let currentMessages = [...messages];

    for (let i = 0; i < 10; i++) {
      const response = await this.client.messages.create({
        model: MODEL,
        max_tokens: 1024,
        thinking: { type: 'adaptive' },
        system: this.buildSystemPrompt(),
        tools,
        messages: currentMessages,
      });

      if (response.stop_reason === 'end_turn') {
        const textBlock = response.content.find(b => b.type === 'text');
        const rawText = textBlock?.text ?? '';
        const { format, mediaUrl, cleanText } = this.parseResponse(rawText);

        this.memory.addTurn(customerId, { role: 'assistant', content: cleanText, timestamp: Date.now() });
        return { text: cleanText, format, mediaUrl };
      }

      if (response.stop_reason === 'tool_use') {
        currentMessages.push({ role: 'assistant', content: response.content });

        const toolResults: Anthropic.ToolResultBlockParam[] = [];
        for (const block of response.content) {
          if (block.type !== 'tool_use') continue;
          const result = await this.executeTool(customerId, block.name, block.input as Record<string, string>);
          toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: result });
        }
        currentMessages.push({ role: 'user', content: toolResults });
        continue;
      }

      break;
    }

    return { text: 'I was unable to process your request. Please try again.', format: 'text' };
  }

  private async executeTool(customerId: string, toolName: string, input: Record<string, string>): Promise<string> {
    if (toolName === 'get_info') {
      const results = await this.kb.search(input.query ?? '', 5);
      if (results.length === 0) return 'No relevant information found in the knowledge base.';
      return results.map((r, i) => `[${i + 1}] ${r.documentTitle}:\n${r.content}`).join('\n\n');
    }

    if (toolName === 'save_info') {
      this.memory.updateSavedData(customerId, input.key ?? '', input.value ?? '');
      return `Saved: ${input.key} = ${input.value}`;
    }

    if (toolName === 'get_media') {
      const typeFilter = input.type === 'any' ? undefined : (input.type as any);
      const assets = this.media.search(input.query ?? '', typeFilter, 3);
      if (assets.length === 0) return 'No matching media found in the library.';
      return assets
        .map(a => `Name: ${a.name}\nType: ${a.type}\nURL: ${a.url}\nDescription: ${a.description}`)
        .join('\n---\n');
    }

    return `Unknown tool: ${toolName}`;
  }

  private parseResponse(raw: string): { format: ResponseFormat; mediaUrl?: string; cleanText: string } {
    const formatMatch = raw.match(/FORMAT:(text|image|video|document)/i);
    const mediaMatch  = raw.match(/MEDIA_URL:(\S+)/i);

    const format: ResponseFormat = (() => {
      const f = (formatMatch?.[1] ?? 'text').toLowerCase();
      if (f === 'image' || f === 'video' || f === 'document') return f;
      return 'text';
    })();

    const mediaUrl = mediaMatch?.[1];
    const cleanText = raw
      .replace(/\n?FORMAT:\w+\s*$/im, '')
      .replace(/\n?MEDIA_URL:\S+\s*$/im, '')
      .trim();

    return { format, mediaUrl, cleanText };
  }

  private buildSystemPrompt(): string {
    const base = this.config.systemPrompt || DEFAULT_SYSTEM_PROMPT;
    return base
      .replace('{businessName}', this.config.businessName)
      .replace('{businessDescription}', this.config.businessDescription || '');
  }

  updateConfig(config: BotConfig): void {
    this.config = config;
    this.client = new Anthropic({ apiKey: config.anthropicApiKey });
  }
}
