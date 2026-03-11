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
    whisperApiKey?: string;
};

type BotStats = {
    messagesProcessed: number;
    activeConversations: number;
    documentsInKB: number;
    status: "stopped" | "starting" | "running" | "error";
    lastError?: string;
    startedAt?: number;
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
    "bot:list-documents": KBDocument[];
    "bot:delete-document": { success: boolean };
    "bot:test-message": { success: boolean; response?: string; format?: string; error?: string };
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
        botListDocuments: () => Promise<KBDocument[]>;
        botDeleteDocument: (id: string) => Promise<{ success: boolean }>;
        botTestMessage: (message: string, customerId?: string) => Promise<{ success: boolean; response?: string; format?: string; error?: string }>;
        onBotEvent: (callback: (event: any) => void) => UnsubscribeFunction;
    }
}
