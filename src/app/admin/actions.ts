"use server";

import { revalidatePath } from "next/cache";
import { requireOrganizer } from "@/lib/auth/guards";
import {
  removeOrganizerE2bKey,
  setOrganizerE2bKey,
} from "@/lib/auth/user-role";
import { actionError } from "@/lib/errors";

export type E2bKeyActionState = { error: string } | { ok: true };

export async function saveOrganizerE2bKeyAction(
  _previous: E2bKeyActionState | null,
  formData: FormData,
): Promise<E2bKeyActionState> {
  const organizer = await requireOrganizer();
  const rawKey = String(formData.get("e2bApiKey") ?? "");

  try {
    await setOrganizerE2bKey(organizer.id, rawKey);
    revalidatePath("/admin", "layout");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}

export async function removeOrganizerE2bKeyAction(): Promise<E2bKeyActionState> {
  const organizer = await requireOrganizer();

  try {
    await removeOrganizerE2bKey(organizer.id);
    revalidatePath("/admin", "layout");
    return { ok: true };
  } catch (error) {
    return actionError(error);
  }
}
