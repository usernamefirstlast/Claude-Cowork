import { describe, it, expect, beforeEach } from "vitest";
import { useAppStore } from "../useAppStore";
import type { ServerEvent } from "../../types";

/**
 * useAppStore tests exercise the Zustand store in a pure Node environment.
 * Each test resets the store to its initial state via beforeEach so tests
 * are completely independent.
 */

function getStore() {
  return useAppStore.getState();
}

function dispatch(event: ServerEvent) {
  useAppStore.getState().handleServerEvent(event);
}

// Helper to build a minimal stored-session payload
function storedSession(overrides: Partial<{
  id: string;
  title: string;
  status: "idle" | "running" | "completed" | "error";
  cwd: string;
  createdAt: number;
  updatedAt: number;
}> = {}) {
  return {
    id: "session-1",
    title: "Test Session",
    status: "idle" as const,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

beforeEach(() => {
  // Reset Zustand store state between tests
  useAppStore.setState({
    sessions: {},
    activeSessionId: null,
    prompt: "",
    cwd: "",
    pendingStart: false,
    globalError: null,
    sessionsLoaded: false,
    showStartModal: false,
    showSettingsModal: false,
    historyRequested: new Set(),
  });
});

// ---------------------------------------------------------------------------
// session.list
// ---------------------------------------------------------------------------
describe("handleServerEvent: session.list", () => {
  it("populates the sessions map", () => {
    dispatch({
      type: "session.list",
      payload: { sessions: [storedSession()] },
    });

    const { sessions } = getStore();
    expect(sessions["session-1"]).toBeDefined();
    expect(sessions["session-1"].title).toBe("Test Session");
  });

  it("sets sessionsLoaded to true", () => {
    dispatch({ type: "session.list", payload: { sessions: [] } });
    expect(getStore().sessionsLoaded).toBe(true);
  });

  it("opens StartModal when there are no sessions", () => {
    dispatch({ type: "session.list", payload: { sessions: [] } });
    expect(getStore().showStartModal).toBe(true);
  });

  it("closes StartModal when sessions exist", () => {
    useAppStore.setState({ showStartModal: true });
    dispatch({ type: "session.list", payload: { sessions: [storedSession()] } });
    expect(getStore().showStartModal).toBe(false);
  });

  it("auto-selects the most-recently-updated session when none is active", () => {
    dispatch({
      type: "session.list",
      payload: {
        sessions: [
          storedSession({ id: "old", updatedAt: 100 }),
          storedSession({ id: "new", updatedAt: 999 }),
        ],
      },
    });
    expect(getStore().activeSessionId).toBe("new");
  });

  it("preserves the existing activeSessionId if it still exists", () => {
    useAppStore.setState({ activeSessionId: "session-1" });
    dispatch({ type: "session.list", payload: { sessions: [storedSession()] } });
    expect(getStore().activeSessionId).toBe("session-1");
  });

  it("clears activeSessionId when the active session is no longer in the list", () => {
    useAppStore.setState({ activeSessionId: "deleted-session" });
    dispatch({ type: "session.list", payload: { sessions: [storedSession()] } });
    expect(getStore().activeSessionId).toBeNull();
  });

  it("clears activeSessionId and sets null when sessions list is empty", () => {
    useAppStore.setState({ activeSessionId: "session-1" });
    dispatch({ type: "session.list", payload: { sessions: [] } });
    expect(getStore().activeSessionId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// session.history
// ---------------------------------------------------------------------------
describe("handleServerEvent: session.history", () => {
  it("stores messages and marks session as hydrated", () => {
    useAppStore.setState({
      sessions: { "session-1": { id: "session-1", title: "T", status: "idle", messages: [], permissionRequests: [], hydrated: false } },
    });

    const messages = [{ type: "user_prompt", prompt: "hi" }];
    dispatch({
      type: "session.history",
      payload: { sessionId: "session-1", messages: messages as never, status: "completed" },
    });

    const s = getStore().sessions["session-1"];
    expect(s.hydrated).toBe(true);
    expect(s.messages).toHaveLength(1);
    expect(s.status).toBe("completed");
  });

  it("creates the session if it does not exist yet", () => {
    dispatch({
      type: "session.history",
      payload: { sessionId: "brand-new", messages: [], status: "idle" },
    });
    expect(getStore().sessions["brand-new"]).toBeDefined();
    expect(getStore().sessions["brand-new"].hydrated).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// session.status
// ---------------------------------------------------------------------------
describe("handleServerEvent: session.status", () => {
  it("updates status, title and cwd on existing session", () => {
    useAppStore.setState({
      sessions: { "s1": { id: "s1", title: "Old", status: "idle", messages: [], permissionRequests: [], hydrated: false } },
    });

    dispatch({
      type: "session.status",
      payload: { sessionId: "s1", status: "running", title: "New Title", cwd: "/work" },
    });

    const s = getStore().sessions["s1"];
    expect(s.status).toBe("running");
    expect(s.title).toBe("New Title");
    expect(s.cwd).toBe("/work");
  });

  it("keeps existing title when status event title is undefined", () => {
    useAppStore.setState({
      sessions: { "s1": { id: "s1", title: "Keep Me", status: "idle", messages: [], permissionRequests: [], hydrated: false } },
    });

    dispatch({
      type: "session.status",
      payload: { sessionId: "s1", status: "running" },
    });

    expect(getStore().sessions["s1"].title).toBe("Keep Me");
  });

  it("sets activeSessionId and clears pendingStart when pendingStart is true", () => {
    useAppStore.setState({ pendingStart: true });

    dispatch({
      type: "session.status",
      payload: { sessionId: "s1", status: "running" },
    });

    expect(getStore().activeSessionId).toBe("s1");
    expect(getStore().pendingStart).toBe(false);
    expect(getStore().showStartModal).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// session.deleted
// ---------------------------------------------------------------------------
describe("handleServerEvent: session.deleted", () => {
  function seedTwoSessions() {
    useAppStore.setState({
      sessions: {
        "s1": { id: "s1", title: "S1", status: "idle", messages: [], permissionRequests: [], hydrated: false, updatedAt: 100 },
        "s2": { id: "s2", title: "S2", status: "idle", messages: [], permissionRequests: [], hydrated: false, updatedAt: 200 },
      },
    });
  }

  it("removes the deleted session from the map", () => {
    seedTwoSessions();
    dispatch({ type: "session.deleted", payload: { sessionId: "s1" } });
    expect(getStore().sessions["s1"]).toBeUndefined();
    expect(getStore().sessions["s2"]).toBeDefined();
  });

  it("opens StartModal when the last session is deleted", () => {
    useAppStore.setState({
      sessions: { "only": { id: "only", title: "T", status: "idle", messages: [], permissionRequests: [], hydrated: false } },
    });
    dispatch({ type: "session.deleted", payload: { sessionId: "only" } });
    expect(getStore().showStartModal).toBe(true);
  });

  it("switches activeSessionId to another session when the active one is deleted", () => {
    seedTwoSessions();
    useAppStore.setState({ activeSessionId: "s1" });
    dispatch({ type: "session.deleted", payload: { sessionId: "s1" } });
    expect(getStore().activeSessionId).toBe("s2");
  });

  it("is a no-op when the session is not in the store", () => {
    seedTwoSessions();
    dispatch({ type: "session.deleted", payload: { sessionId: "ghost" } });
    expect(Object.keys(getStore().sessions)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// stream.message
// ---------------------------------------------------------------------------
describe("handleServerEvent: stream.message", () => {
  it("appends a message to the session", () => {
    useAppStore.setState({
      sessions: { "s1": { id: "s1", title: "T", status: "idle", messages: [], permissionRequests: [], hydrated: false } },
    });

    const msg = { type: "user_prompt", prompt: "Hello" };
    dispatch({ type: "stream.message", payload: { sessionId: "s1", message: msg as never } });

    expect(getStore().sessions["s1"].messages).toHaveLength(1);
  });

  it("creates the session if it does not exist", () => {
    dispatch({ type: "stream.message", payload: { sessionId: "new", message: { type: "user_prompt", prompt: "x" } as never } });
    expect(getStore().sessions["new"]).toBeDefined();
    expect(getStore().sessions["new"].messages).toHaveLength(1);
  });

  it("preserves existing messages when appending", () => {
    useAppStore.setState({
      sessions: { "s1": {
        id: "s1", title: "T", status: "idle", hydrated: false, permissionRequests: [],
        messages: [{ type: "user_prompt", prompt: "existing" } as never],
      }},
    });
    dispatch({ type: "stream.message", payload: { sessionId: "s1", message: { type: "user_prompt", prompt: "new" } as never } });
    expect(getStore().sessions["s1"].messages).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// stream.user_prompt
// ---------------------------------------------------------------------------
describe("handleServerEvent: stream.user_prompt", () => {
  it("appends a user_prompt message with the correct prompt text", () => {
    useAppStore.setState({
      sessions: { "s1": { id: "s1", title: "T", status: "idle", messages: [], permissionRequests: [], hydrated: false } },
    });
    dispatch({ type: "stream.user_prompt", payload: { sessionId: "s1", prompt: "Say hello" } });
    const messages = getStore().sessions["s1"].messages;
    expect(messages).toHaveLength(1);
    expect((messages[0] as { type: string; prompt: string }).prompt).toBe("Say hello");
  });
});

// ---------------------------------------------------------------------------
// permission.request
// ---------------------------------------------------------------------------
describe("handleServerEvent: permission.request", () => {
  it("adds a permission request to the session", () => {
    useAppStore.setState({
      sessions: { "s1": { id: "s1", title: "T", status: "idle", messages: [], permissionRequests: [], hydrated: false } },
    });

    dispatch({
      type: "permission.request",
      payload: { sessionId: "s1", toolUseId: "tool-1", toolName: "Bash", input: { command: "ls" } },
    });

    const reqs = getStore().sessions["s1"].permissionRequests;
    expect(reqs).toHaveLength(1);
    expect(reqs[0].toolName).toBe("Bash");
    expect(reqs[0].toolUseId).toBe("tool-1");
  });

  it("accumulates multiple permission requests", () => {
    useAppStore.setState({
      sessions: { "s1": { id: "s1", title: "T", status: "idle", messages: [], permissionRequests: [], hydrated: false } },
    });
    dispatch({ type: "permission.request", payload: { sessionId: "s1", toolUseId: "t1", toolName: "Bash", input: {} } });
    dispatch({ type: "permission.request", payload: { sessionId: "s1", toolUseId: "t2", toolName: "Read", input: {} } });
    expect(getStore().sessions["s1"].permissionRequests).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// resolvePermissionRequest
// ---------------------------------------------------------------------------
describe("resolvePermissionRequest", () => {
  it("removes only the matching permission request", () => {
    useAppStore.setState({
      sessions: {
        "s1": {
          id: "s1", title: "T", status: "idle", messages: [], hydrated: false,
          permissionRequests: [
            { toolUseId: "t1", toolName: "Bash", input: {} },
            { toolUseId: "t2", toolName: "Read", input: {} },
          ],
        },
      },
    });

    getStore().resolvePermissionRequest("s1", "t1");

    const reqs = getStore().sessions["s1"].permissionRequests;
    expect(reqs).toHaveLength(1);
    expect(reqs[0].toolUseId).toBe("t2");
  });

  it("is a no-op when session does not exist", () => {
    expect(() => getStore().resolvePermissionRequest("ghost", "t1")).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// runner.error
// ---------------------------------------------------------------------------
describe("handleServerEvent: runner.error", () => {
  it("sets globalError", () => {
    dispatch({ type: "runner.error", payload: { message: "Something went wrong" } });
    expect(getStore().globalError).toBe("Something went wrong");
  });
});

// ---------------------------------------------------------------------------
// markHistoryRequested
// ---------------------------------------------------------------------------
describe("markHistoryRequested", () => {
  it("adds the sessionId to the historyRequested set", () => {
    getStore().markHistoryRequested("s1");
    expect(getStore().historyRequested.has("s1")).toBe(true);
  });

  it("does not mutate the previous set (immutability)", () => {
    const before = getStore().historyRequested;
    getStore().markHistoryRequested("s1");
    expect(getStore().historyRequested).not.toBe(before);
  });
});
