import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Tests for src/electron/libs/claude-settings.ts
 *
 * claude-settings.ts has three responsibilities:
 *
 * 1. loadClaudeSettingsEnv() — merges ~/.claude/settings.json env with the UI
 *    config, with UI config taking priority.
 * 2. getCurrentApiConfig() — returns the active ApiConfig: UI config if it
 *    exists, otherwise falls back to settings.json, otherwise null.
 * 3. buildEnvForConfig() — builds a plain env-var Record from a config object
 *    (or falls back to loadClaudeSettingsEnv when config is null).
 *
 * We mock the filesystem (readFileSync) and config-store so tests never touch
 * real files.
 */

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getPath: vi.fn(() => "/fake/userData"),
  },
}));

// We control what loadApiConfig returns in each test
const mockLoadApiConfig = vi.fn<() => import("../config-store.js").ApiConfig | null>();

vi.mock("../config-store.js", () => ({
  loadApiConfig: mockLoadApiConfig,
}));

// We control readFileSync to simulate different settings.json scenarios
const mockReadFileSync = vi.fn<(path: unknown, encoding: unknown) => string>();

vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  return {
    ...actual,
    readFileSync: mockReadFileSync,
  };
});

// Import after mocks are set up
import { loadClaudeSettingsEnv, getCurrentApiConfig, buildEnvForConfig } from "../claude-settings.js";

const UI_CONFIG = {
  apiKey: "ui-key",
  baseURL: "https://ui.api.example.com",
  model: "claude-ui-model",
  apiType: "anthropic" as const,
};

const FILE_CONFIG_JSON = JSON.stringify({
  env: {
    ANTHROPIC_AUTH_TOKEN: "file-key",
    ANTHROPIC_BASE_URL: "https://file.api.example.com",
    ANTHROPIC_MODEL: "claude-file-model",
  },
});

beforeEach(() => {
  vi.clearAllMocks();

  // Default: no UI config, settings.json throws (file not found)
  mockLoadApiConfig.mockReturnValue(null);
  mockReadFileSync.mockImplementation(() => {
    throw new Error("ENOENT: no such file");
  });

  // Clear any env vars that might bleed between tests
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  delete process.env.ANTHROPIC_BASE_URL;
  delete process.env.ANTHROPIC_MODEL;
});

// ---------------------------------------------------------------------------
// loadClaudeSettingsEnv
// ---------------------------------------------------------------------------

describe("loadClaudeSettingsEnv", () => {
  it("returns empty strings for all keys when there is no config anywhere", () => {
    const env = loadClaudeSettingsEnv();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("");
    expect(env.ANTHROPIC_BASE_URL).toBe("");
    expect(env.ANTHROPIC_MODEL).toBe("");
  });

  it("applies settings.json env values when no UI config exists", () => {
    mockReadFileSync.mockReturnValue(FILE_CONFIG_JSON);

    const env = loadClaudeSettingsEnv();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("file-key");
    expect(env.ANTHROPIC_BASE_URL).toBe("https://file.api.example.com");
    expect(env.ANTHROPIC_MODEL).toBe("claude-file-model");
  });

  it("UI config overrides settings.json values", () => {
    mockReadFileSync.mockReturnValue(FILE_CONFIG_JSON);
    mockLoadApiConfig.mockReturnValue(UI_CONFIG);

    const env = loadClaudeSettingsEnv();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("ui-key");
    expect(env.ANTHROPIC_BASE_URL).toBe("https://ui.api.example.com");
    expect(env.ANTHROPIC_MODEL).toBe("claude-ui-model");
  });

  it("does not throw when settings.json is malformed JSON", () => {
    mockReadFileSync.mockReturnValue("{ invalid json }");
    expect(() => loadClaudeSettingsEnv()).not.toThrow();
  });

  it("does not throw when settings.json is missing", () => {
    mockReadFileSync.mockImplementation(() => {
      throw new Error("ENOENT");
    });
    expect(() => loadClaudeSettingsEnv()).not.toThrow();
  });

  it("does not override process.env keys that are already set", () => {
    process.env.ANTHROPIC_AUTH_TOKEN = "pre-existing";
    mockReadFileSync.mockReturnValue(
      JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: "from-file" } })
    );

    // settings.json env values are only applied when process.env key is undefined
    loadClaudeSettingsEnv();
    expect(process.env.ANTHROPIC_AUTH_TOKEN).toBe("pre-existing");

    delete process.env.ANTHROPIC_AUTH_TOKEN;
  });
});

// ---------------------------------------------------------------------------
// getCurrentApiConfig
// ---------------------------------------------------------------------------

describe("getCurrentApiConfig", () => {
  it("returns null when there is no UI config and no settings.json", () => {
    expect(getCurrentApiConfig()).toBeNull();
  });

  it("returns the UI config when it exists", () => {
    mockLoadApiConfig.mockReturnValue(UI_CONFIG);
    const config = getCurrentApiConfig();
    expect(config?.apiKey).toBe("ui-key");
    expect(config?.model).toBe("claude-ui-model");
  });

  it("falls back to settings.json when UI config is absent", () => {
    mockReadFileSync.mockReturnValue(FILE_CONFIG_JSON);
    const config = getCurrentApiConfig();
    expect(config?.apiKey).toBe("file-key");
    expect(config?.baseURL).toBe("https://file.api.example.com");
    expect(config?.model).toBe("claude-file-model");
    expect(config?.apiType).toBe("anthropic");
  });

  it("returns null when settings.json is missing", () => {
    mockReadFileSync.mockImplementation(() => {
      throw new Error("ENOENT");
    });
    expect(getCurrentApiConfig()).toBeNull();
  });

  it("returns null when settings.json lacks required fields", () => {
    mockReadFileSync.mockReturnValue(
      JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: "key" } }) // missing baseURL and model
    );
    expect(getCurrentApiConfig()).toBeNull();
  });

  it("UI config takes priority over a valid settings.json", () => {
    mockLoadApiConfig.mockReturnValue(UI_CONFIG);
    mockReadFileSync.mockReturnValue(FILE_CONFIG_JSON);
    const config = getCurrentApiConfig();
    expect(config?.apiKey).toBe("ui-key");
  });
});

// ---------------------------------------------------------------------------
// buildEnvForConfig
// ---------------------------------------------------------------------------

describe("buildEnvForConfig", () => {
  it("sets API env vars from the provided config", () => {
    const env = buildEnvForConfig(UI_CONFIG);
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("ui-key");
    expect(env.ANTHROPIC_BASE_URL).toBe("https://ui.api.example.com");
    expect(env.ANTHROPIC_MODEL).toBe("claude-ui-model");
  });

  it("falls back to loadClaudeSettingsEnv when config is null and settings.json exists", () => {
    mockReadFileSync.mockReturnValue(FILE_CONFIG_JSON);
    const env = buildEnvForConfig(null);
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("file-key");
    expect(env.ANTHROPIC_MODEL).toBe("claude-file-model");
  });

  it("includes other process.env variables in the returned object", () => {
    process.env.__BUILD_ENV_TEST__ = "present";
    const env = buildEnvForConfig(UI_CONFIG);
    expect(env.__BUILD_ENV_TEST__).toBe("present");
    delete process.env.__BUILD_ENV_TEST__;
  });

  it("does not mutate process.env", () => {
    const before = process.env.ANTHROPIC_AUTH_TOKEN;
    buildEnvForConfig(UI_CONFIG);
    expect(process.env.ANTHROPIC_AUTH_TOKEN).toBe(before);
  });
});
