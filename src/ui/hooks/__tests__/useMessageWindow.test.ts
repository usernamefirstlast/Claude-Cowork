import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useMessageWindow } from "../useMessageWindow";
import type { StreamMessage } from "../../types";

/**
 * useMessageWindow tests verify the message-windowing algorithm that limits
 * visible messages to the last VISIBLE_WINDOW_SIZE (3) user inputs and
 * provides incremental "load more" capability.
 *
 * These tests run in jsdom (configured in vitest.config.ts via
 * environmentMatchGlobs) so React hooks work correctly.
 */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function userPrompt(prompt: string): StreamMessage {
  return { type: "user_prompt", prompt } as StreamMessage;
}

function assistantMsg(text: string): StreamMessage {
  return { type: "text", text } as StreamMessage;
}

/** Build a message list with N user prompts, each followed by one assistant reply */
function buildConversation(n: number): StreamMessage[] {
  const msgs: StreamMessage[] = [];
  for (let i = 1; i <= n; i++) {
    msgs.push(userPrompt(`User ${i}`));
    msgs.push(assistantMsg(`Assistant ${i}`));
  }
  return msgs;
}

// ---------------------------------------------------------------------------
// Empty / short conversations
// ---------------------------------------------------------------------------

describe("empty messages", () => {
  it("returns empty visibleMessages array", () => {
    const { result } = renderHook(() =>
      useMessageWindow([], [], "session-1")
    );
    expect(result.current.visibleMessages).toEqual([]);
  });

  it("hasMoreHistory is false", () => {
    const { result } = renderHook(() =>
      useMessageWindow([], [], "session-1")
    );
    expect(result.current.hasMoreHistory).toBe(false);
  });

  it("totalMessages is 0", () => {
    const { result } = renderHook(() =>
      useMessageWindow([], [], "session-1")
    );
    expect(result.current.totalMessages).toBe(0);
  });
});

describe("conversation with fewer than VISIBLE_WINDOW_SIZE (3) user inputs", () => {
  it("shows all messages when there are only 2 user inputs", () => {
    const msgs = buildConversation(2); // 4 messages total
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );
    expect(result.current.visibleMessages).toHaveLength(4);
    expect(result.current.hasMoreHistory).toBe(false);
    expect(result.current.isAtBeginning).toBe(true);
  });

  it("shows all messages when there are exactly 3 user inputs", () => {
    const msgs = buildConversation(3); // 6 messages total
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );
    expect(result.current.visibleMessages).toHaveLength(6);
    expect(result.current.hasMoreHistory).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Window sliding: 4+ user inputs
// ---------------------------------------------------------------------------

describe("conversation with more than VISIBLE_WINDOW_SIZE user inputs", () => {
  it("shows only the last 3 user inputs and their replies by default", () => {
    // 5 user inputs × 2 msgs each = 10 total; window should show last 3 pairs = 6 msgs
    const msgs = buildConversation(5);
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );
    // Window starts at the 3rd user input (index 4 in the array)
    expect(result.current.visibleMessages).toHaveLength(6);
    expect(result.current.hasMoreHistory).toBe(true);
  });

  it("originalIndex references the correct position in the full messages array", () => {
    const msgs = buildConversation(5);
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );
    const first = result.current.visibleMessages[0];
    // First visible message should be the 3rd user prompt at index 4
    expect(first.originalIndex).toBe(4);
  });

  it("totalUserInputs counts all user prompts, not just visible ones", () => {
    const msgs = buildConversation(5);
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );
    expect(result.current.totalUserInputs).toBe(5);
  });

  it("visibleUserInputs counts only the user prompts in the window", () => {
    const msgs = buildConversation(5);
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );
    expect(result.current.visibleUserInputs).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// loadMoreMessages
// ---------------------------------------------------------------------------

describe("loadMoreMessages", () => {
  it("expands the window by LOAD_BATCH_SIZE (3) additional user inputs", async () => {
    vi.useFakeTimers();
    const msgs = buildConversation(7);
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );

    // Initially shows last 3 user inputs (6 messages)
    expect(result.current.visibleMessages).toHaveLength(6);

    act(() => {
      result.current.loadMoreMessages();
      vi.runAllTimers();
    });

    // After loading more, shows last 6 user inputs (12 messages = all)
    expect(result.current.visibleMessages).toHaveLength(14);
    vi.useRealTimers();
  });

  it("does not expand beyond the total number of user inputs", async () => {
    vi.useFakeTimers();
    const msgs = buildConversation(4);
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );

    act(() => {
      result.current.loadMoreMessages();
      vi.runAllTimers();
    });

    // Should now show all 4 user inputs (8 messages), not more
    expect(result.current.visibleMessages).toHaveLength(8);
    expect(result.current.hasMoreHistory).toBe(false);
    vi.useRealTimers();
  });

  it("is a no-op when hasMoreHistory is false", () => {
    const msgs = buildConversation(2);
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );

    const before = result.current.visibleMessages.length;
    act(() => result.current.loadMoreMessages());
    expect(result.current.visibleMessages).toHaveLength(before);
  });
});

