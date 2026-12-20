import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WalletProvider, useWallet } from "@/lib/wallet-context";

const ADDRESS = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const OTHER_ADDRESS = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const ACCOUNT_KEY = "stellarwork:last-connected-account";
const AUTO_KEY = "stellarwork:wallet-auto-reconnect";

function optIn(address = ADDRESS, savedAt = Date.now()) {
  localStorage.setItem(AUTO_KEY, "true");
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ address, savedAt }));
}

const mockConnectWallet = vi.fn();
const mockGetPublicKey = vi.fn();
const mockGetWalletNetwork = vi.fn();
const mockWatchWalletNetworkChanges = vi.fn();

vi.mock("@/lib/stellar", () => ({
  connectWallet: (...args: unknown[]) => mockConnectWallet(...args),
  getPublicKey: (...args: unknown[]) => mockGetPublicKey(...args),
  getWalletNetwork: (...args: unknown[]) => mockGetWalletNetwork(...args),
  watchWalletNetworkChanges: (...args: unknown[]) =>
    mockWatchWalletNetworkChanges(...args),
}));

function WalletProbe() {
  const { wallet, walletNetwork, connectWallet, disconnectWallet } = useWallet();
  return (
    <div>
      <p data-testid="wallet">{wallet ?? "none"}</p>
      <p data-testid="wallet-network">{walletNetwork ?? "none"}</p>
      <button type="button" onClick={() => void connectWallet()}>
        connect
      </button>
      <button type="button" onClick={disconnectWallet}>
        disconnect
      </button>
    </div>
  );
}

function WalletErrorProbe() {
  const { connectWallet } = useWallet();
  const [error, setError] = React.useState("none");

  return (
    <div>
      <p data-testid="error">{error}</p>
      <button
        type="button"
        onClick={async () => {
          try {
            await connectWallet();
          } catch (err) {
            setError(err instanceof Error ? err.message : "unknown");
          }
        }}
      >
        connect with error handling
      </button>
    </div>
  );
}

describe("WalletProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    mockGetWalletNetwork.mockResolvedValue("testnet");
    mockWatchWalletNetworkChanges.mockReturnValue(() => undefined);
  });

  it("propagates provider state to consumers when auto-reconnect is enabled", async () => {
    optIn();
    mockGetPublicKey.mockResolvedValue(ADDRESS);

    render(
      <WalletProvider>
        <WalletProbe />
      </WalletProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("wallet")).toHaveTextContent(ADDRESS),
    );
    await waitFor(() =>
      expect(screen.getByTestId("wallet-network")).toHaveTextContent("testnet"),
    );
    expect(JSON.parse(localStorage.getItem(ACCOUNT_KEY)!).address).toBe(ADDRESS);
  });

  it("skips auto-reconnect after an explicit disconnect", async () => {
    localStorage.setItem("stellarwork:wallet-auto-reconnect", "false");
    mockGetPublicKey.mockResolvedValue("GSHOULDNOTCONNECT");

    render(
      <WalletProvider>
        <WalletProbe />
      </WalletProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("wallet")).toHaveTextContent("none"),
    );
    expect(mockGetPublicKey).not.toHaveBeenCalled();
  });

  it("clears stale persistence when Freighter no longer allows access", async () => {
    optIn();
    mockGetPublicKey.mockResolvedValue(null);

    render(
      <WalletProvider>
        <WalletProbe />
      </WalletProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("wallet")).toHaveTextContent("none"),
    );
    await waitFor(() => expect(localStorage.getItem(ACCOUNT_KEY)).toBeNull());
    expect(localStorage.getItem(AUTO_KEY)).toBeNull();
  });

  it("clears expired consent without asking the wallet to reconnect", () => {
    optIn(ADDRESS, Date.now() - 25 * 60 * 60 * 1000);
    render(<WalletProvider><WalletProbe /></WalletProvider>);
    expect(localStorage.getItem(ACCOUNT_KEY)).toBeNull();
    expect(mockGetPublicKey).not.toHaveBeenCalled();
  });

  it("does not auto-connect a different account than the one that opted in", async () => {
    optIn();
    mockGetPublicKey.mockResolvedValue(OTHER_ADDRESS);
    render(<WalletProvider><WalletProbe /></WalletProvider>);
    await waitFor(() => expect(localStorage.getItem(ACCOUNT_KEY)).toBeNull());
    expect(screen.getByTestId("wallet")).toHaveTextContent("none");
  });

  it("handles connect and disconnect behavior", async () => {
    mockGetPublicKey.mockResolvedValue(null);
    mockConnectWallet.mockResolvedValue(ADDRESS);

    render(
      <WalletProvider>
        <WalletProbe />
      </WalletProvider>,
    );

    expect(screen.getByTestId("wallet")).toHaveTextContent("none");

    fireEvent.click(screen.getByRole("button", { name: "connect" }));
    await waitFor(() =>
      expect(screen.getByTestId("wallet")).toHaveTextContent(ADDRESS),
    );
    expect(localStorage.getItem("stellarwork:wallet-auto-reconnect")).toBe(
      "true",
    );
    await waitFor(() =>
      expect(screen.getByTestId("wallet-network")).toHaveTextContent("testnet"),
    );

    fireEvent.click(screen.getByRole("button", { name: "disconnect" }));
    expect(screen.getByTestId("wallet")).toHaveTextContent("none");
    expect(screen.getByTestId("wallet-network")).toHaveTextContent("none");
    expect(localStorage.getItem(AUTO_KEY)).toBeNull();
    expect(localStorage.getItem("stellarwork:last-connected-account")).toBeNull();
  });

  it("surfaces connect errors to consumer callers", async () => {
    mockGetPublicKey.mockResolvedValue(null);
    mockConnectWallet.mockRejectedValue(new Error("freighter unavailable"));

    render(
      <WalletProvider>
        <WalletErrorProbe />
      </WalletProvider>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "connect with error handling" }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("error")).toHaveTextContent(
        "freighter unavailable",
      ),
    );
  });
});
