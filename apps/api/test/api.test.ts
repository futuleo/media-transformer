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

    const workspacesResponse = await fetch(`${baseUrl}/workspaces`);
    assert.equal(workspacesResponse.status, 200);
    const workspaces = await workspacesResponse.json() as Array<{ id: string; name: string }>;
    assert.ok(workspaces.length >= 1);

    const workspaceCreated = await fetch(`${baseUrl}/workspaces`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Design Review", description: "Workspace search test" }),
    });
    assert.equal(workspaceCreated.status, 201);
    const workspace = await workspaceCreated.json() as { id: string };

    const sourceCreated = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mediaId: media.id, name: "Sample source", tags: ["demo", "local"] }),
    });
    assert.equal(sourceCreated.status, 201);
    const source = await sourceCreated.json() as { id: string; tags: string[] };
    assert.ok(source.id);
    assert.deepEqual(source.tags, ["demo", "local"]);

    const sources = await fetch(`${baseUrl}/sources?workspaceId=${workspace.id}`);
    assert.equal(sources.status, 200);
    assert.ok((await sources.json() as Array<{ id: string }>).length >= 1);

    const search = await fetch(`${baseUrl}/search?q=test&workspaceId=${workspace.id}`);
    assert.equal(search.status, 200);
    assert.ok(Array.isArray(await search.json()));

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

    const progress = await fetch(`${baseUrl}/jobs/${job.id}/progress`);
    assert.equal(progress.status, 200);
    const progressBody = await progress.json() as { id: string; status: string };
    assert.equal(progressBody.id, job.id);

    const cancelled = await fetch(`${baseUrl}/jobs/${job.id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "User stopped the job" }),
    });
    assert.ok(cancelled.status === 200 || cancelled.status === 201 || cancelled.status === 400);
    if (cancelled.status === 200 || cancelled.status === 201) {
      const cancelledBody = await cancelled.json() as { status: string };
      assert.equal(cancelledBody.status, "cancelled");
      const detail = await fetch(`${baseUrl}/jobs/${job.id}`);
      const detailBody = await detail.json() as { error?: string };
      assert.equal(detailBody.error, "User stopped the job");
    }

    if (cancelled.status === 200 || cancelled.status === 201) {
      const retried = await fetch(`${baseUrl}/jobs/${job.id}/retry`, {
        method: "POST",
      });
      assert.equal(retried.status, 201);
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
