import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveEmailWorkerConfig, sendEmailMessages } from "../server/emailWorker.js";
import { MAIL_WORKER_SECRET, startMailWorker } from "./support/mailWorker.js";

const message = {
  to: { email: "someone@example.test" },
  subject: "Subject",
  text: "Text",
  html: "<p>Text</p>",
};

let worker: Awaited<ReturnType<typeof startMailWorker>>;

beforeAll(async () => {
  worker = await startMailWorker();
});
afterAll(() => worker.stop());
afterEach(() => {
  worker.reset();
  vi.unstubAllEnvs();
});

const send = (config = { workerUrl: `${worker.url}/send-booking`, secret: MAIL_WORKER_SECRET }) =>
  sendEmailMessages(config, [message]);

describe("sendEmailMessages", () => {
  it("reports a message as sent when the worker accepts it", async () => {
    expect(await send()).toEqual({ sent: true, sentAt: expect.any(Number) as number });
    expect(worker.mailed).toEqual([message]);
  });

  it("never reports a message as sent when the worker did not accept it", async () => {
    worker.answerWith("refuse");
    expect(await send()).toEqual({ sent: false, error: "Mail service is down" });
    worker.answerWith("answer-without-accepting");
    expect(await send()).toEqual({
      sent: false,
      error: "Email worker did not confirm the email.",
    });
    worker.answerWith("accept");
    expect(
      await send({ workerUrl: `${worker.url}/send-booking`, secret: "wrong" }),
    ).toEqual({ sent: false, error: "Unauthorized" });
    expect(worker.mailed).toEqual([]);
  });

  it("gives up on a worker that never answers", async () => {
    vi.stubEnv("SCHEDULING_EMAIL_TIMEOUT_MS", "50");
    worker.answerWith("never-answer");
    expect(await send()).toEqual({ sent: false, error: "Email worker timed out." });
  });

  it("reports a worker that is not there", async () => {
    const gone = await startMailWorker();
    await gone.stop();
    expect(
      await send({ workerUrl: `${gone.url}/send-booking`, secret: MAIL_WORKER_SECRET }),
    ).toMatchObject({ sent: false });
  });

  it("needs both an address and a secret", () => {
    vi.stubEnv("CLOUDFLARE_EMAIL_WORKER_URL", "");
    vi.stubEnv("CLOUDFLARE_EMAIL_WORKER_SECRET", "");
    vi.stubEnv("SCHEDULING_EMAIL_WORKER_URL", worker.url);
    vi.stubEnv("SCHEDULING_EMAIL_WORKER_SECRET", "");
    expect(resolveEmailWorkerConfig()).toBeNull();
    vi.stubEnv("SCHEDULING_EMAIL_WORKER_SECRET", "secret");
    expect(resolveEmailWorkerConfig()).toEqual({
      workerUrl: `${worker.url}/send-booking`,
      secret: "secret",
    });
  });
});
