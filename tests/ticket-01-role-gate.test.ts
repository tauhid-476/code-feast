import { describe, expect, it } from "vitest";
import { landingFor, type Viewer } from "@/lib/auth/roles";
import {
  assertOrganizerRole,
  getUserRole,
  setOrganizerE2bKey,
  setUserRole,
} from "@/lib/auth/user-role";
import { createEvent } from "@/lib/events/manage";
import { listOrganizerEvents } from "@/lib/events/queries";
import { joinEventByCode } from "@/lib/participants/join";
import { useCleanDatabase } from "./helpers/db";
import { insertEvent, insertUserRole, testUser } from "./helpers/factories";

useCleanDatabase();

describe("self-serve role selection", () => {
  it("defaults users without a stored role row to participant", async () => {
    const user = testUser();
    await expect(getUserRole(user.id)).resolves.toBe("participant");
  });

  it("allows any account to sign up or sign in as organizer or participant", async () => {
    const user = testUser();

    await expect(setUserRole(user.id, "organizer")).resolves.toBe("organizer");
    await expect(getUserRole(user.id)).resolves.toBe("organizer");
    await expect(assertOrganizerRole(user.id, "create an event")).resolves.toBeUndefined();

    await expect(setUserRole(user.id, "participant")).resolves.toBe("participant");
    await expect(getUserRole(user.id)).resolves.toBe("participant");
    await expect(
      assertOrganizerRole(user.id, "create an event"),
    ).rejects.toMatchObject({ code: "not_organizer", status: 403 });
  });

  it("preserves an organizer's saved E2B API key when switching roles", async () => {
    const user = testUser();
    await setUserRole(user.id, "organizer");
    await setOrganizerE2bKey(user.id, "e2b_preserved_key_123");

    await setUserRole(user.id, "participant");
    await setUserRole(user.id, "organizer");

    const event = await createEvent(
      { id: user.id, email: user.email },
      { title: "Preserved Key Contest", durationMinutes: 60 },
    );
    expect(event.title).toBe("Preserved Key Contest");
  });

  it("blocks a user from joining an event they created even after switching to participant", async () => {
    const user = testUser({ email: "creator@example.com", name: "Creator" });
    await insertUserRole(user.id, "organizer");

    const event = await createEvent(
      { id: user.id, email: user.email },
      { title: "My Own Event", durationMinutes: 60 },
    );

    await setUserRole(user.id, "participant");

    await expect(
      joinEventByCode({
        userId: user.id,
        displayName: user.name,
        email: user.email,
        code: event.code,
      }),
    ).rejects.toMatchObject({ code: "organizer_cannot_join", status: 403 });
  });
});

describe("landing by role", () => {
  const user = { id: "u1", email: "a@example.com", name: "a" };

  it("sends a signed-out visitor to sign-in", () => {
    expect(landingFor({ kind: "anonymous" } as Viewer)).toBe("/sign-in");
  });

  it("sends an organizer to the admin events list", () => {
    expect(landingFor({ kind: "organizer", user })).toBe("/admin/events");
  });

  it("sends a participant to join code entry", () => {
    expect(landingFor({ kind: "participant", user })).toBe("/join");
  });
});

describe("organizer event list", () => {
  it("shows only the organizer's own events, newest first", async () => {
    const mine = "organizer-1";
    const theirs = "organizer-2";

    await insertEvent({ title: "Older", createdBy: mine, code: "OLD111" });
    const newer = await insertEvent({
      title: "Newer",
      createdBy: mine,
      code: "NEW222",
    });
    await insertEvent({ title: "Not mine", createdBy: theirs, code: "THE333" });

    const events = await listOrganizerEvents(mine);

    expect(events.map((event) => event.title)).toEqual(["Newer", "Older"]);
    expect(events[0].id).toBe(newer.id);
    expect(events.some((event) => event.title === "Not mine")).toBe(false);
  });

  it("returns an empty list for an organizer with no events", async () => {
    await expect(listOrganizerEvents("nobody")).resolves.toEqual([]);
  });
});
