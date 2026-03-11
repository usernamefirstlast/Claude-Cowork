import { app, BrowserWindow, ipcMain, dialog, globalShortcut } from "electron"
import { execSync } from "child_process";
import { ipcMainHandle, isDev, DEV_PORT } from "./util.js";
import { getPreloadPath, getUIPath, getIconPath } from "./pathResolver.js";
import { getStaticData, pollResources, stopPolling } from "./test.js";
import { handleClientEvent, sessions, cleanupAllSessions } from "./ipc-handlers.js";
import { generateSessionTitle } from "./libs/util.js";
import { saveApiConfig } from "./libs/config-store.js";
import { getCurrentApiConfig } from "./libs/claude-settings.js";
import type { ClientEvent } from "./types.js";
import { WhatsAppBot } from "./libs/whatsapp-agent/index.js";
import "./libs/claude-settings.js";

let cleanupComplete = false;
let mainWindow: BrowserWindow | null = null;
let whatsappBot: WhatsAppBot | null = null;

function broadcastBotEvent(event: unknown) {
    const payload = JSON.stringify(event);
    for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send("bot-event", payload);
    }
}

function killViteDevServer(): void {
    if (!isDev()) return;
    try {
        if (process.platform === 'win32') {
            execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${DEV_PORT}') do taskkill /PID %a /F`, { stdio: 'ignore', shell: 'cmd.exe' });
        } else {
            execSync(`lsof -ti:${DEV_PORT} | xargs kill -9 2>/dev/null || true`, { stdio: 'ignore' });
        }
    } catch {
        // Process may already be dead
    }
}

function cleanup(): void {
    if (cleanupComplete) return;
    cleanupComplete = true;

    globalShortcut.unregisterAll();
    stopPolling();
    cleanupAllSessions();
    if (whatsappBot) {
        whatsappBot.destroy().catch(() => {});
        whatsappBot = null;
    }
    killViteDevServer();
}

function handleSignal(): void {
    cleanup();
    app.quit();
}

// Initialize everything when app is ready
app.on("ready", () => {
    // Setup event handlers
    app.on("before-quit", cleanup);
    app.on("will-quit", cleanup);
    app.on("window-all-closed", () => {
        cleanup();
        app.quit();
    });

    process.on("SIGTERM", handleSignal);
    process.on("SIGINT", handleSignal);
    process.on("SIGHUP", handleSignal);

    // Create main window
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 900,
        minHeight: 600,
        webPreferences: {
            preload: getPreloadPath(),
        },
        icon: getIconPath(),
        titleBarStyle: "hiddenInset",
        backgroundColor: "#FAF9F6",
        trafficLightPosition: { x: 15, y: 18 }
    });

    if (isDev()) mainWindow.loadURL(`http://localhost:${DEV_PORT}`)
    else mainWindow.loadFile(getUIPath());

    globalShortcut.register('CommandOrControl+Q', () => {
        cleanup();
        app.quit();
    });

    pollResources(mainWindow);

    ipcMainHandle("getStaticData", () => {
        return getStaticData();
    });

    // Handle client events
    ipcMain.on("client-event", (_: any, event: ClientEvent) => {
        handleClientEvent(event);
    });

    // Handle session title generation
    ipcMainHandle("generate-session-title", async (_: any, userInput: string | null) => {
        return await generateSessionTitle(userInput);
    });

    // Handle recent cwds request
    ipcMainHandle("get-recent-cwds", (_: any, limit?: number) => {
        const boundedLimit = limit ? Math.min(Math.max(limit, 1), 20) : 8;
        return sessions.listRecentCwds(boundedLimit);
    });

    // Handle directory selection
    ipcMainHandle("select-directory", async () => {
        const result = await dialog.showOpenDialog(mainWindow!, {
            properties: ['openDirectory']
        });

        if (result.canceled) {
            return null;
        }

        return result.filePaths[0];
    });

    // Handle API config
    ipcMainHandle("get-api-config", () => {
        return getCurrentApiConfig();
    });

    ipcMainHandle("save-api-config", (_: any, config: any) => {
        try {
            saveApiConfig(config);
            return { success: true };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error)
            };
        }
    });

    // ── WhatsApp Bot IPC handlers ──────────────────────────────────────────

    function getBot(): WhatsAppBot {
        if (!whatsappBot) {
            whatsappBot = new WhatsAppBot();
            whatsappBot.onEvent(broadcastBotEvent);
        }
        return whatsappBot;
    }

    ipcMainHandle("bot:start", async () => {
        return getBot().start();
    });

    ipcMainHandle("bot:stop", async () => {
        await getBot().stop();
        return { success: true };
    });

    ipcMainHandle("bot:get-config", () => {
        return getBot().getConfig();
    });

    ipcMainHandle("bot:save-config", (_: any, config: any) => {
        return getBot().saveConfig(config);
    });

    ipcMainHandle("bot:get-stats", () => {
        return getBot().getStats();
    });

    ipcMainHandle("bot:list-conversations", () => {
        return getBot().listConversations();
    });

    ipcMainHandle("bot:get-conversation", (_: any, customerId: string) => {
        return getBot().getConversation(customerId);
    });

    ipcMainHandle("bot:add-document", async (_: any, doc: { title: string; source: string; content: string }) => {
        try {
            const document = await getBot().addDocument(doc);
            return { success: true, document };
        } catch (error) {
            return { success: false, error: error instanceof Error ? error.message : String(error) };
        }
    });

    ipcMainHandle("bot:add-pdf", async (_: any, filePath: string, title?: string) => {
        return getBot().addPdfDocument(filePath, title);
    });

    ipcMain.handle("bot:pick-and-add-pdf", async () => {
        const result = await dialog.showOpenDialog({
            title: "Select a PDF to add to the knowledge base",
            filters: [{ name: "PDF Files", extensions: ["pdf"] }],
            properties: ["openFile"],
        });
        if (result.canceled || result.filePaths.length === 0) return { success: false, cancelled: true };
        return getBot().addPdfDocument(result.filePaths[0]);
    });

    ipcMainHandle("bot:list-documents", () => {
        return getBot().listDocuments();
    });

    ipcMainHandle("bot:delete-document", (_: any, id: string) => {
        try {
            getBot().deleteDocument(id);
            return { success: true };
        } catch (error) {
            return { success: false, error: error instanceof Error ? error.message : String(error) };
        }
    });

    ipcMainHandle("bot:test-message", async (_: any, message: string, customerId?: string) => {
        return getBot().testMessage(message, customerId);
    });

    // ── Media assets ──────────────────────────────────────────────────────────

    ipcMain.handle("bot:add-media", (_: any, asset: any) => {
        try {
            const a = getBot().addMediaAsset(asset);
            return { success: true, asset: a };
        } catch (error) {
            return { success: false, error: error instanceof Error ? error.message : String(error) };
        }
    });

    ipcMain.handle("bot:list-media", () => getBot().listMediaAssets());

    ipcMain.handle("bot:delete-media", (_: any, id: string) => {
        try { getBot().deleteMediaAsset(id); return { success: true }; }
        catch (e) { return { success: false, error: e instanceof Error ? e.message : String(e) }; }
    });

    // ── Google Drive ──────────────────────────────────────────────────────────

    ipcMain.handle("bot:sync-drive", async () => getBot().syncGoogleDrive());

    ipcMain.handle("bot:list-drive-seen", () => getBot().listDriveSeen());
})
