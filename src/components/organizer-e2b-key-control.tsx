"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, KeyRound, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  removeOrganizerE2bKeyAction,
  saveOrganizerE2bKeyAction,
} from "@/app/admin/actions";
import { E2BApiKeyGuide } from "@/components/e2b-api-key-guide";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { chipVariants } from "@/components/ui/chip";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type E2bKeyContextValue = {
  hasE2bKey: boolean;
  openDialog: () => void;
};

const E2bKeyContext = React.createContext<E2bKeyContextValue | null>(null);

function useE2bKeyContext(): E2bKeyContextValue {
  const value = React.useContext(E2bKeyContext);
  if (!value) {
    throw new Error(
      "Organizer E2B key components must be used inside OrganizerE2bKeyProvider.",
    );
  }
  return value;
}

export function OrganizerE2bKeyProvider({
  hasE2bKey,
  children,
}: {
  hasE2bKey: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const formRef = React.useRef<HTMLFormElement>(null);

  const openDialog = React.useCallback(() => {
    setError(null);
    setOpen(true);
  }, []);

  function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    setError(null);

    startTransition(async () => {
      const result = await saveOrganizerE2bKeyAction(null, formData);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      formRef.current?.reset();
      setOpen(false);
      toast.success("E2B API key saved");
      router.refresh();
    });
  }

  function handleRemove() {
    setError(null);
    startTransition(async () => {
      const result = await removeOrganizerE2bKeyAction();
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setOpen(false);
      toast.info("E2B API key removed");
      router.refresh();
    });
  }

  return (
    <E2bKeyContext.Provider value={{ hasE2bKey, openDialog }}>
      {children}

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        busy={pending}
        title="E2B API key"
        description={
          hasE2bKey
            ? "Your E2B API key is active for all sandboxes in your events."
            : "Every organizer must provide their own E2B API key to run code and start events."
        }
        className="max-h-[85vh] overflow-y-auto sm:max-w-xl"
      >
        <div className="mt-5 flex flex-col gap-4">
          {hasE2bKey ? (
            <Alert tone="success" title="API key configured">
              Sandboxes for your events will use your saved E2B API key. You can
              replace or remove it below.
            </Alert>
          ) : (
            <Alert tone="danger" title="API key not set">
              You cannot start an event or run code until you add an E2B API
              key.
            </Alert>
          )}

          <form ref={formRef} onSubmit={handleSave} className="flex flex-col gap-4">
            <Field
              label={hasE2bKey ? "Replace E2B API key" : "E2B API key"}
              hint="Stored server-side only and never sent back to the browser."
            >
              <Input
                name="e2bApiKey"
                type="password"
                placeholder="e2b_..."
                autoComplete="off"
                required
              />
            </Field>

            {!hasE2bKey ? <E2BApiKeyGuide /> : null}

            {error ? <Alert tone="danger">{error}</Alert> : null}

            <DialogActions className="mt-0 flex-wrap justify-between gap-2 pt-2">
              <div>
                {hasE2bKey ? (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={handleRemove}
                    disabled={pending}
                  >
                    <Trash2 />
                    Remove key
                  </Button>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setOpen(false)}
                  disabled={pending}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  <KeyRound />
                  {pending
                    ? "Saving..."
                    : hasE2bKey
                      ? "Update key"
                      : "Save API key"}
                </Button>
              </div>
            </DialogActions>
          </form>
        </div>
      </Dialog>
    </E2bKeyContext.Provider>
  );
}

export function OrganizerE2bKeyBadge() {
  const { hasE2bKey, openDialog } = useE2bKeyContext();

  return (
    <button
      type="button"
      onClick={openDialog}
      className={cn(
        chipVariants({ tone: hasE2bKey ? "success" : "danger" }),
        "cursor-pointer px-2.5 py-1 text-xs font-medium transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
      )}
      aria-label={
        hasE2bKey
          ? "E2B API key configured. Manage key."
          : "E2B API key not set. Configure key."
      }
    >
      {hasE2bKey ? (
        <>
          <CheckCircle2 className="size-3.5" aria-hidden="true" />
          <span>E2B key set</span>
        </>
      ) : (
        <>
          <AlertTriangle className="size-3.5" aria-hidden="true" />
          <span>E2B key missing</span>
        </>
      )}
    </button>
  );
}

export function OrganizerE2bKeyBanner() {
  const { hasE2bKey, openDialog } = useE2bKeyContext();

  if (hasE2bKey) return null;

  return (
    <div className="mb-6 flex flex-col gap-4">
      <Alert tone="danger" title="E2B API key not set">
        <div className="flex flex-col gap-3">
          <p>
            You must provide your own E2B API key to run code or start an
            event. You can still create drafts and author problems while you set
            it up.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" onClick={openDialog}>
              <KeyRound />
              Add E2B API key
            </Button>
          </div>
          <E2BApiKeyGuide />
        </div>
      </Alert>
    </div>
  );
}
