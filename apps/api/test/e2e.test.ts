import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../dist/app.module.js";
import { InMemoryJobQueue } from "../dist/job.queue.js";
import { StorageService } from "../dist/storage.service.js";
import { StructuredErrorsFilter } from "../dist/structured-errors.filter.js";
import { runMediaJob } from "@media-transformer/core";
import { CaptionVttTranscriber, OllamaProvider } from "@media-transformer/adapters";

async function pollJob(
  baseUrl: string,
  workspaceId: string,
  jobId: string,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(
      `${baseUrl}/jobs/${jobId}?workspaceId=${encodeURIComponent(workspaceId)}`,
    );
    const body = (await response.json()) as Record<string, unknown>;
    if (body.status === "completed" || body.status === "failed") return body;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for E2E job");
}

test("E2E fixture: workspace upload to Ollama-backed timestamped artifact", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "media-transformer-e2e-"));
  const originalDataDir = process.env.MEDIA_TRANSFORMER_DATA_DIR;
  process.env.MEDIA_TRANSFORMER_DATA_DIR = dataDir;
  const app: INestApplication = await NestFactory.create(AppModule, { logger: false });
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
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const workspaceResponse = await fetch(`${baseUrl}/workspaces`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "E2E fixture", description: "Synthetic media pipeline" }),
    });
    assert.equal(workspaceResponse.status, 201);
    const workspace = (await workspaceResponse.json()) as { id: string };

    const deniedSource = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Denied notes",
        text: "Rights have not been confirmed.",
        rightsConfirmed: false,
      }),
    });
    assert.equal(deniedSource.status, 400);

    const allowedSource = await fetch(`${baseUrl}/workspaces/${workspace.id}/sources/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Authorized notes",
        text: "The authorized source contains launch evidence.",
        rightsConfirmed: true,
      }),
    });
    assert.equal(allowedSource.status, 201);
    const scopedSource = (await allowedSource.json()) as { id: string };

    const scopedPreview = await fetch(
      `${baseUrl}/workspaces/${workspace.id}/rag/preview?q=${encodeURIComponent("launch")}&sourceIds=${scopedSource.id}`,
    );
    assert.equal(scopedPreview.status, 200);
    const scopedResults = (await scopedPreview.json()) as Array<{ sourceId?: string }>;
    assert.ok(scopedResults.every((result) => result.sourceId === scopedSource.id));

    const form = new FormData();
    form.set(
      "file",
      new Blob(
        [
          "WEBVTT\n\n",
          "00:12.000 --> 00:18.500\n",
          "Install the test dependency before running the suite.\n",
        ],
        { type: "text/vtt" },
      ),
      "fixture.vtt",
    );
    form.set("workspaceId", workspace.id);
    const upload = await fetch(`${baseUrl}/media`, { method: "POST", body: form });
    assert.equal(upload.status, 201);
    const media = (await upload.json()) as { id: string; sourceId: string };

    const queue = app.get(InMemoryJobQueue);
    const storage = app.get(StorageService);
    queue.setHandler(async (jobId) => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { prompt?: string };
        const evidenceId =
          String(body.prompt ?? "").match(/ev:[A-Za-z0-9:-]+/)?.[0] ?? "ev:fixture";
        return new Response(
          JSON.stringify({
            response: JSON.stringify({
              schemaVersion: "1.0",
              format: "summary",
              title: "Fixture summary",
              summary: {
                statement: "Install the test dependency.",
                citations: [
                  {
                    evidenceId,
                    startSeconds: 12,
                    endSeconds: 18.5,
                  },
                ],
              },
              claims: [
                {
                  statement: "Install the test dependency before running the suite.",
                  citations: [
                    {
                      evidenceId,
                      startSeconds: 12,
                      endSeconds: 18.5,
                    },
                  ],
                },
              ],
              decisions: [],
              openQuestions: [],
              timeline: [],
            }),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as typeof fetch;
      try {
        await runMediaJob(
          storage.store,
          jobId,
          new CaptionVttTranscriber(),
          new OllamaProvider("fixture-model", "http://127.0.0.1:11434"),
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    const jobResponse = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceId: workspace.id,
        sourceId: media.sourceId,
        mediaId: media.id,
        goal: "Summarize the fixture setup instructions",
        outputFormat: "summary",
        provider: "ollama",
      }),
    });
    assert.equal(jobResponse.status, 201);
    const job = (await jobResponse.json()) as { id: string };

    const detail = await pollJob(baseUrl, workspace.id, job.id);
    assert.equal(detail.status, "completed", JSON.stringify(detail));
    assert.equal(detail.error, undefined);
    const artifact = await fetch(
      `${baseUrl}/artifacts/${job.id}?workspaceId=${encodeURIComponent(workspace.id)}`,
    );
    assert.equal(artifact.status, 200);
    const artifactBody = (await artifact.json()) as {
      contentJson: {
        claims: Array<{
          citations: Array<{ evidenceId: string; startSeconds: number; endSeconds: number }>;
        }>;
      };
    };
    assert.equal(artifactBody.contentJson.claims[0].citations[0].startSeconds, 12);
    assert.equal(artifactBody.contentJson.claims[0].citations[0].endSeconds, 18.5);
    assert.match(artifactBody.contentJson.claims[0].citations[0].evidenceId, /^ev:/);

    const evidence = detail.evidence as Array<{
      startSeconds: number;
      endSeconds: number;
      id: string;
    }>;
    assert.equal(evidence.length, 1);
    assert.equal(evidence[0].startSeconds, 12);
    assert.equal(evidence[0].endSeconds, 18.5);
  } finally {
    await app.close();
    if (originalDataDir === undefined) delete process.env.MEDIA_TRANSFORMER_DATA_DIR;
    else process.env.MEDIA_TRANSFORMER_DATA_DIR = originalDataDir;
    await rm(dataDir, { recursive: true, force: true });
  }
});
