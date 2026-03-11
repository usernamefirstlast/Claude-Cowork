import { readFileSync } from 'fs';
import Anthropic from '@anthropic-ai/sdk';

const MAX_INLINE_BYTES = 20 * 1024 * 1024; // 20 MB — stay well under API limits

/**
 * Extract all text from a PDF file using Claude's native PDF understanding.
 * Uses the Files API for large files (>20 MB) and inline base64 for smaller ones.
 */
export async function parsePdf(filePath: string, anthropicApiKey: string): Promise<string> {
  const client = new Anthropic({ apiKey: anthropicApiKey });
  const fileBuffer = readFileSync(filePath);

  let docSource: Anthropic.DocumentBlockParam['source'];

  if (fileBuffer.byteLength <= MAX_INLINE_BYTES) {
    // Inline base64
    docSource = {
      type: 'base64',
      media_type: 'application/pdf',
      data: fileBuffer.toString('base64'),
    };
  } else {
    // Upload via Files API then reference by file_id
    const uploaded = await client.beta.files.upload(
      { file: new File([fileBuffer], 'document.pdf', { type: 'application/pdf' }) },
      { headers: { 'anthropic-beta': 'files-api-2025-04-14' } }
    );
    docSource = { type: 'file', file_id: uploaded.id } as any;
  }

  const response = await client.messages.create({
    model: 'claude-haiku-4-5',    // Cheapest model sufficient for text extraction
    max_tokens: 8192,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'document', source: docSource } as Anthropic.DocumentBlockParam,
          {
            type: 'text',
            text: 'Extract all text from this document. Preserve headings, sections, and structure using plain line breaks. Return only the document text — no commentary, no markdown formatting.',
          },
        ],
      },
    ],
  });

  const textBlock = response.content.find(b => b.type === 'text');
  return textBlock?.text ?? '';
}
