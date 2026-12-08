import type { Request, Response, Router } from "express";

/*
 * Sends one request through an Express router as the app would, without a
 * server: the router's own middleware (sign-in, admin checks, validation)
 * runs, and the answer comes back once a handler sends it. A request nothing
 * answers rejects.
 */

export type RouterAnswer = {
  statusCode: number;
  body: Record<string, unknown>;
  headers: Record<string, string>;
};

export type RouterMethod = "GET" | "POST" | "PUT" | "DELETE";

export interface RouterRequestOptions {
  /** The authToken cookie, as a signed-in browser sends it */
  session?: string;
  body?: Record<string, unknown>;
  /** The caller's address */
  ip?: string;
}

export function sendThrough(
  router: Router,
  method: RouterMethod,
  url: string,
  { session, body = {}, ip = "192.0.2.1" }: RouterRequestOptions = {}
): Promise<RouterAnswer> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {};
    const query = Object.fromEntries(new URLSearchParams(url.split("?")[1] ?? ""));
    const req = {
      method,
      url,
      originalUrl: url,
      path: url.split("?")[0],
      headers: {},
      query,
      params: {},
      body,
      ip,
      socket: { remoteAddress: ip },
      cookies: session ? { authToken: session } : {},
    } as unknown as Request;
    const res = {
      req,
      set(name: string, value: string) {
        headers[name.toLowerCase()] = value;
        return this;
      },
      cookie() {
        return this;
      },
      status: (statusCode: number) => ({
        json: (answer: Record<string, unknown>) => resolve({ statusCode, body: answer, headers }),
      }),
    } as unknown as Response;
    router(req, res, (error?: unknown) => reject(error ?? new Error(`nothing answered ${method} ${url}`)));
  });
}
