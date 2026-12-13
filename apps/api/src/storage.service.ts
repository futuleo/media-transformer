import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { resolve } from "node:path";
import { SQLiteStore } from "@media-transformer/core";

@Injectable()
export class StorageService implements OnModuleDestroy {
  readonly store: SQLiteStore;

  constructor() {
    const dataDir = resolve(process.env.MEDIA_TRANSFORMER_DATA_DIR ?? "data");
    this.store = new SQLiteStore(resolve(dataDir, "media-transformer.db"));
  }

  onModuleDestroy(): void {
    this.store.close();
  }
}
