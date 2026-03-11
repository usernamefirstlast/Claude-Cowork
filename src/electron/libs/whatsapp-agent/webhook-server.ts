import { createServer, IncomingMessage, ServerResponse, Server } from 'http';

type WebhookHandlers = {
  onVerify: (mode: string, token: string, challenge: string) => string | null;
  onMessage: (body: unknown) => void;
  onError?: (err: Error) => void;
};

export class WebhookServer {
  private server: Server | null = null;
  private port: number;
  private handlers: WebhookHandlers;

  constructor(port: number, handlers: WebhookHandlers) {
    this.port = port;
    this.handlers = handlers;
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = createServer((req, res) => {
        this.handleRequest(req, res).catch(err => {
          this.handlers.onError?.(err);
          res.writeHead(500).end('Internal error');
        });
      });

      this.server.on('error', reject);

      this.server.listen(this.port, '0.0.0.0', () => {
        resolve();
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server) { resolve(); return; }
      this.server.close(() => {
        this.server = null;
        resolve();
      });
    });
  }

  isRunning(): boolean {
    return this.server?.listening ?? false;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', `http://localhost:${this.port}`);

    // WhatsApp webhook verification (GET)
    if (req.method === 'GET' && url.pathname === '/webhook') {
      const mode      = url.searchParams.get('hub.mode')        ?? '';
      const token     = url.searchParams.get('hub.verify_token') ?? '';
      const challenge = url.searchParams.get('hub.challenge')    ?? '';

      const result = this.handlers.onVerify(mode, token, challenge);
      if (result) {
        res.writeHead(200, { 'Content-Type': 'text/plain' }).end(result);
      } else {
        res.writeHead(403).end('Forbidden');
      }
      return;
    }

    // WhatsApp incoming messages (POST)
    if (req.method === 'POST' && url.pathname === '/webhook') {
      const body = await this.readBody(req);
      try {
        const parsed = JSON.parse(body);
        this.handlers.onMessage(parsed);
        res.writeHead(200).end('OK');
      } catch {
        res.writeHead(400).end('Bad Request');
      }
      return;
    }

    // Health-check
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
         .end(JSON.stringify({ status: 'ok', timestamp: Date.now() }));
      return;
    }

    res.writeHead(404).end('Not Found');
  }

  private readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks).toString()));
      req.on('error', reject);
    });
  }
}
