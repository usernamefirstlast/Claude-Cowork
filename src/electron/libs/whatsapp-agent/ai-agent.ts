import Anthropic from '@anthropic-ai/sdk';
import type { KnowledgeBase } from './knowledge-base.js';
import type { MemoryStore } from './memory-store.js';
import type { BotConfig, ResponseFormat } from './types.js';
import { DEFAULT_SYSTEM_PROMPT } from './types.js';

const MODEL = 'claude-opus-4-6';

export interface AgentResult {
  text: string;
  format: ResponseFormat;
}

export class AIAgent {
  private client: Anthropic;
  private config: BotConfig;
  private kb: KnowledgeBase;
  private memory: MemoryStore;

  constructor(config: BotConfig, kb: KnowledgeBase, memory: MemoryStore) {
    this.client = new Anthropic({ apiKey: config.anthropicApiKey });
    this.config = config;
    this.kb = kb;
    this.memory = memory;
  }

  async processMessage(customerId: string, userMessage: string): Promise<AgentResult> {
    // Load conversation history
    const conversation = this.memory.getOrCreateConversation(
      customerId,
      this.config.maxMemoryTurns
    );

    // Persist user turn
    this.memory.addTurn(customerId, {
      role: 'user',
      content: userMessage,
      timestamp: Date.now(),
    });

    // Build system prompt
    const systemPrompt = this.buildSystemPrompt();

    // Build messages array from history + current message
    const messages: Anthropic.MessageParam[] = [
      ...conversation.turns.map(t => ({
        role: t.role as 'user' | 'assistant',
        content: t.content,
      })),
      { role: 'user', content: userMessage },
    ];

    // Define tools
    const tools: Anthropic.Tool[] = [
      {
        name: 'get_info',
        description:
          'Search the business knowledge base for product information, pricing, policies, or any other business data. Use this before answering questions about products or services.',
        input_schema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'The search query to look up in the knowledge base',
            },
          },
          required: ['query'],
        },
      },
      {
        name: 'save_info',
        description:
          'Save important information about this customer: their name, email, product interest, complaint, order details, or any data the business owner should know.',
        input_schema: {
          type: 'object',
          properties: {
            key: {
              type: 'string',
              description: 'Category of information (e.g. "name", "email", "interest", "complaint")',
            },
            value: {
              type: 'string',
              description: 'The value to store',
            },
          },
          required: ['key', 'value'],
        },
      },
    ];

    // Run the agentic loop
    let currentMessages = [...messages];

    for (let iteration = 0; iteration < 10; iteration++) {
      const response = await this.client.messages.create({
        model: MODEL,
        max_tokens: 1024,
        thinking: { type: 'adaptive' },
        system: systemPrompt,
        tools,
        messages: currentMessages,
      });

      if (response.stop_reason === 'end_turn') {
        // Extract the final text response
        const textBlock = response.content.find(b => b.type === 'text');
        const rawText = textBlock?.text ?? '';

        // Parse FORMAT directive from response
        const format = this.parseFormat(rawText);
        const cleanText = rawText.replace(/\n?FORMAT:\w+\s*$/, '').trim();

        // Persist assistant turn (clean version)
        this.memory.addTurn(customerId, {
          role: 'assistant',
          content: cleanText,
          timestamp: Date.now(),
        });

        return { text: cleanText, format };
      }

      if (response.stop_reason === 'tool_use') {
        // Append assistant response (with tool_use blocks)
        currentMessages.push({ role: 'assistant', content: response.content });

        // Execute each tool call
        const toolResults: Anthropic.ToolResultBlockParam[] = [];

        for (const block of response.content) {
          if (block.type !== 'tool_use') continue;

          const result = await this.executeTool(
            customerId,
            block.name,
            block.input as Record<string, string>
          );

          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: result,
          });
        }

        currentMessages.push({ role: 'user', content: toolResults });
        continue;
      }

      // Unexpected stop reason — break and return what we have
      break;
    }

    return { text: 'I apologize, I was unable to process your request. Please try again.', format: 'text' };
  }

  private async executeTool(
    customerId: string,
    toolName: string,
    input: Record<string, string>
  ): Promise<string> {
    if (toolName === 'get_info') {
      const results = this.kb.search(input.query ?? '', 5);
      if (results.length === 0) {
        return 'No relevant information found in the knowledge base.';
      }
      return results
        .map((r, i) => `[${i + 1}] ${r.documentTitle}: ${r.content}`)
        .join('\n\n');
    }

    if (toolName === 'save_info') {
      this.memory.updateSavedData(customerId, input.key ?? '', input.value ?? '');
      return `Saved: ${input.key} = ${input.value}`;
    }

    return `Unknown tool: ${toolName}`;
  }

  private buildSystemPrompt(): string {
    const base = this.config.systemPrompt || DEFAULT_SYSTEM_PROMPT;
    return base
      .replace('{businessName}', this.config.businessName)
      .replace('{businessDescription}', this.config.businessDescription || '');
  }

  private parseFormat(text: string): ResponseFormat {
    const match = text.match(/FORMAT:(text|image|video|document)/i);
    if (!match) return 'text';
    const f = match[1].toLowerCase();
    if (f === 'image' || f === 'video' || f === 'document') return f;
    return 'text';
  }

  updateConfig(config: BotConfig): void {
    this.config = config;
    this.client = new Anthropic({ apiKey: config.anthropicApiKey });
  }
}
