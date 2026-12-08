import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { events, runnerPool, userRoles } from "@/lib/db/schema";
import { DomainError } from "@/lib/errors";
import { now } from "@/lib/time";
import { isUserRole, type UserRole } from "./roles";

/**
 * Persists and queries each user's chosen role (`organizer` or `participant`)
 * and each organizer's BYOK E2B API key.
 */

export async function getUserRole(userId: string): Promise<UserRole> {
  const [row] = await getDb()
    .select({ role: userRoles.role })
    .from(userRoles)
    .where(eq(userRoles.userId, userId))
    .limit(1);

  return row && isUserRole(row.role) ? row.role : "participant";
}

export async function setUserRole(
  userId: string,
  role: UserRole,
): Promise<UserRole> {
  if (!isUserRole(role)) {
    throw new DomainError(
      "invalid_role",
      "Choose either Participant or Organizer.",
      400,
    );
  }

  const at = now();
  await getDb()
    .insert(userRoles)
    .values({
      userId,
      role,
      updatedAt: at,
    })
    .onConflictDoUpdate({
      target: userRoles.userId,
      set: {
        role,
        updatedAt: at,
      },
    });

  return role;
}

export async function assertOrganizerRole(
  userId: string,
  action: string,
): Promise<void> {
  if ((await getUserRole(userId)) !== "organizer") {
    throw new DomainError(
      "not_organizer",
      `Only an organizer can ${action}.`,
      403,
    );
  }
}

export async function getOrganizerE2bKey(
  userId: string,
): Promise<string | null> {
  const [row] = await getDb()
    .select({ e2bApiKey: userRoles.e2bApiKey })
    .from(userRoles)
    .where(eq(userRoles.userId, userId))
    .limit(1);

  return row?.e2bApiKey?.trim() || null;
}

export async function hasOrganizerE2bKey(userId: string): Promise<boolean> {
  return Boolean(await getOrganizerE2bKey(userId));
}

function validateE2bApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.length < 8) {
    throw new DomainError(
      "invalid_e2b_api_key",
      "Enter a valid E2B API key.",
      400,
    );
  }
  return trimmed;
}

/**
 * Marks any ready warm sandboxes belonging to this organizer's events as dead
 * so sandboxes created with an old or removed key are never reused.
 */
async function invalidateOrganizerReadySandboxes(
  userId: string,
): Promise<void> {
  const organizerEvents = await getDb()
    .select({ id: events.id })
    .from(events)
    .where(eq(events.createdBy, userId));

  if (organizerEvents.length === 0) return;

  await getDb()
    .update(runnerPool)
    .set({ state: "dead" })
    .where(
      and(
        inArray(
          runnerPool.eventId,
          organizerEvents.map((event) => event.id),
        ),
        eq(runnerPool.state, "ready"),
      ),
    );
}

export async function setOrganizerE2bKey(
  userId: string,
  rawKey: string,
): Promise<void> {
  await assertOrganizerRole(userId, "configure an E2B API key");
  const key = validateE2bApiKey(rawKey);
  const at = now();

  await getDb()
    .insert(userRoles)
    .values({
      userId,
      role: "organizer",
      e2bApiKey: key,
      updatedAt: at,
    })
    .onConflictDoUpdate({
      target: userRoles.userId,
      set: {
        e2bApiKey: key,
        updatedAt: at,
      },
    });

  await invalidateOrganizerReadySandboxes(userId);
}

export async function removeOrganizerE2bKey(userId: string): Promise<void> {
  await assertOrganizerRole(userId, "remove an E2B API key");
  const at = now();

  await getDb()
    .update(userRoles)
    .set({
      e2bApiKey: null,
      updatedAt: at,
    })
    .where(eq(userRoles.userId, userId));

  await invalidateOrganizerReadySandboxes(userId);
}
