import type { LeaveType } from "./pto";

export type RequestStatus = "PENDING" | "APPROVED" | "DENIED" | "CANCELLED";

export interface Balance {
  leaveType: LeaveType;
  booked: number;
  pending: number;
  available: number;
}

export interface EmployeeSummary {
  id: string;
  name: string;
  title: string | null;
}

export interface Me extends EmployeeSummary {
  hoursPerDay: number;
  manager: EmployeeSummary | null;
  directReports: EmployeeSummary[];
  balances: Balance[];
}

export interface TimeOffRequest {
  id: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  hours: number;
  reason: string | null;
  status: RequestStatus;
  decisionNote: string | null;
  decidedBy: EmployeeSummary | null;
  employee: EmployeeSummary;
}

export interface SubmitInput {
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  reason?: string;
}

export interface Notification {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface Job {
  id: string;
  type: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
}
