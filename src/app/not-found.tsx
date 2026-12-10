import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";

export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      <Card className="w-full max-w-md">
        <CardBody className="flex flex-col items-center gap-3 py-4 text-center">
          <p className="label">404 · Not found</p>
          <h1 className="text-xl font-semibold">Page not found</h1>
          <p className="text-sm text-muted-foreground">
            The page or contest link you opened does not exist.
          </p>
          <Button className="mt-3" asChild>
            <Link href="/">Go to your landing page</Link>
          </Button>
        </CardBody>
      </Card>
    </main>
  );
}
