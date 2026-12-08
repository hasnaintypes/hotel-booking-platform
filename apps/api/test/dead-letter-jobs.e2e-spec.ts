import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-app";
import { anonymous, registerAdmin, registerUser } from "./support/helpers";
import { routes } from "./support/routes";

const UNKNOWN_QUEUE = "no-such-queue-dead-letter";

describe("dead-letter job operations", () => {
  let t: TestApp;
  let admin: Awaited<ReturnType<typeof registerAdmin>>;
  let guest: Awaited<ReturnType<typeof registerUser>>;

  beforeAll(async () => {
    t = await createTestApp();
    guest = await registerUser(t);
    admin = await registerAdmin(t);
  });

  afterAll(async () => {
    await t.close();
  });

  it("is admin-only", async () => {
    expect((await anonymous(t).get(routes.system.deadLetter)).status).toBe(401);
    expect((await guest.agent.get(routes.system.deadLetter)).status).toBe(403);
    expect(
      (await guest.agent.post(routes.system.retryDeadLetter(UNKNOWN_QUEUE, randomUUID()))).status,
    ).toBe(403);
  });

  it("lists dead-letter queues and jobs with redacted payloads", async () => {
    const response = await admin.agent.get(routes.system.deadLetter).expect(200);

    expect(response.body).toMatchObject({
      queues: expect.any(Array),
      jobs: expect.any(Array),
    });
    for (const queue of response.body.queues) {
      expect(queue).toMatchObject({
        name: expect.stringMatching(/\.dead-letter$/),
        count: expect.any(Number),
      });
    }
    for (const job of response.body.jobs) {
      expect(job).toMatchObject({
        id: expect.any(String),
        queue: expect.any(String),
        sourceQueue: expect.anything(),
        data: expect.any(Object),
        retryCount: expect.any(Number),
        createdAt: expect.any(String),
      });
      expect(JSON.stringify(job.data)).not.toMatch(/"(token|secret|password|apiKey)"/i);
    }
  });

  it("answers 404 for a job that is no longer queued", async () => {
    const retry = await admin.agent
      .post(routes.system.retryDeadLetter(UNKNOWN_QUEUE, randomUUID()))
      .expect(404);
    expect(retry.body.code).toBe("NOT_FOUND");

    const discard = await admin.agent
      .delete(routes.system.discardDeadLetter(UNKNOWN_QUEUE, randomUUID()))
      .send({ reason: "Duplicate of an earlier failure" })
      .expect(404);
    expect(discard.body.code).toBe("NOT_FOUND");
  });

  it("requires a written reason before discarding", async () => {
    const response = await admin.agent
      .delete(routes.system.discardDeadLetter(UNKNOWN_QUEUE, randomUUID()))
      .send({ reason: "no" });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("VALIDATION_FAILED");
  });
});
