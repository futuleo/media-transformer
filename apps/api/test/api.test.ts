import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../dist/app.module.js";
import { StructuredErrorsFilter } from "../dist/structured-errors.filter.js";

async function startApp(): Promise<{ app: INestApplication; baseUrl: string; dataDir: string }> {
  const dataDir = await mkdtemp(join(tmpdir(), "media-transformer-api-"));
  process.env.MEDIA_TRANSFORMER_DATA_DIR = dataDir;
  let app: INestApplication;
  try {
    app = await NestFactory.create(AppModule, { logger: false });
  } catch (error) {
    console.error("Failed to start Nest app", error);
    throw error;
  }
  app.useGlobalFilters(app.get(StructuredErrorsFilter));
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }));
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  assert(address && typeof address === "object");
  return { app, baseUrl: `http://127.0.0.1:${address.port}`, dataDir };
}

test("API exposes health, providers, upload, jobs, cancellation, and structured errors", async () => {
  const { app, baseUrl, dataDir } = await startApp();
  try {
    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });

    const providers = await fetch(`${baseUrl}/providers`);
    assert.equal(providers.status, 200);
    const providerList = await providers.json() as Array<{ name: string; local: boolean }>;
    assert.deepEqual(providerList.map((provider) => provider.name), ["ollama", "openai-compatible"]);
    assert.ok(providerList.every((provider) => provider.local));

    const form = new FormData();
    form.set("file", new Blob(["test media"], { type: "video/mp4" }), "sample.mp4");
    const upload = await fetch(`${baseUrl}/media`, { method: "POST", body: form });
    assert.equal(upload.status, 201);
    const media = await upload.json() as { id: string };
    assert.ok(media.id);

    const invalidProvider = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mediaId: media.id,
        goal: "Summarize",
        provider: "missing",
      }),
    });
    assert.equal(invalidProvider.status, 400);
    const errorBody = await invalidProvider.json() as {
      error: { code: string; status: number; timestamp: string; path: string };
    };
    assert.equal(errorBody.error.code, "BAD_REQUEST");
    assert.equal(errorBody.error.status, 400);
    assert.equal(errorBody.error.path, "/jobs");
    assert.ok(errorBody.error.timestamp);

    const created = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mediaId: media.id,
        goal: "Summarize",
        outputFormat: "summary",
        provider: "ollama",
      }),
    });
    assert.equal(created.status, 201);
    const job = await created.json() as { id: string };

    let cancelledStatus = 0;
    let cancelledBody: { status: string } | undefined;
    for (let attempt = 0; attempt < 10 && cancelledStatus !== 200; attempt++) {
      const cancelled = await fetch(`${baseUrl}/jobs/${job.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "User stopped the job" }),
      });
      cancelledStatus = cancelled.status;
      if (cancelledStatus === 200) {
        cancelledBody = await cancelled.json() as { status: string };
      }
      if (cancelledStatus !== 200 && attempt < 9) {
        const next = await fetch(`${baseUrl}/jobs`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mediaId: media.id,
            goal: "Summarize",
            outputFormat: "summary",
            provider: "ollama",
          }),
        });
        assert.equal(next.status, 201);
        const nextJob = await next.json() as { id: string };
        job.id = nextJob.id;
      }
    }
    assert.equal(cancelledStatus, 200);
    assert.ok(cancelledBody);
    assert.equal(cancelledBody.status, "cancelled");

    const retried = await fetch(`${baseUrl}/jobs/${job.id}/retry`, {
      method: "POST",
    });
    assert.ok(
      retried.status === 201 || retried.status === 400,
      `unexpected retry status ${retried.status}`,
    );
    if (retried.status === 201) {
      const retriedJob = await retried.json() as { id: string };
      assert.ok(retriedJob.id);
      assert.notEqual(retriedJob.id, job.id);
    }

    const missing = await fetch(`${baseUrl}/jobs/not-found`);
    assert.equal(missing.status, 404);
    const missingBody = await missing.json() as { error: { code: string } };
    assert.equal(missingBody.error.code, "NOT_FOUND");

    const artifact = await fetch(`${baseUrl}/artifacts/${job.id}`);
    assert.equal(artifact.status, 404);
  } catch (error) {
    console.error("API test assertion failed", error);
    throw error;
  } finally {
    await app.close();
    delete process.env.MEDIA_TRANSFORMER_DATA_DIR;
    await rm(dataDir, { recursive: true, force: true });
  }
});
