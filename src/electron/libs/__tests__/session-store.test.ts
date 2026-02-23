import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SessionStore } from "../session-store.js";
import type { StreamMessage } from "../../types.js";

/**
 * SessionStore tests use an in-memory SQLite database (:memory:) so they
 * are fast, isolated, and leave no files on disk.
 */

let store: SessionStore;

beforeEach(() => {
  store = new SessionStore(":memory:");
});

afterEach(() => {
  store.close();
});

// ---------------------------------------------------------------------------
// createSession
// ---------------------------------------------------------------------------
describe("createSession", () => {
  it("returns a session with the given title", () => {
    const session = store.createSession({ title: "My Session" });
    expect(session.title).toBe("My Session");
  });

  it("assigns a UUID id", () => {
    const session = store.createSession({ title: "Test" });
    expect(session.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
  });

  it("stores optional cwd and allowedTools", () => {
    const session = store.createSession({
      title: "With Options",
      cwd: "/home/user/project",
      allowedTools: "Bash,Read",
      prompt: "Do something",
    });
    expect(session.cwd).toBe("/home/user/project");
    expect(session.allowedTools).toBe("Bash,Read");
    expect(session.lastPrompt).toBe("Do something");
  });

  it("sets initial status to idle", () => {
    const session = store.createSession({ title: "Test" });
    expect(session.status).toBe("idle");
  });

  it("initialises pendingPermissions as an empty Map", () => {
    const session = store.createSession({ title: "Test" });
    expect(session.pendingPermissions).toBeInstanceOf(Map);
    expect(session.pendingPermissions.size).toBe(0);
  });

  it("persists the session so it shows up in listSessions", () => {
    store.createSession({ title: "Persisted" });
    const list = store.listSessions();
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("Persisted");
  });
});

// ---------------------------------------------------------------------------
// getSession
// ---------------------------------------------------------------------------
describe("getSession", () => {
  it("returns the in-memory session by id", () => {
    const created = store.createSession({ title: "Get Me" });
    const fetched = store.getSession(created.id);
    expect(fetched).toBeDefined();
    expect(fetched?.id).toBe(created.id);
  });

  it("returns undefined for an unknown id", () => {
    expect(store.getSession("nonexistent-id")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// listSessions
// ---------------------------------------------------------------------------
describe("listSessions", () => {
  it("returns an empty array when no sessions exist", () => {
    expect(store.listSessions()).toEqual([]);
  });

  it("returns all created sessions ordered by updated_at desc", async () => {
    store.createSession({ title: "First" });
    // Small delay so updated_at differs
    await new Promise((r) => setTimeout(r, 5));
    store.createSession({ title: "Second" });

    const list = store.listSessions();
    expect(list).toHaveLength(2);
    // Most-recently-updated comes first
    expect(list[0].title).toBe("Second");
    expect(list[1].title).toBe("First");
  });

  it("maps snake_case columns to camelCase fields", () => {
    store.createSession({
      title: "Mapped",
      cwd: "/tmp",
      allowedTools: "Read",
      prompt: "Hello",
    });
    const [session] = store.listSessions();
    expect(session.cwd).toBe("/tmp");
    expect(session.allowedTools).toBe("Read");
    expect(session.lastPrompt).toBe("Hello");
    expect(session.createdAt).toBeTypeOf("number");
    expect(session.updatedAt).toBeTypeOf("number");
  });

  it("returns undefined for optional fields that were not set", () => {
    store.createSession({ title: "No Optionals" });
    const [session] = store.listSessions();
    expect(session.cwd).toBeUndefined();
    expect(session.allowedTools).toBeUndefined();
    expect(session.claudeSessionId).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// listRecentCwds
// ---------------------------------------------------------------------------
describe("listRecentCwds", () => {
  it("returns an empty array when no sessions have a cwd", () => {
    store.createSession({ title: "No cwd" });
    expect(store.listRecentCwds()).toEqual([]);
  });

  it("returns distinct cwds ordered by most-recently-used first", async () => {
    store.createSession({ title: "A", cwd: "/older" });
    await new Promise((r) => setTimeout(r, 5));
    store.createSession({ title: "B", cwd: "/newer" });

    const cwds = store.listRecentCwds();
    expect(cwds[0]).toBe("/newer");
    expect(cwds[1]).toBe("/older");
  });

  it("deduplicates identical cwds and uses the latest timestamp", async () => {
    store.createSession({ title: "A", cwd: "/same" });
    await new Promise((r) => setTimeout(r, 5));
    store.createSession({ title: "B", cwd: "/same" });

    const cwds = store.listRecentCwds();
    expect(cwds).toHaveLength(1);
    expect(cwds[0]).toBe("/same");
  });

  it("respects the limit parameter", () => {
    for (let i = 0; i < 10; i++) {
      store.createSession({ title: `S${i}`, cwd: `/path/${i}` });
    }
    expect(store.listRecentCwds(3)).toHaveLength(3);
  });

  it("defaults to a limit of 8", () => {
    for (let i = 0; i < 10; i++) {
      store.createSession({ title: `S${i}`, cwd: `/path/${i}` });
    }
    expect(store.listRecentCwds()).toHaveLength(8);
  });
});

// ---------------------------------------------------------------------------
// updateSession
// ---------------------------------------------------------------------------
describe("updateSession", () => {
  it("updates in-memory and returns the modified session", () => {
    const session = store.createSession({ title: "Original" });
    const updated = store.updateSession(session.id, { status: "running" });
    expect(updated?.status).toBe("running");
  });

  it("persists the status change to the database", () => {
    const session = store.createSession({ title: "Persist Update" });
    store.updateSession(session.id, { status: "completed" });
    const [stored] = store.listSessions();
    expect(stored.status).toBe("completed");
  });

  it("returns undefined for an unknown session id", () => {
    expect(store.updateSession("unknown", { status: "running" })).toBeUndefined();
  });

  it("persists claudeSessionId", () => {
    const session = store.createSession({ title: "Claude Session" });
    store.updateSession(session.id, { claudeSessionId: "claude-123" });
    const history = store.getSessionHistory(session.id);
    expect(history?.session.claudeSessionId).toBe("claude-123");
  });
});

// ---------------------------------------------------------------------------
// setAbortController
// ---------------------------------------------------------------------------
describe("setAbortController", () => {
  it("attaches an AbortController to the session", () => {
    const session = store.createSession({ title: "Abortable" });
    const controller = new AbortController();
    store.setAbortController(session.id, controller);
    expect(store.getSession(session.id)?.abortController).toBe(controller);
  });

  it("clears the abort controller when passed undefined", () => {
    const session = store.createSession({ title: "Abortable" });
    store.setAbortController(session.id, new AbortController());
    store.setAbortController(session.id, undefined);
    expect(store.getSession(session.id)?.abortController).toBeUndefined();
  });

  it("is a no-op for unknown session ids", () => {
    expect(() => store.setAbortController("unknown", new AbortController())).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// recordMessage
// ---------------------------------------------------------------------------
describe("recordMessage", () => {
  it("persists a message to the database", () => {
    const session = store.createSession({ title: "With Messages" });
    const message: StreamMessage = { type: "user_prompt", prompt: "Hello" } as StreamMessage;
    store.recordMessage(session.id, message);

    const history = store.getSessionHistory(session.id);
    expect(history?.messages).toHaveLength(1);
    expect((history?.messages[0] as { type: string; prompt: string }).prompt).toBe("Hello");
  });

  it("uses message.uuid as the row id when available (insert or ignore)", () => {
    const session = store.createSession({ title: "Dedup" });
    const message = { type: "user_prompt", prompt: "Hi", uuid: "fixed-uuid-123" } as unknown as StreamMessage;

    // Recording the same message twice should not duplicate it
    store.recordMessage(session.id, message);
    store.recordMessage(session.id, message);

    const history = store.getSessionHistory(session.id);
    expect(history?.messages).toHaveLength(1);
  });

  it("stores messages in insertion order", () => {
    const session = store.createSession({ title: "Ordered" });
    const msgs = ["First", "Second", "Third"].map(
      (p) => ({ type: "user_prompt", prompt: p } as StreamMessage)
    );
    for (const msg of msgs) store.recordMessage(session.id, msg);

    const history = store.getSessionHistory(session.id);
    const prompts = history?.messages.map((m) => (m as { prompt: string }).prompt);
    expect(prompts).toEqual(["First", "Second", "Third"]);
  });
});

// ---------------------------------------------------------------------------
// getSessionHistory
// ---------------------------------------------------------------------------
describe("getSessionHistory", () => {
  it("returns null for a non-existent session", () => {
    expect(store.getSessionHistory("nonexistent")).toBeNull();
  });

  it("returns the session and an empty messages array when no messages recorded", () => {
    const session = store.createSession({ title: "Empty History" });
    const history = store.getSessionHistory(session.id);
    expect(history).not.toBeNull();
    expect(history?.session.title).toBe("Empty History");
    expect(history?.messages).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// deleteSession
// ---------------------------------------------------------------------------
describe("deleteSession", () => {
  it("removes the session from in-memory store", () => {
    const session = store.createSession({ title: "Delete Me" });
    store.deleteSession(session.id);
    expect(store.getSession(session.id)).toBeUndefined();
  });

  it("removes the session from the database", () => {
    const session = store.createSession({ title: "Delete DB" });
    store.deleteSession(session.id);
    expect(store.listSessions()).toHaveLength(0);
  });

  it("cascades to messages (messages are deleted too)", () => {
    const session = store.createSession({ title: "With Messages" });
    store.recordMessage(session.id, { type: "user_prompt", prompt: "bye" } as StreamMessage);
    store.deleteSession(session.id);
    // Re-creating with same id is impossible (random UUID), so just confirm no history
    expect(store.getSessionHistory(session.id)).toBeNull();
  });

  it("returns true when the session existed", () => {
    const session = store.createSession({ title: "Exists" });
    expect(store.deleteSession(session.id)).toBe(true);
  });

  it("returns false for a completely unknown id", () => {
    expect(store.deleteSession("totally-unknown")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Persistence across re-instantiation (loadSessions)
// ---------------------------------------------------------------------------
describe("persistence across store instances", () => {
  it("reloads sessions created by a previous instance from the same database file", () => {
    const tmpPath = `/tmp/test-session-store-${Date.now()}.db`;
    const storeA = new SessionStore(tmpPath);
    storeA.createSession({ title: "Persisted Across Restart" });
    storeA.close();

    const storeB = new SessionStore(tmpPath);
    const sessions = storeB.listSessions();
    storeB.close();

    // Clean up
    import("fs").then(({ unlinkSync }) => {
      try { unlinkSync(tmpPath); } catch { /* ignore */ }
    });

    expect(sessions).toHaveLength(1);
    expect(sessions[0].title).toBe("Persisted Across Restart");
  });
});
