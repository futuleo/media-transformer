#!/usr -bin/env node
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Command } from "commander";
import {
  OUTPUT_FORMATS,
  SQLiteStore,
  runMediaJob,
  type Job,
  type Media,
  type OutputFormat,
} from "@media-transformer/core";
import { createChatProvider, WhisperCppTranscriber } from "@media-transformer/adapters";

const program = new Command();
const dataDir = resolve(process.cwd(), "data");
const mediaDir = resolve(dataDir, "media");
mkdirSync(mediaDir, { recursive: true });

program.name("media-transformer").description("Local-first media transformation CLI");

program
  .command("run")
  .requiredOption("-f, --file <path>", "Local media file")
  .requiredOption("-g, --goal <text>", "Desired transformation")
  .option("-o, --format <format>", "Output format", "summary")
  .option("-p, --provider <name>", "Chat provider", "ollama")
  .action(async (options) => {
    const format = options.format as OutputFormat;
    if (!OUTPUT_FORMATS.includes(format)) {
      throw new Error(`Unsupported format. Choose: ${OUTPUT_FORMATS.join(", ")}`);
    }
    const sourcePath = resolve(options.file);
    const bytes = readFileSync(sourcePath);
    const mediaId = randomUUID();
    const storedPath = resolve(mediaDir, `${mediaId}-${sourcePath.split("/").pop()}`);
    writeFileSync(storedPath, bytes);

    const store = new SQLiteStore(resolve(dataDir, "media-transformer.db"));
    const now = new Date().toISOString();
    const media: Media = {
      id: mediaId,
      originalName: sourcePath.split("/").pop() ?? "media",
      path: storedPath,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      createdAt: now,
    };
    store.addMedia(media);

    const jobId = randomUUID();
    const job: Job = {
      id: jobId,
      sourceIds: [],
      mediaId,
      status: "queued",
      goal: options.goal,
      outputFormat: format,
      provider: options.provider,
      progress: 0,
      stages: { ingest: { status: "completed" } },
      createdAt: now,
      updatedAt: now,
    };
    store.addJob(job);
    try {
      const output = await runMediaJob(
        store,
        jobId,
        new WhisperCppTranscriber(),
        createChatProvider(options.provider),
      );
      console.log(JSON.stringify(output.contentJson, null, 2));
    } catch (error) {
      store.updateJob(jobId, {
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      store.close();
    }
  });

program
  .command("providers")
  .description("List built-in provider adapters")
  .action(() => console.log(JSON.stringify(["ollama", "openai-compatible"], null, 2)));

program.parseAsync();
