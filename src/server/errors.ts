import { GraphQLError } from "graphql";

export type ErrorCode = "BAD_USER_INPUT" | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT";

/** A GraphQLError is shown to the client as-is; any other error is masked by Yoga as "Unexpected error". */
export function appError(code: ErrorCode, message: string, details?: Record<string, unknown>): GraphQLError {
  return new GraphQLError(message, { extensions: { code, ...details } });
}

/** Postgres SQLSTATE for an exclusion-constraint violation (our no-overlap rule). */
export const PG_EXCLUSION_VIOLATION = "23P01";

export function isPgError(err: unknown, code: string): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === code;
}
