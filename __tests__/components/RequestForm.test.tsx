import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RequestForm } from "@/components/RequestForm";
import type { Balance } from "@/lib/types";

const balances: Balance[] = [
  { leaveType: "VACATION", booked: 80, pending: 0, available: 80 },
  { leaveType: "SICK", booked: 16, pending: 0, available: 16 },
];

function setup(onSubmit = jest.fn().mockResolvedValue(undefined)) {
  const user = userEvent.setup();
  render(<RequestForm balances={balances} holidays={["2026-12-24", "2026-12-25"]} hoursPerDay={8} today="2026-12-11" onSubmit={onSubmit} />);
  const start = screen.getByLabelText("First day off");
  const end = screen.getByLabelText("Last day off");
  const submit = screen.getByRole("button", { name: "Submit request" });
  return { user, start, end, submit, onSubmit };
}

describe("RequestForm", () => {
  it("starts with the submit button disabled", () => {
    const { submit } = setup();
    expect(submit).toBeDisabled();
  });

  it("previews business days and hours as the user picks dates, skipping holidays", async () => {
    const { user, start, end } = setup();
    await user.type(start, "2026-12-21");
    await user.clear(end);
    await user.type(end, "2026-12-28");
    expect(screen.getByTestId("preview")).toHaveTextContent("4 business days · 32h · 48h left after this");
  });

  it("moves the end date forward when the start date passes it", async () => {
    const { user, start, end } = setup();
    await user.type(start, "2026-12-15");
    expect(end).toHaveValue("2026-12-15");
  });

  it("explains why a request over the balance can't be sent", async () => {
    const { user, start, end, submit } = setup();
    await user.click(screen.getByLabelText("Sick leave"));
    await user.type(start, "2026-12-14");
    await user.clear(end);
    await user.type(end, "2026-12-16");
    expect(screen.getByRole("alert")).toHaveTextContent("This needs 24h but only 16h of sick leave is available.");
    expect(submit).toBeDisabled();
  });

  it("submits the request and resets the form", async () => {
    const { user, start, end, submit, onSubmit } = setup();
    await user.type(start, "2026-12-14");
    await user.clear(end);
    await user.type(end, "2026-12-15");
    await user.type(screen.getByLabelText(/comment for your manager/i), "Dentist and errands");
    await user.click(submit);

    expect(onSubmit).toHaveBeenCalledWith({ leaveType: "VACATION", startDate: "2026-12-14", endDate: "2026-12-15", reason: "Dentist and errands" });
    expect(await screen.findByRole("status")).toHaveTextContent("Request submitted: 16h of vacation, pending approval.");
    expect(start).toHaveValue("");
  });

  it("shows the server's message when the API rejects the request", async () => {
    const onSubmit = jest.fn().mockRejectedValue(new Error("You already have a pending or approved request that overlaps these dates."));
    const { user, start, submit } = setup(onSubmit);
    await user.type(start, "2026-12-14");
    await user.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent("overlaps these dates");
    expect(start).toHaveValue("2026-12-14"); // the user's input is kept so they can adjust it
  });
});
