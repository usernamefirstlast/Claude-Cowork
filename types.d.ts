type Statistics = {
    cpuUsage: number;
    ramUsage: number;
    storageData: number;
}

type StaticData = {
    totalStorage: number;
    cpuModel: string;
    totalMemoryGB: number;
}

type UnsubscribeFunction = () => void;

type BotConfig = {
    businessName: string;
    businessDescription: string;
    systemPrompt: string;
    whatsappPhoneNumberId: string;
    whatsappAccessToken: string;
    webhookVerifyToken: string;
    anthropicApiKey: string;
    maxMemoryTurns: number;
    webhookPort: number;
    openaiApiKey?: string;
    /** @deprecated use openaiApiKey */
    whisperApiKey?: string;
    googleDrive?: {
        enabled: boolean;
        folderId: string;
        serviceAccountJson: string;
        syncIntervalMinutes: number;
        lastSyncedAt?: number;
    };
};

type BotStats = {
    messagesProcessed: number;
    activeConversations: number;
    documentsInKB: number;
    mediaAssets: number;
    status: "stopped" | "starting" | "running" | "error";
    lastError?: string;
    startedAt?: number;
    embeddingsEnabled: boolean;
    googleDriveEnabled: boolean;
};

type BotConversationSummary = {
    customerId: string;
    messageCount: number;
    lastMessage: string;
    lastUpdated: number;
};

type BotConversationTurn = {
    role: "user" | "assistant";
    content: string;
    timestamp: number;
};

type BotConversation = {
    customerId: string;
    turns: BotConversationTurn[];
    savedData: Record<string, string>;
    lastUpdated: number;
};

type KBDocument = {
    id: string;
    title: string;
    source: string;
    content: string;
    chunkCount: number;
    addedAt: number;
};

type MediaAsset = {
    id: string;
    name: string;
    type: "image" | "video" | "document";
    url: string;
    description: string;
    tags: string[];
    addedAt: number;
};

type DriveSeenFile = {
    fileId: string;
    name: string;
    processedAt: number;
};

type EventPayloadMapping = {
    statistics: Statistics;
    getStaticData: StaticData;
    "generate-session-title": string;
    "get-recent-cwds": string[];
    "select-directory": string | null;
    "get-api-config": { apiKey: string; baseURL: string; model: string; apiType?: "anthropic" } | null;
    "save-api-config": { success: boolean; error?: string };
    // WhatsApp Bot IPC
    "bot:start": { success: boolean; error?: string };
    "bot:stop": { success: boolean };
    "bot:get-config": BotConfig;
    "bot:save-config": { success: boolean; error?: string };
    "bot:get-stats": BotStats;
    "bot:list-conversations": BotConversationSummary[];
    "bot:get-conversation": BotConversation;
    "bot:add-document": { success: boolean; document?: KBDocument; error?: string };
    "bot:add-pdf": { success: boolean; document?: KBDocument; error?: string };
    "bot:list-documents": KBDocument[];
    "bot:delete-document": { success: boolean };
    "bot:test-message": { success: boolean; response?: string; format?: string; mediaUrl?: string; error?: string };
    // Media assets
    "bot:add-media": { success: boolean; asset?: MediaAsset; error?: string };
    "bot:list-media": MediaAsset[];
    "bot:delete-media": { success: boolean };
    // Google Drive
    "bot:sync-drive": { processed: number; errors: string[] };
    "bot:list-drive-seen": DriveSeenFile[];
}

interface Window {
    electron: {
        subscribeStatistics: (callback: (statistics: Statistics) => void) => UnsubscribeFunction;
        getStaticData: () => Promise<StaticData>;
        // Claude Agent IPC APIs
        sendClientEvent: (event: any) => void;
        onServerEvent: (callback: (event: any) => void) => UnsubscribeFunction;
        generateSessionTitle: (userInput: string | null) => Promise<string>;
        getRecentCwds: (limit?: number) => Promise<string[]>;
        selectDirectory: () => Promise<string | null>;
        getApiConfig: () => Promise<{ apiKey: string; baseURL: string; model: string; apiType?: "anthropic" } | null>;
        saveApiConfig: (config: { apiKey: string; baseURL: string; model: string; apiType?: "anthropic" }) => Promise<{ success: boolean; error?: string }>;
        // WhatsApp Bot APIs
        botStart: () => Promise<{ success: boolean; error?: string }>;
        botStop: () => Promise<{ success: boolean }>;
        botGetConfig: () => Promise<BotConfig>;
        botSaveConfig: (config: BotConfig) => Promise<{ success: boolean; error?: string }>;
        botGetStats: () => Promise<BotStats>;
        botListConversations: () => Promise<BotConversationSummary[]>;
        botGetConversation: (customerId: string) => Promise<BotConversation>;
        botAddDocument: (doc: { title: string; source: string; content: string }) => Promise<{ success: boolean; document?: KBDocument; error?: string }>;
        botAddPdf: (filePath: string, title?: string) => Promise<{ success: boolean; document?: KBDocument; error?: string }>;
        botPickAndAddPdf: () => Promise<{ success: boolean; document?: KBDocument; error?: string; cancelled?: boolean }>;
        botListDocuments: () => Promise<KBDocument[]>;
        botDeleteDocument: (id: string) => Promise<{ success: boolean }>;
        botTestMessage: (message: string, customerId?: string) => Promise<{ success: boolean; response?: string; format?: string; mediaUrl?: string; error?: string }>;
        onBotEvent: (callback: (event: any) => void) => UnsubscribeFunction;
        // Media assets
        botAddMedia: (asset: Omit<MediaAsset, "id" | "addedAt">) => Promise<{ success: boolean; asset?: MediaAsset; error?: string }>;
        botListMedia: () => Promise<MediaAsset[]>;
        botDeleteMedia: (id: string) => Promise<{ success: boolean }>;
        // Google Drive
        botSyncDrive: () => Promise<{ processed: number; errors: string[] }>;
        botListDriveSeen: () => Promise<DriveSeenFile[]>;
    }
}
