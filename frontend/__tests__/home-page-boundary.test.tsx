import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import HomePage from "@/app/page";

vi.mock("@/components/home/HomeFeed", () => ({
  default: () => <div id="open-jobs">Interactive feed</div>,
}));

it("renders the server home shell with exactly one dedicated client feed", () => {
  render(<HomePage />);
  expect(screen.getByRole("heading", { name: "Find Your Next Opportunity" })).toBeTruthy();
  expect(screen.getAllByText("Interactive feed")).toHaveLength(1);
  expect(screen.getByRole("link", { name: "Browse Jobs" })).toHaveAttribute("href", "#open-jobs");
});
