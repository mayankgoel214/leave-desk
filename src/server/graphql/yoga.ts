import { createSchema, createYoga } from "graphql-yoga";
import type { Pool } from "pg";
import { typeDefs } from "./schema";
import { resolvers } from "./resolvers";
import { buildContext, type Context } from "./context";
import { getPool } from "../db";

export function createApi(db?: Pool) {
  return createYoga<object, Context>({
    schema: createSchema<Context>({ typeDefs, resolvers }),
    graphqlEndpoint: "/api/graphql",
    context: ({ request }) => buildContext(request, db ?? getPool()),
    // Unexpected errors are masked in responses ("Unexpected error.") so SQL details never leak;
    // errors thrown with appError() keep their message and code.
    maskedErrors: true,
    landingPage: false,
    logging: process.env.NODE_ENV === "test" ? false : "warn",
    fetchAPI: { Response },
  });
}
