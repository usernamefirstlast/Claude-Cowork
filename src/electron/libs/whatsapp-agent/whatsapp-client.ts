import type { IncomingWhatsAppMessage, MessageType, ResponseFormat } from './types.js';

const WHATSAPP_API_BASE = 'https://graph.facebook.com/v18.0';

export class WhatsAppClient {
  private phoneNumberId: string;
  private accessToken: string;
  private whisperApiKey?: string;

  constructor(phoneNumberId: string, accessToken: string, whisperApiKey?: string) {
    this.phoneNumberId = phoneNumberId;
    this.accessToken = accessToken;
    this.whisperApiKey = whisperApiKey;
  }

  // ─── Sending messages ────────────────────────────────────────────────────

  async sendText(to: string, text: string): Promise<void> {
    await this.apiPost('messages', {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body: text },
    });
  }

  async sendImage(to: string, imageUrl: string, caption?: string): Promise<void> {
    await this.apiPost('messages', {
      messaging_product: 'whatsapp',
      to,
      type: 'image',
      image: { link: imageUrl, caption },
    });
  }

  async sendVideo(to: string, videoUrl: string, caption?: string): Promise<void> {
    await this.apiPost('messages', {
      messaging_product: 'whatsapp',
      to,
      type: 'video',
      video: { link: videoUrl, caption },
    });
  }

  async sendDocument(to: string, documentUrl: string, filename?: string, caption?: string): Promise<void> {
    await this.apiPost('messages', {
      messaging_product: 'whatsapp',
      to,
      type: 'document',
      document: { link: documentUrl, filename: filename ?? 'document.pdf', caption },
    });
  }

  // ─── Media handling ───────────────────────────────────────────────────────

  /**
   * Resolve a WhatsApp media ID to a publicly-accessible download URL.
   */
  async getMediaUrl(mediaId: string): Promise<string | null> {
    try {
      const res = await fetch(`${WHATSAPP_API_BASE}/${mediaId}`, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
      if (!res.ok) return null;
      const data = await res.json() as { url?: string };
      return data.url ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Download media bytes from a WhatsApp CDN URL.
   */
  async downloadMedia(url: string): Promise<Buffer | null> {
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      return Buffer.from(buf);
    } catch {
      return null;
    }
  }

  /**
   * Transcribe an audio media ID.
   * Uses OpenAI Whisper if a key is configured; otherwise returns a placeholder.
   */
  async transcribeAudio(mediaId: string, mimeType?: string): Promise<string> {
    const url = await this.getMediaUrl(mediaId);
    if (!url) return '[Audio message — could not retrieve media]';

    if (this.whisperApiKey) {
      return this.transcribeWithWhisper(url, mimeType);
    }

    return '[Voice message received — configure a Whisper API key in Bot Settings to enable transcription]';
  }

  private async transcribeWithWhisper(url: string, mimeType?: string): Promise<string> {
    const audioBuffer = await this.downloadMedia(url);
    if (!audioBuffer) return '[Audio message — download failed]';

    const ext = mimeType?.includes('ogg') ? 'ogg' : mimeType?.includes('mp4') ? 'mp4' : 'ogg';
    const formData = new FormData();
    const audioArrayBuffer = audioBuffer.buffer.slice(audioBuffer.byteOffset, audioBuffer.byteOffset + audioBuffer.byteLength) as ArrayBuffer;
    formData.append('file', new Blob([audioArrayBuffer], { type: mimeType ?? 'audio/ogg' }), `audio.${ext}`);
    formData.append('model', 'whisper-1');

    try {
      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.whisperApiKey}` },
        body: formData,
      });
      if (!res.ok) return '[Audio message — transcription failed]';
      const data = await res.json() as { text?: string };
      return data.text ?? '[Audio message — empty transcription]';
    } catch {
      return '[Audio message — transcription error]';
    }
  }

  // ─── Webhook parsing ──────────────────────────────────────────────────────

  /**
   * Parse a raw WhatsApp webhook payload into IncomingWhatsAppMessage(s).
   */
  parseWebhookPayload(body: unknown): IncomingWhatsAppMessage[] {
    const payload = body as any;
    if (payload?.object !== 'whatsapp_business_account') return [];

    const messages: IncomingWhatsAppMessage[] = [];

    for (const entry of (payload.entry ?? []) as any[]) {
      for (const change of (entry.changes ?? []) as any[]) {
        if (change.field !== 'messages') continue;
        const value = change.value as any;
        for (const msg of (value.messages ?? []) as any[]) {
          const parsed = this.parseMessage(msg);
          if (parsed) messages.push(parsed);
        }
      }
    }

    return messages;
  }

  private parseMessage(msg: any): IncomingWhatsAppMessage | null {
    const type: MessageType = msg.type ?? 'unknown';
    const base: IncomingWhatsAppMessage = {
      messageId: msg.id,
      from: msg.from,
      type,
      timestamp: parseInt(msg.timestamp, 10) * 1000,
    };

    switch (type) {
      case 'text':
        return { ...base, text: msg.text?.body };
      case 'audio':
        return { ...base, mediaId: msg.audio?.id, mimeType: msg.audio?.mime_type };
      case 'image':
        return { ...base, mediaId: msg.image?.id, mimeType: msg.image?.mime_type, caption: msg.image?.caption };
      case 'video':
        return { ...base, mediaId: msg.video?.id, mimeType: msg.video?.mime_type, caption: msg.video?.caption };
      case 'document':
        return { ...base, mediaId: msg.document?.id, mimeType: msg.document?.mime_type, filename: msg.document?.filename, caption: msg.document?.caption };
      case 'sticker':
        return { ...base, mediaId: msg.sticker?.id, mimeType: msg.sticker?.mime_type };
      default:
        return { ...base };
    }
  }

  // ─── Send a response based on AI format choice ────────────────────────────

  async sendResponse(
    to: string,
    text: string,
    format: ResponseFormat,
    mediaUrl?: string
  ): Promise<void> {
    switch (format) {
      case 'image':
        if (mediaUrl) {
          await this.sendImage(to, mediaUrl, text);
        } else {
          await this.sendText(to, text);
        }
        break;
      case 'video':
        if (mediaUrl) {
          await this.sendVideo(to, mediaUrl, text);
        } else {
          await this.sendText(to, text);
        }
        break;
      case 'document':
        if (mediaUrl) {
          await this.sendDocument(to, mediaUrl, undefined, text);
        } else {
          await this.sendText(to, text);
        }
        break;
      default:
        await this.sendText(to, text);
    }
  }

  // ─── Internal helpers ─────────────────────────────────────────────────────

  private async apiPost(endpoint: string, body: unknown): Promise<void> {
    const url = `${WHATSAPP_API_BASE}/${this.phoneNumberId}/${endpoint}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const error = await res.text();
      throw new Error(`WhatsApp API error ${res.status}: ${error}`);
    }
  }

  updateCredentials(phoneNumberId: string, accessToken: string, whisperApiKey?: string): void {
    this.phoneNumberId = phoneNumberId;
    this.accessToken = accessToken;
    this.whisperApiKey = whisperApiKey;
  }
}
