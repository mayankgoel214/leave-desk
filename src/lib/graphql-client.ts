"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export class GraphQLRequestError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
  }
}

/** Tiny GraphQL client: one POST, surfaces the first error's message and code. */
export async function gqlRequest<T>(query: string, variables: Record<string, unknown> = {}, userId?: number | null): Promise<T> {
  const res = await fetch("/api/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", ...(userId ? { "x-demo-user": String(userId) } : {}) },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json();
  if (body.errors?.length) throw new GraphQLRequestError(body.errors[0].message, body.errors[0].extensions?.code);
  return body.data as T;
}

interface QueryState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  refetch: () => Promise<void>;
}

/**
 * Fetch on mount and whenever the inputs change; optionally poll.
 * Ignores responses that arrive after a newer request started (no stale-data flicker when switching users).
 */
export function useGraphQL<T>(query: string, variables: Record<string, unknown>, userId: number | null, opts: { pollMs?: number; skip?: boolean } = {}): QueryState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!opts.skip);
  const latest = useRef(0);
  const varsKey = JSON.stringify(variables);

  const run = useCallback(async () => {
    if (opts.skip) return;
    const ticket = ++latest.current;
    try {
      const result = await gqlRequest<T>(query, JSON.parse(varsKey), userId);
      if (ticket === latest.current) {
        setData(result);
        setError(null);
      }
    } catch (err) {
      if (ticket === latest.current) setError((err as Error).message);
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [query, varsKey, userId, opts.skip]);

  useEffect(() => {
    setLoading(true);
    void run();
    if (!opts.pollMs) return;
    const id = setInterval(run, opts.pollMs);
    return () => clearInterval(id);
  }, [run, opts.pollMs]);

  return { data, error, loading, refetch: run };
}
