import electron from "electron";

electron.contextBridge.exposeInMainWorld("electron", {
    subscribeStatistics: (callback) =>
        ipcOn("statistics", stats => {
            callback(stats);
        }),
    getStaticData: () => ipcInvoke("getStaticData"),
    
    // Claude Agent IPC APIs
    sendClientEvent: (event: any) => {
        electron.ipcRenderer.send("client-event", event);
    },
    onServerEvent: (callback: (event: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, payload: string) => {
            try {
                const event = JSON.parse(payload);
                callback(event);
            } catch (error) {
                console.error("Failed to parse server event:", error);
            }
        };
        electron.ipcRenderer.on("server-event", cb);
        return () => electron.ipcRenderer.off("server-event", cb);
    },
    generateSessionTitle: (userInput: string | null) =>
        ipcInvoke("generate-session-title", userInput),
    getRecentCwds: (limit?: number) =>
        ipcInvoke("get-recent-cwds", limit),
    selectDirectory: () =>
        ipcInvoke("select-directory"),
    getApiConfig: () =>
        ipcInvoke("get-api-config"),
    saveApiConfig: (config: any) =>
        ipcInvoke("save-api-config", config),
    // WhatsApp Bot
    botStart: () =>
        ipcInvoke("bot:start"),
    botStop: () =>
        ipcInvoke("bot:stop"),
    botGetConfig: () =>
        ipcInvoke("bot:get-config"),
    botSaveConfig: (config: any) =>
        ipcInvoke("bot:save-config", config),
    botGetStats: () =>
        ipcInvoke("bot:get-stats"),
    botListConversations: () =>
        ipcInvoke("bot:list-conversations"),
    botGetConversation: (customerId: string) =>
        ipcInvoke("bot:get-conversation", customerId),
    botAddDocument: (doc: any) =>
        ipcInvoke("bot:add-document", doc),
    botAddPdf: (filePath: string, title?: string) =>
        ipcInvoke("bot:add-pdf", filePath, title),
    botPickAndAddPdf: () =>
        ipcInvoke("bot:pick-and-add-pdf" as any),
    botListDocuments: () =>
        ipcInvoke("bot:list-documents"),
    botDeleteDocument: (id: string) =>
        ipcInvoke("bot:delete-document", id),
    botTestMessage: (message: string, customerId?: string) =>
        ipcInvoke("bot:test-message", message, customerId),
    onBotEvent: (callback: (event: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, payload: string) => {
            try { callback(JSON.parse(payload)); } catch { /* ignore */ }
        };
        electron.ipcRenderer.on("bot-event", cb);
        return () => electron.ipcRenderer.off("bot-event", cb);
    },
    // Media assets
    botAddMedia: (asset: any) =>
        ipcInvoke("bot:add-media" as any, asset),
    botListMedia: () =>
        ipcInvoke("bot:list-media" as any),
    botDeleteMedia: (id: string) =>
        ipcInvoke("bot:delete-media" as any, id),
    // Google Drive
    botSyncDrive: () =>
        ipcInvoke("bot:sync-drive" as any),
    botListDriveSeen: () =>
        ipcInvoke("bot:list-drive-seen" as any),
} satisfies Window['electron'])

function ipcInvoke<Key extends keyof EventPayloadMapping>(key: Key, ...args: any[]): Promise<EventPayloadMapping[Key]> {
    return electron.ipcRenderer.invoke(key, ...args);
}

function ipcOn<Key extends keyof EventPayloadMapping>(key: Key, callback: (payload: EventPayloadMapping[Key]) => void) {
    const cb = (_: Electron.IpcRendererEvent, payload: any) => callback(payload)
    electron.ipcRenderer.on(key, cb);
    return () => electron.ipcRenderer.off(key, cb)
}
