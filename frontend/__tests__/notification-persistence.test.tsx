import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationProvider, useNotifications } from "@/lib/notifications-context";

const captureMessage = vi.hoisted(() => vi.fn());
vi.mock("@sentry/nextjs", () => ({ captureMessage }));

function Probe() {
  const { addNotification, persistenceUnavailable, notifications } = useNotifications();
  return <>
    <p role="status">{persistenceUnavailable ? "Not saved" : "Available"}</p>
    <p>Notifications: {notifications.length}</p>
    <button type="button" onClick={() => addNotification("job_accepted", 1, "Test event")}>Add</button>
  </>;
}

beforeEach(() => {
  captureMessage.mockClear();
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

it("keeps local state usable and reports a storage write failure once", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("no quota"); });
  render(<NotificationProvider><Probe /></NotificationProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Not saved"));
  expect(screen.getByText("Notifications: 2")).toBeTruthy();
  expect(captureMessage).toHaveBeenCalledExactlyOnceWith("Notification persistence unavailable", "warning");
});

it("warns on a bad saved value without replacing it during hydration", async () => {
  localStorage.setItem("stellarwork:notifications", "{bad JSON");
  render(<NotificationProvider><Probe /></NotificationProvider>);
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Not saved"));
  expect(localStorage.getItem("stellarwork:notifications")).toBe("{bad JSON");
});