// ---------------------------------------------------------------------------
// resetToLatest
// ---------------------------------------------------------------------------

describe("resetToLatest", () => {
  it("collapses the window back to the last 3 user inputs", async () => {
    vi.useFakeTimers();
    const msgs = buildConversation(6);
    const { result } = renderHook(() =>
      useMessageWindow(msgs, [], "s1")
    );

    // Load more first
    act(() => {
      result.current.loadMoreMessages();
      vi.runAllTimers();
    });

    // Now reset
    act(() => result.current.resetToLatest());

    expect(result.current.visibleUserInputs).toBe(3);
    vi.useRealTimers();
  });
});

// ---------------------------------------------------------------------------
// Session change resets the window
// ---------------------------------------------------------------------------

describe("session change", () => {
  it("resets visible window to VISIBLE_WINDOW_SIZE when sessionId changes", async () => {
    vi.useFakeTimers();
    const msgs = buildConversation(6);
    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string }) =>
        useMessageWindow(msgs, [], sessionId),
      { initialProps: { sessionId: "session-a" } }
    );

    // Load more history
    act(() => {
      result.current.loadMoreMessages();
      vi.runAllTimers();
    });

    expect(result.current.visibleUserInputs).toBeGreaterThan(3);

    // Switch session
    rerender({ sessionId: "session-b" });

    expect(result.current.visibleUserInputs).toBe(3);
    vi.useRealTimers();
  });

  it("does not reset when the same sessionId is passed again", async () => {
    vi.useFakeTimers();
    const msgs = buildConversation(6);
    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string }) =>
        useMessageWindow(msgs, [], sessionId),
      { initialProps: { sessionId: "same-session" } }
    );

    act(() => {
      result.current.loadMoreMessages();
      vi.runAllTimers();
    });

    const countBefore = result.current.visibleUserInputs;
    rerender({ sessionId: "same-session" });
    expect(result.current.visibleUserInputs).toBe(countBefore);
    vi.useRealTimers();
  });
});

// ---------------------------------------------------------------------------
// isAtBeginning
// ---------------------------------------------------------------------------

describe("isAtBeginning", () => {
  it("is true when all messages are visible and messages exist", () => {
    const msgs = buildConversation(2);
    const { result } = renderHook(() => useMessageWindow(msgs, [], "s1"));
    expect(result.current.isAtBeginning).toBe(true);
  });

  it("is false when there is more history to load", () => {
    const msgs = buildConversation(5);
    const { result } = renderHook(() => useMessageWindow(msgs, [], "s1"));
    expect(result.current.isAtBeginning).toBe(false);
  });

  it("is false when messages array is empty", () => {
    const { result } = renderHook(() => useMessageWindow([], [], "s1"));
    expect(result.current.isAtBeginning).toBe(false);
  });
});
