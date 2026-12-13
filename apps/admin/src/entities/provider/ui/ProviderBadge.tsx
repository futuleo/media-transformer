import type { Provider } from "../../../shared/types/contracts";
import { StatusBadge } from "../../../shared/ui/StatusBadge";

export function ProviderBadge({ provider }: { provider: Provider }) {
  return provider.external ? (
    <StatusBadge tone="warning">External</StatusBadge>
  ) : (
    <StatusBadge tone="success">Local</StatusBadge>
  );
}
