import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: vi.fn(),
    push: vi.fn(),
  }),
}));

vi.mock("@/app/admin/actions", () => ({
  saveOrganizerE2bKeyAction: vi.fn(),
  removeOrganizerE2bKeyAction: vi.fn(),
}));

vi.mock("@/app/admin/events/actions", () => ({
  createEventAction: vi.fn(),
  updateEventSettingsAction: vi.fn(),
  regenerateCodeAction: vi.fn(),
}));

vi.mock("@/app/admin/events/[id]/live/actions", () => ({
  startEventAction: vi.fn(),
  extendDeadlineAction: vi.fn(),
  endEventAction: vi.fn(),
  reinstateParticipantAction: vi.fn(),
}));

import { CreateEventForm } from "@/components/create-event-form";
import { EventClockControls } from "@/components/event-clock-controls";
import {
  OrganizerE2bKeyBadge,
  OrganizerE2bKeyBanner,
  OrganizerE2bKeyProvider,
} from "@/components/organizer-e2b-key-control";

describe("Organizer E2B API key global UX", () => {
  it("shows missing badge, warning banner, and video player guide when API key is not set", () => {
    const html = renderToStaticMarkup(
      <OrganizerE2bKeyProvider hasE2bKey={false}>
        <OrganizerE2bKeyBadge />
        <OrganizerE2bKeyBanner />
      </OrganizerE2bKeyProvider>,
    );

    expect(html).toContain("E2B key missing");
    expect(html).toContain("E2B API key not set");
    expect(html).toContain("Watch 1-minute video guide");
    expect(html).toContain("e2b.dev/dashboard?tab=keys");
  });

  it("changes badge to configured and hides warning banner and video guide once API key is set", () => {
    const html = renderToStaticMarkup(
      <OrganizerE2bKeyProvider hasE2bKey={true}>
        <OrganizerE2bKeyBadge />
        <OrganizerE2bKeyBanner />
      </OrganizerE2bKeyProvider>,
    );

    expect(html).toContain("E2B key set");
    expect(html).not.toContain("E2B key missing");
    expect(html).not.toContain("E2B API key not set");
    expect(html).not.toContain("Watch 1-minute video guide");
  });

  it("does not render E2B video guide or per-event key field inside CreateEventForm", () => {
    const html = renderToStaticMarkup(<CreateEventForm />);

    expect(html).toContain("Create event");
    expect(html).not.toContain("e2bApiKey");
    expect(html).not.toContain("Watch 1-minute video guide");
  });

  it("disables Start event button when organizer has no E2B key and enables it once set", () => {
    const blockedHtml = renderToStaticMarkup(
      <EventClockControls
        eventId="evt-1"
        status="draft"
        participants={0}
        durationMinutes={90}
        deadlineAt={null}
        hasE2bKey={false}
      />,
    );
    expect(blockedHtml).toContain("Add your E2B API key before starting this event.");
    expect(blockedHtml).toMatch(/<button\b[^>]*\sdisabled(?:=""|\s|>)[^>]*>.*Start event/);

    const readyHtml = renderToStaticMarkup(
      <EventClockControls
        eventId="evt-1"
        status="draft"
        participants={0}
        durationMinutes={90}
        deadlineAt={null}
        hasE2bKey={true}
      />,
    );
    expect(readyHtml).toContain("Nothing is visible to participants until you start.");
    expect(readyHtml).not.toMatch(/<button\b[^>]*\sdisabled(?:=""|\s|>)[^>]*>.*Start event/);
  });
});
