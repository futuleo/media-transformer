import type { Provider } from "../../../shared/types/contracts";

export const DEFAULT_PROVIDER = "ollama";

export function findProvider(providers: Provider[], name: string): Provider | undefined {
  return providers.find((provider) => provider.name === name);
}

/** Preferred provider: the local default when available, otherwise the first local one. */
export function defaultProviderName(providers: Provider[]): string {
  return (
    providers.find((provider) => provider.name === DEFAULT_PROVIDER && !provider.external)?.name ??
    providers.find((provider) => !provider.external)?.name ??
    providers[0]?.name ??
    DEFAULT_PROVIDER
  );
}

export function providerTrafficNotice(provider: Provider | undefined, name: string): string {
  if (provider?.external) {
    return `${name} will send media-derived text to ${provider.endpointHost ?? "an external endpoint"}.`;
  }
  return `${name} processes locally. Traffic stays on ${provider?.endpointHost ?? "the configured local endpoint"}.`;
}
