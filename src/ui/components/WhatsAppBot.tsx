import { useCallback, useEffect, useRef, useState } from "react";

// ─── Types (mirrors types.d.ts globals) ─────────────────────────────────────

type Tab = "dashboard" | "conversations" | "knowledge" | "media" | "gdrive" | "config" | "test";

// ─── Shared helpers ───────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const colours: Record<string, string> = {
    running:  "bg-green-100  text-green-700  border-green-200",
    starting: "bg-yellow-100 text-yellow-700 border-yellow-200",
    stopped:  "bg-gray-100   text-gray-500   border-gray-200",
    error:    "bg-red-100    text-red-700    border-red-200",
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${colours[status] ?? colours.stopped}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${status === "running" ? "bg-green-500 animate-pulse" : status === "starting" ? "bg-yellow-500" : status === "error" ? "bg-red-500" : "bg-gray-400"}`} />
      {status}
    </span>
  );
}

function Pill({ label, active }: { label: string; active: boolean }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${active ? "bg-green-100 text-green-700 border-green-200" : "bg-gray-100 text-gray-500 border-gray-200"}`}>
      {label}
    </span>
  );
}

// ─── Dashboard Tab ────────────────────────────────────────────────────────────

function DashboardTab({
  stats,
  onStart,
  onStop,
  webhookPort,
}: {
  stats: BotStats;
  onStart: () => void;
  onStop: () => void;
  webhookPort: number;
}) {
  const isRunning = stats.status === "running";
  const isStarting = stats.status === "starting";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-ink-800">Bot Status</h2>
          {stats.lastError && (
            <p className="mt-1 text-xs text-red-600">{stats.lastError}</p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={stats.status} />
          {isRunning ? (
            <button
              onClick={onStop}
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100 transition-colors"
            >
              Stop Bot
            </button>
          ) : (
            <button
              onClick={onStart}
              disabled={isStarting}
              className="rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50 transition-colors"
            >
              {isStarting ? "Starting…" : "Start Bot"}
            </button>
          )}
        </div>
      </div>

      {/* Feature pills */}
      <div className="flex gap-2 flex-wrap">
        <Pill label="Vector Embeddings" active={stats.embeddingsEnabled} />
        <Pill label="Google Drive Sync" active={stats.googleDriveEnabled} />
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 gap-4">
        {[
          { label: "Messages Processed",       value: stats.messagesProcessed },
          { label: "Active Conversations (24h)", value: stats.activeConversations },
          { label: "Documents in KB",            value: stats.documentsInKB },
          { label: "Media Assets",               value: stats.mediaAssets },
        ].map(s => (
          <div key={s.label} className="rounded-xl border border-ink-900/10 bg-white p-4">
            <div className="text-2xl font-bold text-ink-800">{s.value}</div>
            <div className="mt-1 text-xs text-muted">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Webhook info */}
      {isRunning && (
        <div className="rounded-xl border border-green-200 bg-green-50 p-4">
          <div className="text-sm font-medium text-green-800">Webhook listening</div>
          <div className="mt-1 font-mono text-xs text-green-700">
            http://localhost:{webhookPort}/webhook
          </div>
          <p className="mt-2 text-xs text-green-600">
            Point your WhatsApp Business webhook to this URL (use ngrok or a tunnel for public access).
          </p>
        </div>
      )}

      {stats.startedAt && (
        <p className="text-xs text-muted">
          Started {new Date(stats.startedAt).toLocaleTimeString()}
        </p>
      )}
    </div>
  );
}

// ─── Conversations Tab ────────────────────────────────────────────────────────

function ConversationsTab() {
  const [conversations, setConversations] = useState<BotConversationSummary[]>([]);
  const [selected, setSelected] = useState<BotConversation | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const list = await window.electron.botListConversations();
    setConversations(list);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const openConversation = async (customerId: string) => {
    const conv = await window.electron.botGetConversation(customerId);
    setSelected(conv);
  };

  if (selected) {
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSelected(null)}
            className="rounded-lg border border-ink-900/10 px-3 py-1.5 text-sm hover:bg-ink-900/5 transition-colors"
          >
            ← Back
          </button>
          <div>
            <div className="font-medium text-ink-800">{selected.customerId}</div>
            {Object.keys(selected.savedData).length > 0 && (
              <div className="mt-0.5 flex flex-wrap gap-1">
                {Object.entries(selected.savedData).map(([k, v]) => (
                  <span key={k} className="rounded-full bg-accent-subtle px-2 py-0.5 text-xs text-accent-700">
                    {k}: {v}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="space-y-2 max-h-96 overflow-y-auto">
          {selected.turns.map((turn, i) => (
            <div
              key={i}
              className={`flex ${turn.role === "user" ? "justify-start" : "justify-end"}`}
            >
              <div
                className={`max-w-[75%] rounded-2xl px-4 py-2 text-sm ${
                  turn.role === "user"
                    ? "bg-ink-900/5 text-ink-700"
                    : "bg-accent text-white"
                }`}
              >
                <p>{turn.content}</p>
                <p className={`mt-1 text-xs ${turn.role === "user" ? "text-muted" : "text-white/70"}`}>
                  {new Date(turn.timestamp).toLocaleTimeString()}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (loading) {
    return <div className="py-12 text-center text-sm text-muted">Loading…</div>;
  }

  if (conversations.length === 0) {
    return (
      <div className="py-12 text-center">
        <div className="text-4xl">💬</div>
        <p className="mt-3 text-sm text-muted">No conversations yet. Start the bot and send a WhatsApp message.</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {conversations.map(c => (
        <button
          key={c.customerId}
          onClick={() => openConversation(c.customerId)}
          className="w-full rounded-xl border border-ink-900/10 bg-white p-4 text-left hover:bg-ink-900/5 transition-colors"
        >
          <div className="flex items-center justify-between">
            <div className="font-medium text-ink-800">{c.customerId}</div>
            <div className="text-xs text-muted">{new Date(c.lastUpdated).toLocaleDateString()}</div>
          </div>
          <div className="mt-1 truncate text-sm text-muted">{c.lastMessage || "No messages"}</div>
          <div className="mt-1 text-xs text-muted">{c.messageCount} messages</div>
        </button>
      ))}
    </div>
  );
}

// ─── Knowledge Base Tab ───────────────────────────────────────────────────────

function KnowledgeBaseTab() {
  const [documents, setDocuments] = useState<KBDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [source, setSource] = useState("");
  const [content, setContent] = useState("");
  const [adding, setAdding] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setDocuments(await window.electron.botListDocuments());
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleAdd = async () => {
    if (!title.trim() || !content.trim()) {
      setError("Title and content are required");
      return;
    }
    setAdding(true);
    setError(null);
    const result = await window.electron.botAddDocument({ title, source, content });
    if (result.success) {
      setTitle(""); setSource(""); setContent("");
      setAddOpen(false);
      await load();
    } else {
      setError(result.error ?? "Failed to add document");
    }
    setAdding(false);
  };

  const handleUploadPdf = async () => {
    setUploadingPdf(true);
    setError(null);
    const result = await window.electron.botPickAndAddPdf();
    if (result.cancelled) {
      setUploadingPdf(false);
      return;
    }
    if (result.success) {
      await load();
    } else {
      setError(result.error ?? "Failed to parse PDF");
    }
    setUploadingPdf(false);
  };

  const handleDelete = async (id: string) => {
    await window.electron.botDeleteDocument(id);
    await load();
  };

  if (loading) {
    return <div className="py-12 text-center text-sm text-muted">Loading…</div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-medium text-ink-700">Knowledge Base Documents</h2>
          <p className="text-xs text-muted">Add your product catalogue, FAQs, or any business documents.</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleUploadPdf}
            disabled={uploadingPdf}
            className="rounded-lg border border-ink-900/10 bg-white px-3 py-1.5 text-sm font-medium text-ink-700 hover:bg-ink-900/5 disabled:opacity-50 transition-colors"
          >
            {uploadingPdf ? "Parsing PDF…" : "Upload PDF"}
          </button>
          <button
            onClick={() => setAddOpen(true)}
            className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover transition-colors"
          >
            + Paste Text
          </button>
        </div>
      </div>

      {addOpen && (
        <div className="rounded-xl border border-ink-900/10 bg-white p-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-ink-700 mb-1">Title *</label>
            <input
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="e.g. Product Catalogue 2024"
              className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-700 mb-1">Source (optional)</label>
            <input
              value={source}
              onChange={e => setSource(e.target.value)}
              placeholder="e.g. Google Drive / manual"
              className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-700 mb-1">Content *</label>
            <textarea
              value={content}
              onChange={e => setContent(e.target.value)}
              placeholder="Paste the full text of your document here…"
              rows={6}
              className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent resize-none"
            />
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button
              onClick={handleAdd}
              disabled={adding}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
            >
              {adding ? "Adding…" : "Add Document"}
            </button>
            <button
              onClick={() => { setAddOpen(false); setError(null); }}
              className="rounded-lg border border-ink-900/10 px-4 py-2 text-sm text-ink-700 hover:bg-ink-900/5 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && !addOpen && <p className="text-xs text-red-600">{error}</p>}

      {documents.length === 0 && !addOpen && (
        <div className="py-12 text-center">
          <div className="text-4xl">📚</div>
          <p className="mt-3 text-sm text-muted">No documents yet. Upload a PDF or paste text for the AI to reference.</p>
        </div>
      )}

      {documents.map(doc => (
        <div key={doc.id} className="rounded-xl border border-ink-900/10 bg-white p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="font-medium text-ink-800 truncate">{doc.title}</div>
              {doc.source && <div className="text-xs text-muted">{doc.source}</div>}
              <div className="mt-1 flex gap-3 text-xs text-muted">
                <span>{doc.chunkCount} chunks</span>
                <span>{new Date(doc.addedAt).toLocaleDateString()}</span>
              </div>
            </div>
            <button
              onClick={() => handleDelete(doc.id)}
              className="flex-shrink-0 rounded-lg p-1.5 text-muted hover:bg-red-50 hover:text-red-600 transition-colors"
              aria-label="Delete document"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M4 7h16" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                <path d="M7 7l1 12a1 1 0 0 0 1 .9h6a1 1 0 0 0 1-.9l1-12" />
              </svg>
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Media Library Tab ────────────────────────────────────────────────────────

function MediaTab() {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ name: "", type: "image" as MediaAsset["type"], url: "", description: "", tags: "" });
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setAssets(await window.electron.botListMedia());
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleAdd = async () => {
    if (!form.name.trim() || !form.url.trim()) {
      setError("Name and URL are required");
      return;
    }
    setAdding(true);
    setError(null);
    const result = await window.electron.botAddMedia({
      name: form.name,
      type: form.type,
      url: form.url,
      description: form.description,
      tags: form.tags.split(",").map(t => t.trim()).filter(Boolean),
    });
    if (result.success) {
      setForm({ name: "", type: "image", url: "", description: "", tags: "" });
      setAddOpen(false);
      await load();
    } else {
      setError(result.error ?? "Failed to add asset");
    }
    setAdding(false);
  };

  const handleDelete = async (id: string) => {
    await window.electron.botDeleteMedia(id);
    await load();
  };

  const typeIcon: Record<MediaAsset["type"], string> = { image: "🖼️", video: "🎬", document: "📄" };

  if (loading) return <div className="py-12 text-center text-sm text-muted">Loading…</div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-medium text-ink-700">Media Library</h2>
          <p className="text-xs text-muted">Product images, demo videos, and catalogs the bot can attach to replies.</p>
        </div>
        <button
          onClick={() => setAddOpen(true)}
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-hover transition-colors"
        >
          + Add Asset
        </button>
      </div>

      {addOpen && (
        <div className="rounded-xl border border-ink-900/10 bg-white p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-ink-700 mb-1">Name *</label>
              <input
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Product Hero Image"
                className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-700 mb-1">Type</label>
              <select
                value={form.type}
                onChange={e => setForm(f => ({ ...f, type: e.target.value as MediaAsset["type"] }))}
                className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent bg-white"
              >
                <option value="image">Image</option>
                <option value="video">Video</option>
                <option value="document">Document</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-700 mb-1">URL *</label>
            <input
              value={form.url}
              onChange={e => setForm(f => ({ ...f, url: e.target.value }))}
              placeholder="https://…"
              className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-700 mb-1">Description</label>
            <input
              value={form.description}
              onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              placeholder="Short description of the asset"
              className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-700 mb-1">Tags (comma-separated)</label>
            <input
              value={form.tags}
              onChange={e => setForm(f => ({ ...f, tags: e.target.value }))}
              placeholder="e.g. product, blue, sale"
              className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
            />
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button
              onClick={handleAdd}
              disabled={adding}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
            >
              {adding ? "Adding…" : "Add Asset"}
            </button>
            <button
              onClick={() => { setAddOpen(false); setError(null); }}
              className="rounded-lg border border-ink-900/10 px-4 py-2 text-sm text-ink-700 hover:bg-ink-900/5 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {assets.length === 0 && !addOpen && (
        <div className="py-12 text-center">
          <div className="text-4xl">🖼️</div>
          <p className="mt-3 text-sm text-muted">No media assets yet. Add images, videos, or documents for the bot to share with customers.</p>
        </div>
      )}

      {assets.map(asset => (
        <div key={asset.id} className="rounded-xl border border-ink-900/10 bg-white p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span>{typeIcon[asset.type]}</span>
                <span className="font-medium text-ink-800 truncate">{asset.name}</span>
                <span className="rounded-full bg-ink-900/5 px-2 py-0.5 text-xs text-muted">{asset.type}</span>
              </div>
              {asset.description && <div className="mt-0.5 text-xs text-muted">{asset.description}</div>}
              <div className="mt-1 font-mono text-xs text-muted truncate">{asset.url}</div>
              {asset.tags.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {asset.tags.map(tag => (
                    <span key={tag} className="rounded-full bg-accent-subtle px-1.5 py-0.5 text-xs text-accent-700">{tag}</span>
                  ))}
                </div>
              )}
            </div>
            <button
              onClick={() => handleDelete(asset.id)}
              className="flex-shrink-0 rounded-lg p-1.5 text-muted hover:bg-red-50 hover:text-red-600 transition-colors"
              aria-label="Delete asset"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M4 7h16" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                <path d="M7 7l1 12a1 1 0 0 0 1 .9h6a1 1 0 0 0 1-.9l1-12" />
              </svg>
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Google Drive Tab ─────────────────────────────────────────────────────────

function GoogleDriveTab() {
  const [config, setConfig] = useState<BotConfig | null>(null);
  const [seenFiles, setSeenFiles] = useState<DriveSeenFile[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ processed: number; errors: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSeen = useCallback(async () => {
    const files = await window.electron.botListDriveSeen();
    setSeenFiles(files);
  }, []);

  useEffect(() => {
    window.electron.botGetConfig().then(c => { setConfig(c); });
    loadSeen();
  }, [loadSeen]);

  const handleSave = async () => {
    if (!config) return;
    setSaving(true);
    setError(null);
    const result = await window.electron.botSaveConfig(config);
    if (result.success) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } else {
      setError(result.error ?? "Save failed");
    }
    setSaving(false);
  };

  const handleSync = async () => {
    setSyncing(true);
    setSyncResult(null);
    const result = await window.electron.botSyncDrive();
    setSyncResult(result);
    await loadSeen();
    setSyncing(false);
  };

  const drive = config?.googleDrive;

  const setDrive = (patch: Partial<NonNullable<BotConfig["googleDrive"]>>) => {
    setConfig(c => c ? {
      ...c,
      googleDrive: { ...c.googleDrive!, ...patch },
    } : c);
  };

  if (!config) return <div className="py-12 text-center text-sm text-muted">Loading…</div>;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-medium text-ink-700">Google Drive Sync</h2>
        <p className="text-xs text-muted">Automatically import documents from a Google Drive folder into the knowledge base.</p>
      </div>

      {/* Enable toggle */}
      <label className="flex items-center gap-3 cursor-pointer">
        <div
          onClick={() => setDrive({ enabled: !drive?.enabled })}
          className={`relative h-6 w-11 rounded-full transition-colors ${drive?.enabled ? "bg-accent" : "bg-gray-200"}`}
        >
          <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${drive?.enabled ? "translate-x-5" : ""}`} />
        </div>
        <span className="text-sm font-medium text-ink-700">Enable Google Drive Sync</span>
      </label>

      {drive?.enabled && (
        <>
          <div>
            <label className="block text-xs font-medium text-ink-700 mb-1">Folder ID</label>
            <input
              value={drive.folderId}
              onChange={e => setDrive({ folderId: e.target.value })}
              placeholder="Google Drive folder ID from URL"
              className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
            />
            <p className="mt-1 text-xs text-muted">From the folder URL: drive.google.com/drive/folders/<strong>THIS_PART</strong></p>
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-700 mb-1">Sync Interval (minutes)</label>
            <input
              type="number"
              value={drive.syncIntervalMinutes}
              onChange={e => setDrive({ syncIntervalMinutes: parseInt(e.target.value) || 0 })}
              placeholder="30"
              className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
            />
            <p className="mt-1 text-xs text-muted">Set to 0 for manual sync only.</p>
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-700 mb-1">Service Account JSON</label>
            <textarea
              value={drive.serviceAccountJson}
              onChange={e => setDrive({ serviceAccountJson: e.target.value })}
              placeholder='{"type":"service_account","project_id":"…"}'
              rows={6}
              className="w-full rounded-lg border border-ink-900/10 px-3 py-2 font-mono text-xs outline-none focus:border-accent resize-none"
            />
            <p className="mt-1 text-xs text-muted">Paste the full contents of your Google service account key JSON. Share the Drive folder with the service account email.</p>
          </div>
        </>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex gap-2">
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex-1 rounded-xl bg-accent py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
        >
          {saving ? "Saving…" : saved ? "Saved ✓" : "Save Settings"}
        </button>
        {drive?.enabled && (
          <button
            onClick={handleSync}
            disabled={syncing}
            className="rounded-xl border border-ink-900/10 px-4 py-2.5 text-sm font-medium text-ink-700 hover:bg-ink-900/5 disabled:opacity-50 transition-colors"
          >
            {syncing ? "Syncing…" : "Sync Now"}
          </button>
        )}
      </div>

      {syncResult && (
        <div className={`rounded-xl border p-3 text-sm ${syncResult.errors.length > 0 ? "border-yellow-200 bg-yellow-50" : "border-green-200 bg-green-50"}`}>
          <span className={syncResult.errors.length > 0 ? "text-yellow-800" : "text-green-800"}>
            Sync complete — {syncResult.processed} file(s) imported.
          </span>
          {syncResult.errors.length > 0 && (
            <ul className="mt-2 space-y-0.5">
              {syncResult.errors.map((e, i) => <li key={i} className="text-xs text-yellow-700">{e}</li>)}
            </ul>
          )}
        </div>
      )}

      {seenFiles.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-700 mb-2">Previously Synced Files</h3>
          <div className="space-y-1.5 max-h-64 overflow-y-auto">
            {seenFiles.map(f => (
              <div key={f.fileId} className="flex items-center justify-between rounded-lg border border-ink-900/10 bg-white px-3 py-2">
                <span className="text-sm text-ink-700 truncate">{f.name}</span>
                <span className="ml-3 flex-shrink-0 text-xs text-muted">{new Date(f.processedAt).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Config Tab ───────────────────────────────────────────────────────────────

function ConfigTab() {
  const [config, setConfig] = useState<BotConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.electron.botGetConfig().then(setConfig);
  }, []);

  const handleSave = async () => {
    if (!config) return;
    setSaving(true);
    setError(null);
    const result = await window.electron.botSaveConfig(config);
    if (result.success) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } else {
      setError(result.error ?? "Save failed");
    }
    setSaving(false);
  };

  if (!config) return <div className="py-12 text-center text-sm text-muted">Loading…</div>;

  const field = (
    label: string,
    key: keyof BotConfig,
    opts?: { placeholder?: string; type?: string; rows?: number; hint?: string }
  ) => (
    <div>
      <label className="block text-xs font-medium text-ink-700 mb-1">{label}</label>
      {opts?.rows ? (
        <textarea
          value={(config[key] as string) ?? ""}
          onChange={e => setConfig(c => c ? { ...c, [key]: e.target.value } : c)}
          placeholder={opts.placeholder}
          rows={opts.rows}
          className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent resize-none"
        />
      ) : (
        <input
          type={opts?.type ?? "text"}
          value={(config[key] as string | number) ?? ""}
          onChange={e => setConfig(c => c ? { ...c, [key]: opts?.type === "number" ? parseInt(e.target.value) || 0 : e.target.value } : c)}
          placeholder={opts?.placeholder}
          className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
        />
      )}
      {opts?.hint && <p className="mt-1 text-xs text-muted">{opts.hint}</p>}
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-ink-700 uppercase tracking-wide">Business</h3>
        {field("Business Name", "businessName", { placeholder: "e.g. Acme Store" })}
        {field("Business Description", "businessDescription", {
          placeholder: "Short description of what you sell / offer",
          rows: 2,
        })}
        {field("System Prompt", "systemPrompt", {
          placeholder: "Leave blank to use the default prompt. Use {businessName} as a placeholder.",
          rows: 5,
        })}
      </div>

      <hr className="border-ink-900/10" />

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-ink-700 uppercase tracking-wide">WhatsApp Business API</h3>
        {field("Phone Number ID", "whatsappPhoneNumberId", { placeholder: "From Meta Business Manager" })}
        {field("Access Token", "whatsappAccessToken", { type: "password", placeholder: "Permanent or temporary token" })}
        {field("Webhook Verify Token", "webhookVerifyToken", { placeholder: "Any secret string you set in Meta dashboard" })}
        {field("Webhook Port", "webhookPort", { type: "number", hint: "Local port for the webhook HTTP server (e.g. 3000)" })}
      </div>

      <hr className="border-ink-900/10" />

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-ink-700 uppercase tracking-wide">AI & Memory</h3>
        {field("Anthropic API Key", "anthropicApiKey", { type: "password", placeholder: "sk-ant-…" })}
        {field("Max Memory Turns", "maxMemoryTurns", {
          type: "number",
          hint: "Number of conversation turns to keep in memory per customer (default 20)",
        })}
      </div>

      <hr className="border-ink-900/10" />

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-ink-700 uppercase tracking-wide">OpenAI (optional)</h3>
        <div>
          <label className="block text-xs font-medium text-ink-700 mb-1">OpenAI API Key</label>
          <input
            type="password"
            value={config.openaiApiKey ?? ""}
            onChange={e => setConfig(c => c ? { ...c, openaiApiKey: e.target.value } : c)}
            placeholder="sk-… (leave blank to disable)"
            className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
          />
          <p className="mt-1 text-xs text-muted">
            Used for two features: <strong>voice note transcription</strong> via Whisper, and
            <strong> semantic vector search</strong> via text-embedding-3-small.
            Without this key, the bot falls back to keyword search only.
          </p>
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        onClick={handleSave}
        disabled={saving}
        className="w-full rounded-xl bg-accent py-2.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
      >
        {saving ? "Saving…" : saved ? "Saved ✓" : "Save Configuration"}
      </button>
    </div>
  );
}

// ─── Test Tab ─────────────────────────────────────────────────────────────────

function TestTab() {
  const [message, setMessage] = useState("");
  const [customerId, setCustomerId] = useState("test-customer");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const [history, setHistory] = useState<Array<{ role: string; text: string; format?: string; mediaUrl?: string }>>([]);

  const handleSend = async () => {
    if (!message.trim() || loading) return;
    const msg = message.trim();
    setMessage("");
    setError(null);
    setLoading(true);
    setHistory(h => [...h, { role: "user", text: msg }]);

    const result = await window.electron.botTestMessage(msg, customerId);
    if (result.success && result.response) {
      setHistory(h => [...h, { role: "assistant", text: result.response!, format: result.format, mediaUrl: result.mediaUrl }]);
    } else {
      setError(result.error ?? "Unknown error");
    }
    setLoading(false);
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [history]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <label className="block text-xs font-medium text-ink-700 mb-1">Simulated Customer ID</label>
          <input
            value={customerId}
            onChange={e => setCustomerId(e.target.value)}
            className="w-full rounded-lg border border-ink-900/10 px-3 py-2 text-sm outline-none focus:border-accent"
          />
        </div>
        <button
          onClick={() => { setHistory([]); setError(null); }}
          className="mt-5 rounded-lg border border-ink-900/10 px-3 py-2 text-sm hover:bg-ink-900/5 transition-colors"
        >
          Clear
        </button>
      </div>

      <div className="min-h-48 max-h-72 overflow-y-auto rounded-xl border border-ink-900/10 bg-white p-4 space-y-3">
        {history.length === 0 && (
          <p className="text-center text-sm text-muted py-8">Send a message to test the bot…</p>
        )}
        {history.map((item, i) => (
          <div key={i} className={`flex ${item.role === "user" ? "justify-start" : "justify-end"}`}>
            <div
              className={`max-w-[80%] rounded-2xl px-4 py-2 text-sm ${
                item.role === "user"
                  ? "bg-ink-900/5 text-ink-700"
                  : "bg-accent text-white"
              }`}
            >
              <p>{item.text}</p>
              {item.format && item.format !== "text" && (
                <span className="mt-1 block text-xs opacity-70">📎 Format: {item.format}</span>
              )}
              {item.mediaUrl && (
                <span className="mt-0.5 block font-mono text-xs opacity-70 truncate">{item.mediaUrl}</span>
              )}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-end">
            <div className="rounded-2xl bg-accent/20 px-4 py-2 text-sm text-accent">
              <span className="animate-pulse">Thinking…</span>
            </div>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}

      <div className="flex gap-2">
        <input
          value={message}
          onChange={e => setMessage(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
          placeholder="Type a test message…"
          disabled={loading}
          className="flex-1 rounded-xl border border-ink-900/10 px-4 py-2 text-sm outline-none focus:border-accent disabled:opacity-50"
        />
        <button
          onClick={handleSend}
          disabled={!message.trim() || loading}
          className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 transition-colors"
        >
          Send
        </button>
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function WhatsAppBot() {
  const [activeTab, setActiveTab] = useState<Tab>("dashboard");
  const [stats, setStats] = useState<BotStats>({
    messagesProcessed: 0,
    activeConversations: 0,
    documentsInKB: 0,
    mediaAssets: 0,
    status: "stopped",
    embeddingsEnabled: false,
    googleDriveEnabled: false,
  });
  const [webhookPort, setWebhookPort] = useState(3000);

  useEffect(() => {
    window.electron.botGetStats().then(setStats);
    window.electron.botGetConfig().then(c => setWebhookPort(c.webhookPort));
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      window.electron.botGetStats().then(setStats);
    }, 5000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const unsub = window.electron.onBotEvent((event: any) => {
      if (event.type === "status") {
        setStats(s => ({ ...s, status: event.status, lastError: event.error }));
      }
    });
    return unsub;
  }, []);

  const handleStart = async () => {
    setStats(s => ({ ...s, status: "starting" }));
    const result = await window.electron.botStart();
    if (!result.success) {
      setStats(s => ({ ...s, status: "error", lastError: result.error }));
    }
  };

  const handleStop = async () => {
    await window.electron.botStop();
    setStats(s => ({ ...s, status: "stopped" }));
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: "dashboard",     label: "Dashboard" },
    { id: "conversations", label: "Conversations" },
    { id: "knowledge",     label: "Knowledge Base" },
    { id: "media",         label: "Media Library" },
    { id: "gdrive",        label: "Google Drive" },
    { id: "config",        label: "Configuration" },
    { id: "test",          label: "Test Bot" },
  ];

  return (
    <div className="flex flex-1 flex-col ml-[280px] bg-surface-cream">
      {/* Header */}
      <div
        className="flex items-center justify-between h-12 border-b border-ink-900/10 bg-surface-cream px-6 select-none"
        style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
      >
        <div className="flex items-center gap-2">
          <span className="text-lg">💬</span>
          <span className="text-sm font-medium text-ink-700">WhatsApp AI Bot</span>
        </div>
        <StatusBadge status={stats.status} />
      </div>

      {/* Tabs */}
      <div className="flex border-b border-ink-900/10 bg-surface-cream px-6 overflow-x-auto" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex-shrink-0 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
              activeTab === tab.id
                ? "border-accent text-accent"
                : "border-transparent text-muted hover:text-ink-700"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-2xl">
          {activeTab === "dashboard"     && <DashboardTab stats={stats} onStart={handleStart} onStop={handleStop} webhookPort={webhookPort} />}
          {activeTab === "conversations" && <ConversationsTab />}
          {activeTab === "knowledge"     && <KnowledgeBaseTab />}
          {activeTab === "media"         && <MediaTab />}
          {activeTab === "gdrive"        && <GoogleDriveTab />}
          {activeTab === "config"        && <ConfigTab />}
          {activeTab === "test"          && <TestTab />}
        </div>
      </div>
    </div>
  );
}
