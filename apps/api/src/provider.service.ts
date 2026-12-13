import { Injectable } from "@nestjs/common";
import { createChatProvider, WhisperCppTranscriber } from "@media-transformer/adapters";
import type { ChatProvider, Transcriber } from "@media-transformer/core";
import type { ProviderDto } from "./dto.js";

@Injectable()
export class ProviderService {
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

  createTranscriber(): Transcriber {
    return new WhisperCppTranscriber();
  }
}
