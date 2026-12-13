import { Controller, Get } from "@nestjs/common";
import type { ProviderDto } from "./dto.js";
import { ProviderService } from "./provider.service.js";

@Controller("providers")
export class ProviderController {
  constructor(private readonly providers: ProviderService) {}

  @Get()
  list(): ProviderDto[] {
    return this.providers.list();
  }
}
