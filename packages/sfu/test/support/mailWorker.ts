import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";

const requestSchema = z.object({
  messages: z.array(
    z.object({
      to: z.object({ email: z.string(), name: z.string().optional() }),
      replyTo: z.object({ email: z.string() }).optional(),
      subject: z.string(),
      text: z.string(),
      html: z.string(),
      headers: z.record(z.string(), z.string()).optional(),
      attachments: z.array(z.unknown()).optional(),
    }),
  ),
});

export type MailedMessage = z.infer<typeof requestSchema>["messages"][number];

export type MailWorkerAnswer =
  | "accept"
  | "refuse"
  | "answer-without-accepting"
  | "never-answer";

export const MAIL_WORKER_SECRET = "mail-worker-test-secret";

export const startMailWorker = async () => {
  const mailed: MailedMessage[] = [];
  let answer: MailWorkerAnswer = "accept";
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const reply = (status: number, body: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      if (answer === "never-answer") return;
      if (request.headers.authorization !== `Bearer ${MAIL_WORKER_SECRET}`) {
        reply(401, { error: "Unauthorized" });
        return;
      }
      if (request.url !== "/send-booking") {
        reply(404, { error: "Not found" });
        return;
      }
      if (answer === "refuse") {
        reply(500, { error: "Mail service is down" });
        return;
      }
      if (answer === "answer-without-accepting") {
        reply(200, {});
        return;
      }
      mailed.push(...requestSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8"))).messages);
      reply(200, { ok: true });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    mailed,
    answerWith: (next: MailWorkerAnswer) => {
      answer = next;
    },
    reset: () => {
      mailed.length = 0;
      answer = "accept";
    },
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};
