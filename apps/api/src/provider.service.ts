import { Injectable } from "@nestjs/common";
import {
  CaptionVttTranscriber,
  createChatProvider,
  WhisperCppTranscriber,
} from "@media-transformer/adapters";
import type { ChatProvider, Transcriber } from "@media-transformer/core";
import type { ProviderDto } from "./dto.js";
import { StorageService } from "./storage.service.js";

@Injectable()
export class ProviderService {
  constructor(private readonly storage: StorageService) {}

  readonly providers: ProviderDto[] = [
    {
      name: "ollama",
      local: this.isLocalEndpoint(process.env.OLLAMA_URL ?? "http://127.0.0.1:11434"),
      external: !this.isLocalEndpoint(process.env.OLLAMA_URL ?? "http://127.0.0.1:11434"),
      endpointHost: this.endpointHost(process.env.OLLAMA_URL ?? "http://127.0.0.1:11434"),
    },
    {
      name: "openai-compatible",
      local: this.isLocalEndpoint(process.env.OPENAI_COMPATIBLE_URL ?? "http://127.0.0.1:1234/v1"),
      external: !this.isLocalEndpoint(
        process.env.OPENAI_COMPATIBLE_URL ?? "http://127.0.0.1:1234/v1",
      ),
      endpointHost: this.endpointHost(
        process.env.OPENAI_COMPATIBLE_URL ?? "http://127.0.0.1:1234/v1",
      ),
    },
  ];

  private endpointHost(url: string): string {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  }

  private isLocalEndpoint(url: string): boolean {
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
      return (
        host === "localhost" ||
        host.startsWith("127.") ||
        host === "::1" ||
        host.endsWith(".localhost")
      );
    } catch {
      return false;
    }
  }

  list(): ProviderDto[] {
    return this.providers;
  }

  validate(name: string): void {
    if (!this.providers.some((provider) => provider.name === name)) {
      throw new Error(`Unknown provider: ${name}`);
    }
  }

  createProvider(name: string): ChatProvider {
    this.validate(name);
    return createChatProvider(name);
  }

  createTranscriber(mediaId?: string): Transcriber {
    if (mediaId) {
      const media = this.storage.store.getMedia(mediaId);
      if (media?.contentType === "text/vtt") {
        return new CaptionVttTranscriber();
      }
    }
    return new WhisperCppTranscriber();
  }
}
