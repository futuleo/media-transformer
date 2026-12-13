import { Injectable } from "@nestjs/common";
import { CaptionVttTranscriber, createChatProvider, WhisperCppTranscriber } from "@media-transformer/adapters";
import type { ChatProvider, Transcriber } from "@media-transformer/core";
import type { ProviderDto } from "./dto.js";
import { StorageService } from "./storage.service.js";

@Injectable()
export class ProviderService {
  constructor(private readonly storage: StorageService) {}

  readonly providers: ProviderDto[] = [
    { name: "ollama", local: true },
    { name: "openai-compatible", local: true },
  ];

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
