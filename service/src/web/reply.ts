import type { FastifyReply } from "fastify";
import type { SafeHtml } from "./html.js";

export const SESSION_COOKIE = "radar_session";

export function send(reply: FastifyReply, page: SafeHtml, code = 200) {
  return reply.code(code).type("text/html; charset=utf-8").send(page.value);
}

/** Only same-site relative paths, so `next` can't become an open redirect. */
export function safeNext(next: unknown): string {
  return typeof next === "string" && next.length <= 512 && /^\/(?!\/)[^\\]*$/.test(next) ? next : "/";
}
