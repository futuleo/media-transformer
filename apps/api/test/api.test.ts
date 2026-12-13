import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../dist/app.module.js";
import { InMemoryJobQueue } from "../dist/job.queue.js";
import { StructuredErrorsFilter } from "../dist/structured-errors.filter.js";
import { ProviderService } from "../dist/provider.service.js";
import { StorageService } from "../dist/storage.service.js";

const originalDataDir = process.env.MEDIA_TRANSFORMER_DATA_DIR;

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
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  assert(address && typeof address === "object");
  return { app, baseUrl: `http://127.0.0.1:${address.port}`, dataDir };
}

test("API exposes health, providers, upload, jobs, cancellation, and structured errors", async () => {
  const originalOpenAiCompatibleUrl = process.env.OPENAI_COMPATIBLE_URL;
  process.env.OPENAI_COMPATIBLE_URL = "https://api.example/v1";
  const { app, baseUrl, dataDir } = await startApp();
  try {
    app.get(InMemoryJobQueue).setHandler(async () => {});

    const health = await fetch(`${baseUrl}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });

    const providers = await fetch(`${baseUrl}/providers`);
    assert.equal(providers.status, 200);
    const providerList = (await providers.json()) as Array<{
      name: string;
      local: boolean;
      external: boolean;
      endpointHost?: string;
    }>;
    assert.deepEqual(
      providerList.map((provider) => provider.name),
      ["ollama", "openai-compatible"],
    );
    assert.deepEqual(
      providerList.map((provider) => ({
        name: provider.name,
        local: provider.local,
        external: provider.external,
      })),
      [
        { name: "ollama", local: true, external: false },
        { name: "openai-compatible", local: false, external: true },
      ],
    );
    assert.ok(providerList[1].endpointHost);

    const workspaceResponse = await fetch(`${baseUrl}/workspaces`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Engineering", description: "Test workspace" }),
    });
    assert.equal(workspaceResponse.status, 201);
    const workspace = (await workspaceResponse.json()) as { id: string; name: string };
    assert.equal(workspace.name, "Engineering");

    const originalYouTubeApiKey = process.env.YOUTUBE_API_KEY;
    const originalYouTubeAccessToken = process.env.YOUTUBE_ACCESS_TOKEN;
    const originalFetch = globalThis.fetch;
    const requests: string[] = [];
    const vtt =
      "WEBVTT\r\n\r\nintro\r\n00:12.000 --> 00:18.500 align:start\r\n<b>Synthetic caption evidence.</b>\r\n\r\n00:59.250 --> 01:05.000\r\nClose the pilot.";
    globalThis.fetch = (async (input, init) => {
      const upstream = new URL(String(input));
      if (upstream.origin === baseUrl) {
        return originalFetch(input, init);
      }
      requests.push(upstream.pathname);
      assert.equal(upstream.origin, "https://www.googleapis.com");
      if (upstream.pathname === "/youtube/v3/videos") {
        assert.equal(upstream.searchParams.get("id"), "Fixture0001");
        assert.equal(upstream.searchParams.get("key"), "test-api-key");
        return new Response(
          JSON.stringify({
            items: [
              {
                snippet: { title: "Synthetic YouTube briefing" },
                contentDetails: { duration: "PT1M5S" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (upstream.pathname === "/youtube/v3/captions") {
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-access-token");
        assert.equal(upstream.searchParams.get("videoId"), "Fixture0001");
        return new Response(
          JSON.stringify({
            items: [
              { id: "auto-caption", snippet: { trackKind: "ASR", language: "en" } },
              { id: "caption-1", snippet: { trackKind: "standard", language: "en" } },
            ],
          }),
          { status: 200 },
        );
      }
      if (upstream.pathname === "/youtube/v3/captions/caption-1") {
        assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-access-token");
        assert.equal(upstream.searchParams.get("tfmt"), "vtt");
        return new Response(vtt);
      }
      throw new Error(`Unexpected upstream path: ${upstream.pathname}`);
    }) as typeof fetch;
    try {
      const importUrl = (url: string, rightsConfirmed: boolean) =>
        fetch(`${baseUrl}/media/url`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url, workspaceId: workspace.id, rightsConfirmed }),
        });
      delete process.env.YOUTUBE_API_KEY;
      delete process.env.YOUTUBE_ACCESS_TOKEN;
      const missingCredentials = await importUrl("https://youtu.be/Fixture0001", true);
      assert.equal(missingCredentials.status, 503);
      assert.equal((await missingCredentials.json()).error.code, "MISSING_YOUTUBE_CREDENTIALS");

      process.env.YOUTUBE_API_KEY = "test-api-key";
      process.env.YOUTUBE_ACCESS_TOKEN = "test-access-token";
      const invalidUrl = await importUrl("https://example.com/video", true);
      assert.equal(invalidUrl.status, 400);
      assert.equal((await invalidUrl.json()).error.code, "INVALID_YOUTUBE_URL");
      const guarded = await importUrl("https://youtu.be/Fixture0001", false);
      assert.equal(guarded.status, 403);
      assert.equal((await guarded.json()).error.code, "RIGHTS_NOT_CONFIRMED");
      assert.deepEqual(requests, []);
      assert.deepEqual(app.get(StorageService).store.listSources(workspace.id), []);

      const successfulUrl = await importUrl("https://www.youtube.com/watch?v=Fixture0001", true);
      assert.equal(successfulUrl.status, 201);
      const imported = (await successfulUrl.json()) as {
        id: string;
        workspaceId: string;
        sourceId: string;
        contentType: string;
        durationSeconds: number;
      };
      assert.equal(imported.workspaceId, workspace.id);
      assert.ok(imported.sourceId);
      assert.equal(imported.contentType, "text/vtt");
      assert.equal(imported.durationSeconds, 65);
      assert.deepEqual(requests, [
        "/youtube/v3/videos",
        "/youtube/v3/captions",
        "/youtube/v3/captions/caption-1",
      ]);

      const stored = app.get(StorageService).store.getMedia(imported.id);
      assert.ok(stored);
      const transcriber = app.get(ProviderService).createTranscriber(imported.id);
      const segments = await transcriber.transcribe(stored.path, imported.id);
      assert.deepEqual(
        segments.map(({ startSeconds, endSeconds, text }) => [startSeconds, endSeconds, text]),
        [
          [12, 18.5, "Synthetic caption evidence."],
          [59.25, 65, "Close the pilot."],
        ],
      );
      const captionSearch = await fetch(`${baseUrl}/workspaces/${workspace.id}/search?q=close`);
      assert.equal(captionSearch.status, 200);
      const [captionHit] = await captionSearch.json();
      assert.equal(captionHit.sourceId, imported.sourceId);
      assert.equal(captionHit.startSeconds, 59.25);
      assert.equal(
        captionHit.timestampUrl,
        `/media/${imported.id}/file?workspaceId=${workspace.id}&t=59`,
      );

      const importedSources = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources`);
      assert.equal(importedSources.status, 200);
      const importedSourceList = (await importedSources.json()) as Array<{
        id: string;
        workspaceId: string;
        sourceType: string;
      }>;
      const youtubeSource = importedSourceList.find((source) => source.id === imported.sourceId);
      assert.equal(youtubeSource?.workspaceId, workspace.id);
      assert.equal(youtubeSource?.sourceType, "url");
    } finally {
      globalThis.fetch = originalFetch;
      if (originalYouTubeApiKey === undefined) delete process.env.YOUTUBE_API_KEY;
      else process.env.YOUTUBE_API_KEY = originalYouTubeApiKey;
      if (originalYouTubeAccessToken === undefined) delete process.env.YOUTUBE_ACCESS_TOKEN;
      else process.env.YOUTUBE_ACCESS_TOKEN = originalYouTubeAccessToken;
    }

    const sourceResponse = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Launch briefing", sourceType: "text" }),
    });
    assert.equal(sourceResponse.status, 201);
    const source = (await sourceResponse.json()) as { id: string; workspaceId: string };
    assert.equal(source.workspaceId, workspace.id);

    const blankRename = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources/${source.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "   " }),
    });
    assert.equal(blankRename.status, 400);
    const nullRename = await fetch(`${baseUrl}/workspaces/${workspace.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: null }),
    });
    assert.equal(nullRename.status, 400);

    const scratch = (await (
      await fetch(`${baseUrl}/workspaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Scratch" }),
      })
    ).json()) as { id: string };
    const renamed = await fetch(`${baseUrl}/workspaces/${scratch.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Scratch 2" }),
    });
    assert.equal(renamed.status, 200);
    assert.equal(((await renamed.json()) as { name: string }).name, "Scratch 2");
    const removed = await fetch(`${baseUrl}/workspaces/${scratch.id}`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.equal((await fetch(`${baseUrl}/workspaces/${scratch.id}`)).status, 404);

    const textDenied = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Private notes",
        text: "Workspace-only research notes.",
        rightsConfirmed: false,
      }),
    });
    assert.equal(textDenied.status, 400);

    const textResponse = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Private notes",
        text: "Workspace-only research notes.",
        rightsConfirmed: true,
      }),
    });
    assert.equal(textResponse.status, 201);
    const textSource = (await textResponse.json()) as {
      id: string;
      workspaceId: string;
      sourceType: string;
    };
    assert.equal(textSource.workspaceId, workspace.id);
    assert.equal(textSource.sourceType, "text");

    const ragPreview = await fetch(
      `${baseUrl}/workspaces/${workspace.id}/rag/preview?q=${encodeURIComponent("research")}&sourceIds=${textSource.id}`,
    );
    assert.equal(ragPreview.status, 200);
    const ragResults = (await ragPreview.json()) as Array<{
      entityType: string;
      sourceId: string;
      charStart?: number;
      charEnd?: number;
    }>;
    assert.equal(ragResults[0]?.entityType, "document");
    assert.equal(ragResults[0]?.sourceId, textSource.id);
    assert.equal(typeof ragResults[0]?.charStart, "number");
    assert.equal(typeof ragResults[0]?.charEnd, "number");

    const indexingStatus = await fetch(`${baseUrl}/workspaces/${workspace.id}/indexing-status`);
    assert.equal(indexingStatus.status, 200);
    const status = (await indexingStatus.json()) as {
      workspaceId: string;
      documentChunkCount: number;
    };
    assert.equal(status.workspaceId, workspace.id);
    assert.ok(status.documentChunkCount >= 1);

    const pdfDenied = new FormData();
    pdfDenied.set(
      "file",
      new Blob(["%PDF-1.4 synthetic"], { type: "application/pdf" }),
      "notes.pdf",
    );
    pdfDenied.set("rightsConfirmed", "false");
    const pdfDeniedResponse = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources/pdf`, {
      method: "POST",
      body: pdfDenied,
    });
    assert.equal(pdfDeniedResponse.status, 400);

    const sources = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources`);
    assert.equal(sources.status, 200);
    const sourceList = (await sources.json()) as Array<{ id: string }>;
    assert.ok(sourceList.length >= 1);

    const search = await fetch(
      `${baseUrl}/workspaces/${workspace.id}/search?q=${encodeURIComponent("launch")}`,
    );
    assert.equal(search.status, 200);

    const textForm = new FormData();
    textForm.set(
      "file",
      new Blob(["# Launch runbook\n\nUpload text sources locally."], { type: "text/plain" }),
      "runbook.md",
    );
    textForm.set("workspaceId", workspace.id);
    const textUpload = await fetch(`${baseUrl}/media`, { method: "POST", body: textForm });
    assert.equal(textUpload.status, 201);
    const textMedia = (await textUpload.json()) as {
      id: string;
      workspaceId: string;
      sourceId: string;
      originalName: string;
    };
    assert.equal(textMedia.workspaceId, workspace.id);
    assert.equal(textMedia.originalName, "runbook.md");
    assert.ok(textMedia.sourceId);

    const textSearch = await fetch(
      `${baseUrl}/workspaces/${workspace.id}/search?q=${encodeURIComponent("runbook")}`,
    );
    assert.equal(textSearch.status, 200);
    const textSearchResults = (await textSearch.json()) as Array<{
      entityType: string;
      sourceId?: string;
    }>;
    assert.ok(
      textSearchResults.some(
        (result) => result.entityType === "document" && result.sourceId === textMedia.sourceId,
      ),
    );

    const invalidTextForm = new FormData();
    invalidTextForm.set(
      "file",
      new Blob([new Uint8Array([0xc3, 0x28])], { type: "text/plain" }),
      "invalid.txt",
    );
    invalidTextForm.set("workspaceId", workspace.id);
    const invalidTextUpload = await fetch(`${baseUrl}/media`, {
      method: "POST",
      body: invalidTextForm,
    });
    assert.equal(invalidTextUpload.status, 422);
    const invalidTextBody = (await invalidTextUpload.json()) as {
      error: { code: string };
    };
    assert.equal(invalidTextBody.error.code, "UNSUPPORTED_ENCODING");

    const form = new FormData();
    form.set("file", new Blob(["test media"], { type: "video/mp4" }), "sample.mp4");
    form.set("workspaceId", workspace.id);
    const upload = await fetch(`${baseUrl}/media`, { method: "POST", body: form });
    assert.equal(upload.status, 201);
    const media = (await upload.json()) as {
      id: string;
      workspaceId: string;
      sourceId: string;
    };
    assert.ok(media.id);
    assert.equal(media.workspaceId, workspace.id);
    assert.ok(media.sourceId);

    const scopedMedia = await fetch(
      `${baseUrl}/media?workspaceId=${encodeURIComponent(workspace.id)}`,
    );
    assert.equal(scopedMedia.status, 200);
    assert.ok(
      ((await scopedMedia.json()) as Array<{ id: string }>).some((item) => item.id === media.id),
    );

    const externalAck = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mediaId: media.id,
        workspaceId: workspace.id,
        goal: "Summarize",
        provider: "openai-compatible",
      }),
    });
    assert.equal(externalAck.status, 400);
    const externalAckBody = (await externalAck.json()) as {
      error: { code: string };
    };
    assert.equal(externalAckBody.error.code, "EXTERNAL_TRAFFIC_ACK_REQUIRED");

    const acknowledgedExternalJob = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mediaId: media.id,
        workspaceId: workspace.id,
        goal: "Summarize externally",
        provider: "openai-compatible",
        externalTrafficAcknowledged: true,
      }),
    });
    assert.equal(acknowledgedExternalJob.status, 201);
    const externalJob = (await acknowledgedExternalJob.json()) as { id: string };
    const externalCancelled = await fetch(
      `${baseUrl}/jobs/${externalJob.id}/cancel?workspaceId=${encodeURIComponent(workspace.id)}`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    );
    assert.equal(externalCancelled.status, 200);

    const deniedExternalRetry = await fetch(
      `${baseUrl}/jobs/${externalJob.id}/retry?workspaceId=${encodeURIComponent(workspace.id)}`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    );
    assert.equal(deniedExternalRetry.status, 400);
    const deniedRetryBody = (await deniedExternalRetry.json()) as {
      error: { code: string };
    };
    assert.equal(deniedRetryBody.error.code, "EXTERNAL_TRAFFIC_ACK_REQUIRED");

    const acknowledgedExternalRetry = await fetch(
      `${baseUrl}/jobs/${externalJob.id}/retry?workspaceId=${encodeURIComponent(workspace.id)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ externalTrafficAcknowledged: true }),
      },
    );
    assert.equal(acknowledgedExternalRetry.status, 201);

    const secondForm = new FormData();
    secondForm.set("file", new Blob(["second media"], { type: "video/mp4" }), "second.mp4");
    secondForm.set("workspaceId", workspace.id);
    const secondUpload = await fetch(`${baseUrl}/media`, { method: "POST", body: secondForm });
    assert.equal(secondUpload.status, 201);
    const secondMedia = (await secondUpload.json()) as { id: string };
    const mismatchSourceResponse = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Second media source",
        sourceType: "media",
        mediaId: secondMedia.id,
      }),
    });
    assert.equal(mismatchSourceResponse.status, 201);
    const mismatchSource = (await mismatchSourceResponse.json()) as { id: string };

    const mismatchResponse = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceId: workspace.id,
        mediaId: media.id,
        sourceId: mismatchSource.id,
        goal: "Summarize",
        provider: "ollama",
      }),
    });
    assert.equal(mismatchResponse.status, 409);
    const sourceMismatchBody = (await mismatchResponse.json()) as {
      error: { code: string; details?: Record<string, unknown> };
    };
    assert.equal(sourceMismatchBody.error.code, "SOURCE_MEDIA_MISMATCH");
    assert.equal(sourceMismatchBody.error.details?.sourceId, mismatchSource.id);

    const externalResponse = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceId: workspace.id,
        mediaId: media.id,
        goal: "Summarize",
        provider: "openai-compatible",
      }),
    });
    assert.equal(externalResponse.status, 400);
    const externalBody = (await externalResponse.json()) as { error: { message?: string } };
    assert.match(externalBody.error.message ?? "", /requires explicit acknowledgement/i);

    const acknowledgedExternalResponse = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceId: workspace.id,
        mediaId: media.id,
        goal: "Summarize",
        provider: "openai-compatible",
        externalTrafficAcknowledged: true,
      }),
    });
    assert.equal(acknowledgedExternalResponse.status, 201);
    const secondAcknowledgedExternalJob = (await acknowledgedExternalResponse.json()) as {
      id: string;
    };
    const cancelledExternalResponse = await fetch(
      `${baseUrl}/jobs/${secondAcknowledgedExternalJob.id}/cancel?workspaceId=${encodeURIComponent(workspace.id)}`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    );
    assert.equal(cancelledExternalResponse.status, 200);
    const retriedExternalResponse = await fetch(
      `${baseUrl}/jobs/${secondAcknowledgedExternalJob.id}/retry?workspaceId=${encodeURIComponent(workspace.id)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ externalTrafficAcknowledged: true }),
      },
    );
    assert.equal(retriedExternalResponse.status, 201);

    const mismatchMediaForm = new FormData();
    mismatchMediaForm.set("file", new Blob(["other media"], { type: "video/mp4" }), "other.mp4");
    mismatchMediaForm.set("workspaceId", workspace.id);
    const mismatchMediaResponse = await fetch(`${baseUrl}/media`, {
      method: "POST",
      body: mismatchMediaForm,
    });
    assert.equal(mismatchMediaResponse.status, 201);
    const mismatchMedia = (await mismatchMediaResponse.json()) as { id: string };

    const mismatchJob = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mediaId: mismatchMedia.id,
        sourceId: mismatchSource.id,
        workspaceId: workspace.id,
        goal: "Summarize",
        provider: "ollama",
      }),
    });
    assert.equal(mismatchJob.status, 409);
    const mismatchJobBody = (await mismatchJob.json()) as {
      error: { code: string; details?: Record<string, unknown> };
    };
    assert.equal(mismatchJobBody.error.code, "SOURCE_MEDIA_MISMATCH");
    assert.equal(mismatchJobBody.error.details?.sourceMediaId, secondMedia.id);
    assert.equal(mismatchJobBody.error.details?.mediaId, mismatchMedia.id);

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
    const errorBody = (await invalidProvider.json()) as {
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
    const job = (await created.json()) as { id: string };

    const cancelled = await fetch(
      `${baseUrl}/jobs/${job.id}/cancel?workspaceId=${encodeURIComponent(workspace.id)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "User stopped the job" }),
      },
    );
    assert.equal(cancelled.status, 200);
    const cancelledBody = (await cancelled.json()) as { status: string };
    assert.equal(cancelledBody.status, "cancelled");
    const detail = await fetch(
      `${baseUrl}/jobs/${job.id}?workspaceId=${encodeURIComponent(workspace.id)}`,
    );
    const detailBody = (await detail.json()) as { error?: string };
    assert.equal(detailBody.error, "User stopped the job");

    const retried = await fetch(
      `${baseUrl}/jobs/${job.id}/retry?workspaceId=${encodeURIComponent(workspace.id)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
    );
    assert.equal(retried.status, 201);
    const retriedJob = (await retried.json()) as { id: string; status: string };
    assert.ok(retriedJob.id);
    assert.notEqual(retriedJob.id, job.id);
    assert.equal(retriedJob.status, "queued");

    const missing = await fetch(
      `${baseUrl}/jobs/not-found?workspaceId=${encodeURIComponent(workspace.id)}`,
    );
    assert.equal(missing.status, 404);
    const missingBody = (await missing.json()) as { error: { code: string } };
    assert.equal(missingBody.error.code, "NOT_FOUND");

    const artifact = await fetch(
      `${baseUrl}/artifacts/${job.id}?workspaceId=${encodeURIComponent(workspace.id)}`,
    );
    assert.equal(artifact.status, 404);
  } catch (error) {
    console.error("API test assertion failed", error);
    throw error;
  } finally {
    await app.close();
    if (originalOpenAiCompatibleUrl === undefined) delete process.env.OPENAI_COMPATIBLE_URL;
    else process.env.OPENAI_COMPATIBLE_URL = originalOpenAiCompatibleUrl;
    if (originalDataDir === undefined) delete process.env.MEDIA_TRANSFORMER_DATA_DIR;
    else process.env.MEDIA_TRANSFORMER_DATA_DIR = originalDataDir;
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("POST /jobs accepts sourceIds and validates workspace and readiness", async () => {
  const { app, baseUrl, dataDir } = await startApp();
  try {
    app.get(InMemoryJobQueue).setHandler(async () => {});
    const store = app.get(StorageService).store;
    const now = new Date().toISOString();
    const ws = store.createWorkspace({ id: "ws-1", name: "One", createdAt: now, updatedAt: now });
    const other = store.createWorkspace({
      id: "ws-2",
      name: "Two",
      createdAt: now,
      updatedAt: now,
    });
    for (const name of ["s1", "s2", "foreign", "pending"])
      await writeFile(join(dataDir, `${name}.mp4`), "x");
    const make = (id: string, workspaceId: string, status: "ready" | "processing" = "ready") => {
      store.addMedia({
        id: `media-${id}`,
        workspaceId,
        originalName: `${id}.mp4`,
        path: join(dataDir, `${id}.mp4`),
        sha256: id,
        createdAt: now,
      });
      store.createSource({
        id,
        workspaceId,
        name: id,
        sourceType: "media",
        mediaId: `media-${id}`,
        status,
        createdAt: now,
        updatedAt: now,
      });
    };
    make("s1", ws.id);
    make("s2", ws.id);
    make("foreign", other.id);
    make("pending", ws.id, "processing");

    const post = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: ws.id,
          goal: "Summarize",
          provider: "ollama",
          ...body,
        }),
      });

    const created = await post({ sourceIds: ["s1", "s2"] });
    assert.equal(created.status, 201);
    const job = (await created.json()) as {
      sourceId: string;
      sourceIds: string[];
      mediaId: string;
      mediaIds: string[];
    };
    assert.deepEqual(job.sourceIds, ["s1", "s2"]);
    assert.deepEqual(job.mediaIds, ["media-s1", "media-s2"]);
    assert.equal(job.sourceId, "s1");
    assert.equal(job.mediaId, "media-s1");
    assert.deepEqual(store.listJobSourceIds((job as unknown as { id: string }).id), ["s1", "s2"]);

    assert.equal((await post({ sourceIds: ["s1", "foreign"] })).status, 400);
    assert.equal((await post({ sourceIds: ["s1", "pending"] })).status, 409);
    assert.equal((await post({ sourceIds: ["missing"] })).status, 404);

    const legacy = await post({ sourceId: "s2", mediaId: "media-s2" });
    assert.equal(legacy.status, 201);
    assert.deepEqual(((await legacy.json()) as { sourceIds: string[] }).sourceIds, ["s2"]);
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
