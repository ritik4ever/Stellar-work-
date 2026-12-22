import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PWAInstallPrompt } from "@/components/pwa-install-prompt";
import WalletNetworkWarning from "@/components/WalletNetworkWarning";
import { formatNetworkLabel } from "@/lib/network-label";

const values = vi.hoisted(() => ({ walletNetwork: "" }));
vi.mock("@/lib/wallet-context", () => ({
  useWallet: () => ({ wallet: "test-wallet", walletNetwork: values.walletNetwork, refreshWalletNetwork: vi.fn() }),
}));
vi.mock("@/lib/network-context", () => ({
  useNetwork: () => ({ network: "testnet", setNetwork: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PWA install prompt", () => {
  function offerNativePrompt() {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: "dismissed" }),
    });
    act(() => window.dispatchEvent(event));
  }

  it("gates the prompt on engagement and never brings it back after dismissal and remount", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })));
    const view = render(<PWAInstallPrompt />);
    offerNativePrompt();
    expect(screen.queryByRole("button", { name: "Install App" })).toBeNull();
    act(() => vi.advanceTimersByTime(5_000));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(window.localStorage.getItem("pwa_prompt_dismissed")).toBe("true");
    view.unmount();
    render(<PWAInstallPrompt />);
    offerNativePrompt();
    act(() => vi.advanceTimersByTime(5_000));
    expect(screen.queryByRole("button", { name: "Install App" })).toBeNull();
  });
});

describe("wallet network display labels", () => {
  it("offers a fallback without an invalid switch action for empty or unknown networks", () => {
    for (const value of ["", "constructor", "unrecognized"]) {
      values.walletNetwork = value;
      const view = render(<WalletNetworkWarning />);
      expect(screen.getByRole("alert")).toHaveTextContent("Unknown network");
      expect(screen.queryByRole("button")).toBeNull();
      view.unmount();
    }
  });

  it("retains the existing network label for a valid mismatch", () => {
    values.walletNetwork = "mainnet";
    render(<WalletNetworkWarning />);
    expect(screen.getByRole("button", { name: "Use Mainnet in app" })).toBeVisible();
    expect(formatNetworkLabel(null)).toBe("Unknown network");
  });
});
