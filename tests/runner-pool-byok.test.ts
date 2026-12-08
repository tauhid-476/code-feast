import { afterEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import {
  getOrganizerE2bKey,
  hasOrganizerE2bKey,
  removeOrganizerE2bKey,
  setOrganizerE2bKey,
} from "@/lib/auth/user-role";
import { startEvent } from "@/lib/events/clock";
import { runnerPool } from "@/lib/db/schema";
import {
  claimSandbox,
  getReadyCount,
  releaseSandbox,
  replenishPool,
  resolveProviderForEvent,
  teardownEventSandboxes,
} from "@/lib/runner/pool";
import { createE2BSandboxProvider } from "@/lib/runner/sandbox";
import { db, useCleanDatabase } from "./helpers/db";
import { insertEvent, insertUserRole, testUser } from "./helpers/factories";
import { FakeSandboxProvider } from "./helpers/fake-sandbox-provider";

useCleanDatabase();

const originalPlatformE2bKey = process.env.E2B_API_KEY;

afterEach(() => {
  if (originalPlatformE2bKey !== undefined) {
    process.env.E2B_API_KEY = originalPlatformE2bKey;
  } else {
    delete process.env.E2B_API_KEY;
  }
});

const organizer = testUser({ email: "organizer@example.com" });
const participant = testUser({ email: "participant@example.com" });

describe("Mandatory Organizer E2B BYOK and Runner Pool Scoping", () => {
  describe("No platform E2B_API_KEY fallback", () => {
    it("refuses createE2BSandboxProvider without an explicit key even when E2B_API_KEY env is set", async () => {
      process.env.E2B_API_KEY = "e2b_platform_secret_should_not_be_used";

      const provider = createE2BSandboxProvider();
      await expect(provider.create()).rejects.toMatchObject({
        code: "e2b_api_key_required",
        status: 503,
      });
      await expect(provider.connect("sbx-1")).rejects.toMatchObject({
        code: "e2b_api_key_required",
        status: 503,
      });
    });

    it("refuses resolveProviderForEvent when organizer has no E2B key even when E2B_API_KEY env is set", async () => {
      process.env.E2B_API_KEY = "e2b_platform_secret_should_not_be_used";
      await insertUserRole(organizer.id, "organizer", null);
      const event = await insertEvent({
        createdBy: organizer.id,
        code: "NOKEY1",
      });

      await expect(resolveProviderForEvent(event.id)).rejects.toMatchObject({
        code: "e2b_api_key_required",
        status: 503,
      });
      await expect(resolveProviderForEvent(undefined)).rejects.toMatchObject({
        code: "e2b_api_key_required",
        status: 503,
      });
    });

    it("returns a provider once the organizer configures their E2B API key", async () => {
      await insertUserRole(organizer.id, "organizer", "e2b_custom_api_key_12345");
      const event = await insertEvent({
        createdBy: organizer.id,
        code: "KEY001",
      });

      const provider = await resolveProviderForEvent(event.id);
      expect(typeof provider.create).toBe("function");
      expect(typeof provider.connect).toBe("function");
    });
  });

  describe("Organizer E2B key lifecycle & startEvent gate", () => {
    it("blocks startEvent until the organizer sets an E2B API key, and blocks again if removed", async () => {
      await insertUserRole(organizer.id, "organizer", null);
      const event = await insertEvent({
        createdBy: organizer.id,
        code: "GATE01",
      });

      expect(await hasOrganizerE2bKey(organizer.id)).toBe(false);

      await expect(
        startEvent({ id: organizer.id, email: organizer.email }, event.id),
      ).rejects.toMatchObject({
        code: "e2b_api_key_required",
        status: 400,
      });

      await setOrganizerE2bKey(organizer.id, "e2b_organizer_key_999");
      expect(await hasOrganizerE2bKey(organizer.id)).toBe(true);
      expect(await getOrganizerE2bKey(organizer.id)).toBe("e2b_organizer_key_999");

      await removeOrganizerE2bKey(organizer.id);
      expect(await hasOrganizerE2bKey(organizer.id)).toBe(false);

      await expect(
        startEvent({ id: organizer.id, email: organizer.email }, event.id),
      ).rejects.toMatchObject({
        code: "e2b_api_key_required",
        status: 400,
      });

      await setOrganizerE2bKey(organizer.id, "e2b_organizer_key_1000");
      const started = await startEvent(
        { id: organizer.id, email: organizer.email },
        event.id,
      );
      expect(started.changed).toBe(true);
      expect(started.event.status).toBe("live");
    });

    it("validates key format and rejects participants", async () => {
      await insertUserRole(organizer.id, "organizer");
      await insertUserRole(participant.id, "participant");

      await expect(
        setOrganizerE2bKey(organizer.id, "   "),
      ).rejects.toMatchObject({ code: "invalid_e2b_api_key", status: 400 });

      await expect(
        setOrganizerE2bKey(organizer.id, "short"),
      ).rejects.toMatchObject({ code: "invalid_e2b_api_key", status: 400 });

      await expect(
        setOrganizerE2bKey(participant.id, "e2b_valid_looking_key"),
      ).rejects.toMatchObject({ code: "not_organizer", status: 403 });
    });

    it("marks ready sandboxes for the organizer's events dead when key is replaced or removed", async () => {
      await insertUserRole(organizer.id, "organizer", "e2b_first_key_1234");
      const event = await insertEvent({
        createdBy: organizer.id,
        code: "INVAL1",
      });

      const provider = new FakeSandboxProvider();
      await replenishPool({ provider, target: 2, eventId: event.id });
      expect(await getReadyCount(event.id)).toBe(2);

      await setOrganizerE2bKey(organizer.id, "e2b_second_key_5678");
      expect(await getReadyCount(event.id)).toBe(0);

      await replenishPool({ provider, target: 1, eventId: event.id });
      expect(await getReadyCount(event.id)).toBe(1);

      await removeOrganizerE2bKey(organizer.id);
      expect(await getReadyCount(event.id)).toBe(0);
    });
  });

  describe("Scoped replenish and claim", () => {
    it("replenishPool tags rows with eventId", async () => {
      const event = await insertEvent({
        createdBy: organizer.id,
        code: "REP001",
      });

      const provider = new FakeSandboxProvider();
      const created = await replenishPool({
        provider,
        target: 2,
        eventId: event.id,
      });

      expect(created).toBe(2);
      expect(provider.created).toEqual(["sandbox-1", "sandbox-2"]);

      const rows = await db
        .select()
        .from(runnerPool)
        .where(eq(runnerPool.eventId, event.id));

      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.sandboxId)).toEqual(["sandbox-1", "sandbox-2"]);
      expect(rows.every((r) => r.eventId === event.id)).toBe(true);

      expect(await getReadyCount(event.id)).toBe(2);
    });

    it("claimSandbox scopes strictly to the requested eventId", async () => {
      const eventA = await insertEvent({
        createdBy: organizer.id,
        code: "EVTA01",
      });
      const eventB = await insertEvent({
        createdBy: organizer.id,
        code: "EVTB01",
      });

      const provider = new FakeSandboxProvider();

      await replenishPool({ provider, target: 1, eventId: eventA.id });
      await replenishPool({ provider, target: 1, eventId: eventB.id });

      const claimA = await claimSandbox({ provider, eventId: eventA.id });
      expect(claimA.sandboxId).toBe("sandbox-1");

      const claimB = await claimSandbox({ provider, eventId: eventB.id });
      expect(claimB.sandboxId).toBe("sandbox-2");

      await releaseSandbox(claimA);
      await releaseSandbox(claimB);
    });

    it("ignores sandboxes older than 55 minutes", async () => {
      const event = await insertEvent({
        createdBy: organizer.id,
        code: "STALE1",
      });

      await db.execute(sql`
        insert into runner_pool (sandbox_id, event_id, state, created_at)
        values ('sandbox-stale', ${event.id}::uuid, 'ready', now() - interval '56 minutes')
      `);

      await db.execute(sql`
        insert into runner_pool (sandbox_id, event_id, state, created_at)
        values ('sandbox-fresh', ${event.id}::uuid, 'ready', now() - interval '5 minutes')
      `);

      expect(await getReadyCount(event.id)).toBe(1);

      const provider = new FakeSandboxProvider();
      const claim = await claimSandbox({ provider, eventId: event.id });
      expect(claim.sandboxId).toBe("sandbox-fresh");

      await releaseSandbox(claim);
    });
  });

  describe("teardownEventSandboxes", () => {
    it("kills all active sandboxes for the event and marks rows dead", async () => {
      const event = await insertEvent({
        createdBy: organizer.id,
        code: "TD0001",
      });
      const otherEvent = await insertEvent({
        createdBy: organizer.id,
        code: "TD0002",
      });

      const provider = new FakeSandboxProvider();
      await replenishPool({ provider, target: 2, eventId: event.id });
      await replenishPool({ provider, target: 1, eventId: otherEvent.id });

      expect(await getReadyCount(event.id)).toBe(2);
      expect(await getReadyCount(otherEvent.id)).toBe(1);

      const tornDown = await teardownEventSandboxes(event.id, { provider });
      expect(tornDown).toBe(2);

      expect(provider.killed).toEqual(["sandbox-1", "sandbox-2"]);

      expect(await getReadyCount(event.id)).toBe(0);
      expect(await getReadyCount(otherEvent.id)).toBe(1);

      const eventRows = await db
        .select()
        .from(runnerPool)
        .where(eq(runnerPool.eventId, event.id));
      expect(eventRows.every((r) => r.state === "dead")).toBe(true);

      const otherRows = await db
        .select()
        .from(runnerPool)
        .where(eq(runnerPool.eventId, otherEvent.id));
      expect(otherRows.every((r) => r.state === "ready")).toBe(true);
    });
  });
});
