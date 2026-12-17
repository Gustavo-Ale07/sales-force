import { Button, Card, EmptyState } from "@salesforce/ui";
import { RefreshCw } from "lucide-react";

/** A panel block that could not be read: never a zero in its place. */
export function NoData({ title, onRetry, retrying }: { title: string; onRetry: () => void; retrying?: boolean }) {
  return (
    <Card aria-label={title} className="flex min-w-0 flex-col gap-2 p-5">
      <h2 className="m-0 text-[15px] font-semibold">{title}</h2>
      <EmptyState compact title="Sem dados agora" />
      <div className="flex justify-center">
        <Button size="sm" onClick={onRetry} loading={retrying} leftIcon={<RefreshCw size={13} aria-hidden="true" />}>
          Tentar de novo
        </Button>
      </div>
    </Card>
  );
}
