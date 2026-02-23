import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Tests for src/electron/libs/util.ts
 *
 * util.ts has two groups of functionality:
 *
 * 1. getEnhancedEnv() — pure logic, no I/O, easy to test directly.
 * 2. generateSessionTitle() — calls the Claude SDK; we mock the SDK so these
 *    tests run offline and verify the fallback / happy-path logic in isolation.
 *
 * Electron's `app` object is also mocked so the module can be imported outside
 * a real Electron process.
 */

// ---------------------------------------------------------------------------
// Module-level mocks (must be declared before importing the module under test)
// ---------------------------------------------------------------------------

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getPath: vi.fn(() => "/fake/userData"),
  },
}));

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  unstable_v2_prompt: vi.fn(),
}));

// We also need to mock claude-settings since util.ts imports claudeCodeEnv from it,
// which in turn calls loadApiConfig() which calls app.getPath().
vi.mock("../claude-settings.js", () => ({
  claudeCodeEnv: { ANTHROPIC_MODEL: "claude-test-model" },
  getCurrentApiConfig: vi.fn(() => null),
  buildEnvForConfig: vi.fn(() => ({})),
}));

import { getEnhancedEnv, generateSessionTitle } from "../util.js";
import { unstable_v2_prompt } from "@anthropic-ai/claude-agent-sdk";
import { homedir } from "os";

const mockPrompt = unstable_v2_prompt as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// getEnhancedEnv
// ---------------------------------------------------------------------------

describe("getEnhancedEnv", () => {
  it("returns an object with a PATH property", () => {
    const env = getEnhancedEnv();
    expect(env.PATH).toBeDefined();
    expect(typeof env.PATH).toBe("string");
  });

  it("includes /usr/local/bin in PATH", () => {
    const { PATH } = getEnhancedEnv();
    expect(PATH).toContain("/usr/local/bin");
  });

  it("includes homebrew path", () => {
    const { PATH } = getEnhancedEnv();
    expect(PATH).toContain("/opt/homebrew/bin");
  });

  it("includes bun bin directory relative to homedir", () => {
    const { PATH } = getEnhancedEnv();
    expect(PATH).toContain(`${homedir()}/.bun/bin`);
  });

  it("includes nvm node paths", () => {
    const { PATH } = getEnhancedEnv();
    expect(PATH).toContain(`${homedir()}/.nvm/versions/node`);
  });

  it("includes volta bin directory", () => {
    const { PATH } = getEnhancedEnv();
    expect(PATH).toContain(`${homedir()}/.volta/bin`);
  });

  it("includes fnm aliases default bin", () => {
    const { PATH } = getEnhancedEnv();
    expect(PATH).toContain(`${homedir()}/.fnm/aliases/default/bin`);
  });

  it("appends the original process.env.PATH", () => {
    const originalPath = process.env.PATH ?? "";
    const { PATH } = getEnhancedEnv();
    // The original PATH appears at the end of the enhanced PATH
    expect(PATH!.endsWith(originalPath)).toBe(true);
  });

  it("propagates all other process.env variables", () => {
    process.env.__TEST_VAR__ = "hello";
    const env = getEnhancedEnv();
    expect(env.__TEST_VAR__).toBe("hello");
    delete process.env.__TEST_VAR__;
  });
});

// ---------------------------------------------------------------------------
// generateSessionTitle — happy path
// ---------------------------------------------------------------------------

describe("generateSessionTitle — SDK success", () => {
  it("returns the title from a successful SDK response", async () => {
    mockPrompt.mockResolvedValueOnce({ subtype: "success", result: "Fix login bug" });

    const title = await generateSessionTitle("fix the login bug in authentication");
    expect(title).toBe("Fix login bug");
  });

  it("passes the user intent text to the SDK", async () => {
    mockPrompt.mockResolvedValueOnce({ subtype: "success", result: "Any Title" });

    await generateSessionTitle("my specific task");
    expect(mockPrompt).toHaveBeenCalledOnce();
    const callArgs = mockPrompt.mock.calls[0];
    expect(callArgs[0]).toContain("my specific task");
  });
});

// ---------------------------------------------------------------------------
// generateSessionTitle — non-success SDK result
// ---------------------------------------------------------------------------

describe("generateSessionTitle — SDK non-success", () => {
  it("returns 'New Session' when SDK result subtype is not 'success'", async () => {
    mockPrompt.mockResolvedValueOnce({ subtype: "error", error: "quota exceeded" });

    const title = await generateSessionTitle("some user input");
    expect(title).toBe("New Session");
  });
});

// ---------------------------------------------------------------------------
// generateSessionTitle — SDK throws
// ---------------------------------------------------------------------------

describe("generateSessionTitle — SDK error fallback", () => {
  it("falls back to first 5 words uppercased when SDK throws", async () => {
    mockPrompt.mockRejectedValueOnce(new Error("Network error"));

    const title = await generateSessionTitle("fix the login bug in authentication service");
    expect(title).toBe("FIX THE LOGIN BUG IN...");
  });

  it("does not append ellipsis when input has 5 or fewer words", async () => {
    mockPrompt.mockRejectedValueOnce(new Error("fail"));

    const title = await generateSessionTitle("fix the bug");
    expect(title).toBe("FIX THE BUG");
  });

  it("returns 'New Session' when userIntent is null", async () => {
    const title = await generateSessionTitle(null);
    expect(title).toBe("New Session");
    // SDK should never be called with null input
    expect(mockPrompt).not.toHaveBeenCalled();
  });

  it("returns 'New Session' when userIntent is empty string", async () => {
    mockPrompt.mockRejectedValueOnce(new Error("fail"));
    const title = await generateSessionTitle("");
    // Empty string is falsy, so should return "New Session" without calling SDK
    expect(title).toBe("New Session");
  });
});
