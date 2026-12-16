import { Button, Dialog, DialogContent } from "@salesforce/ui";
import { describeApiError } from "../lib/error-message";

/** Failure of an action, in a Force popup with what to do. `error` null = closed. */
export function ActionErrorPopup({ error, title, onClose }: { error: unknown; title: string; onClose: () => void }) {
  if (error === null || error === undefined) return null;
  const failure = describeApiError(error, title);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent title={failure.title} footer={<Button variant="primary" onClick={onClose}>Entendi</Button>}>
        <p className="m-0 text-base text-fg">{failure.description}</p>
      </DialogContent>
    </Dialog>
  );
}
