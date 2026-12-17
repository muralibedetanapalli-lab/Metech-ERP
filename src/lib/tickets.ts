/** Project ticket statuses and priorities (shared by server and pages). */

export const TICKET_STATUSES = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  CLOSED: "Closed",
} as const;
export type TicketStatus = keyof typeof TICKET_STATUSES;
export const TICKET_STATUS_KEYS = Object.keys(TICKET_STATUSES) as [TicketStatus, ...TicketStatus[]];

export const TICKET_PRIORITIES = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  URGENT: "Urgent",
} as const;
export type TicketPriority = keyof typeof TICKET_PRIORITIES;
export const TICKET_PRIORITY_KEYS = Object.keys(TICKET_PRIORITIES) as [TicketPriority, ...TicketPriority[]];

export const statusLabel = (s: string) => TICKET_STATUSES[s as TicketStatus] ?? s;
export const priorityLabel = (p: string) => TICKET_PRIORITIES[p as TicketPriority] ?? p;

export const statusTone = (s: string) => (s === "CLOSED" ? "green" : s === "IN_PROGRESS" ? "blue" : "amber") as "green" | "blue" | "amber";
export const priorityTone = (p: string) => (p === "URGENT" ? "red" : p === "HIGH" ? "amber" : "default") as "red" | "amber" | "default";

/** Ticket key as shown everywhere, e.g. TENTOS-12. */
export const ticketKey = (projectCode: string, number: number) => `${projectCode}-${number}`;
