import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInstantMode } from "../../src/instant-mode.js";
import { createStateBadge } from "../../src/state-badge.js";

describe("InstantMode", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    delete document.documentElement.dataset.agentMode;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("injects <style data-agent-ux-instant> and toggles data-agent-mode='instant' on <html>", () => {
    const im = createInstantMode({
      mode: "on",
      burstThreshold: { count: 4, windowMs: 1000, relaxMs: 5000 },
    });

    expect(document.querySelector("style[data-agent-ux-instant]")).not.toBeNull();
    expect(document.documentElement.dataset.agentMode).toBe("instant");
    expect(im.isInstantMode()).toBe(true);

    im.setMode("off");
    expect(document.documentElement.dataset.agentMode).toBeUndefined();
    expect(im.isInstantMode()).toBe(false);

    im.destroy();
    expect(document.querySelector("style[data-agent-ux-instant]")).toBeNull();
  });

  it("enables immediately when prefers-reduced-motion matches in auto mode", () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const im = createInstantMode({
      mode: "auto",
      burstThreshold: { count: 4, windowMs: 1000, relaxMs: 5000 },
    });

    expect(im.isInstantMode()).toBe(true);
    expect(document.documentElement.dataset.agentMode).toBe("instant");

    im.destroy();
    window.matchMedia = origMatchMedia;
  });

  it("auto-triggers on 4 rapid clicks within 1000ms and relaxes after relaxMs of idle", () => {
    const changes: boolean[] = [];
    const im = createInstantMode({
      mode: "auto",
      burstThreshold: { count: 4, windowMs: 1000, relaxMs: 5000 },
    });
    im.onChange((val) => changes.push(val));

    expect(im.isInstantMode()).toBe(false);

    for (let i = 0; i < 4; i++) {
      document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      vi.advanceTimersByTime(100);
    }

    expect(im.isInstantMode()).toBe(true);
    expect(document.documentElement.dataset.agentMode).toBe("instant");
    expect(changes).toEqual([true]);

    vi.advanceTimersByTime(5000);
    expect(im.isInstantMode()).toBe(false);
    expect(document.documentElement.dataset.agentMode).toBeUndefined();
    expect(changes).toEqual([true, false]);

    im.destroy();
  });

  it("Review Focus #3: does NOT trigger on rapid typing inside <input>, <textarea>, [contenteditable], or key repeat", () => {
    const im = createInstantMode({
      mode: "auto",
      burstThreshold: { count: 4, windowMs: 1000, relaxMs: 5000 },
    });

    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    document.body.append(input, textarea, editable);

    for (const key of ["h", "e", "l", "l", "o", "w", "o", "r", "l", "d"]) {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      editable.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    }

    // Held-down key repeat outside inputs should also be ignored
    for (let i = 0; i < 6; i++) {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", repeat: true, bubbles: true }),
      );
    }

    expect(im.isInstantMode()).toBe(false);

    // Rapid non-repeat keyboard navigation outside inputs SHOULD trigger
    for (let i = 0; i < 4; i++) {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
      );
    }
    expect(im.isInstantMode()).toBe(true);

    im.destroy();
  });

  it("stays pinned when explicitly set to 'on' even after idle", () => {
    const im = createInstantMode({
      mode: "on",
      burstThreshold: { count: 4, windowMs: 1000, relaxMs: 5000 },
    });

    vi.advanceTimersByTime(20000);
    expect(im.isInstantMode()).toBe(true);
    im.destroy();
  });
});

describe("StateBadge", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    delete document.documentElement.dataset.agentState;
    document.documentElement.removeAttribute("aria-busy");
  });

  it("sets data-agent-state and aria-busy on documentElement or scoped element and renders Shadow-DOM pill", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: "open" });

    const badge = createStateBadge({ shadowRoot, showPill: true });
    const seen: Array<{ status: string; message: string }> = [];
    badge.onChange((s) => seen.push(s));

    badge.setState("busy", "Saving task...");
    expect(document.documentElement.dataset.agentState).toBe("busy");
    expect(document.documentElement.getAttribute("aria-busy")).toBe("true");
    const pill = shadowRoot.querySelector('[role="status"]');
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toContain("Saving task...");

    const panel = document.createElement("section");
    document.body.appendChild(panel);
    badge.setState("done", "Saved 3 items", panel);
    expect(panel.dataset.agentState).toBe("done");
    expect(panel.getAttribute("aria-busy")).toBe("false");
    expect(badge.getState()).toEqual({ status: "done", message: "Saved 3 items" });
    expect(seen.length).toBe(2);

    badge.destroy();
    expect(shadowRoot.querySelector('[role="status"]')).toBeNull();
    expect(document.documentElement.dataset.agentState).toBeUndefined();
  });

  it("respects showPill=false while still updating DOM attributes and live region", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: "open" });

    const badge = createStateBadge({ shadowRoot, showPill: false });
    badge.setState("error", "Sync failed");

    expect(document.documentElement.dataset.agentState).toBe("error");
    const live = shadowRoot.querySelector('[role="status"]') as HTMLElement | null;
    expect(live).not.toBeNull();
    expect(live?.dataset.hiddenPill).toBe("true");
    badge.destroy();
  });
});
