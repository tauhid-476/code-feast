import Link from "next/link";
import { hasOrganizerE2bKey } from "@/lib/auth/user-role";
import { requireOrganizer } from "@/lib/auth/guards";
import { ModeToggle } from "@/components/mode-toggle";
import {
  OrganizerE2bKeyBadge,
  OrganizerE2bKeyBanner,
  OrganizerE2bKeyProvider,
} from "@/components/organizer-e2b-key-control";
import { SignOutButton } from "@/components/sign-out-button";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const organizer = await requireOrganizer();
  const hasE2bKey = await hasOrganizerE2bKey(organizer.id);

  return (
    <OrganizerE2bKeyProvider hasE2bKey={hasE2bKey}>
      <div className="flex flex-1 flex-col">
        <header className="border-b border-border bg-card/60">
          <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-4 px-6">
            <Link href="/admin/events" className="flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt="Code Feast"
                className="h-7 w-auto max-w-[120px] rounded object-contain"
              />
              <span className="label">Organizer</span>
            </Link>
            <Separator orientation="vertical" className="h-4" />
            <nav className="flex items-center gap-1">
              <Button variant="ghost" size="sm" asChild>
                <Link href="/admin/events">Events</Link>
              </Button>
            </nav>
            <div className="ml-auto flex items-center gap-3">
              <OrganizerE2bKeyBadge />
              <span className="hidden text-xs text-muted-foreground sm:inline">
                {organizer.email}
              </span>
              <ModeToggle />
              <SignOutButton />
            </div>
          </div>
        </header>
        <div className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
          <OrganizerE2bKeyBanner />
          {children}
        </div>
      </div>
    </OrganizerE2bKeyProvider>
  );
}
