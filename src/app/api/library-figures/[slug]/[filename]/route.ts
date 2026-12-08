import { getViewer } from "@/lib/auth/session";
import {
  canReadLibraryFigure,
  readLibraryFigureBytes,
} from "@/lib/problem-library/catalog";

export const dynamic = "force-dynamic";

function notFound(): Response {
  return new Response(null, { status: 404 });
}

/**
 * Streams a bundled Library Problem diagram (ADR-0006). Uses the same read
 * matrix and 404 masking as `/api/figures/[id]`.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string; filename: string }> },
) {
  const { slug, filename } = await params;
  const viewer = await getViewer();
  const actor =
    viewer.kind === "anonymous"
      ? null
      : { id: viewer.user.id, email: viewer.user.email };

  const asset = await canReadLibraryFigure(actor, slug, filename);
  if (!asset) return notFound();

  const buffer = await readLibraryFigureBytes(asset);
  const body = buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": asset.contentType,
      "Content-Length": String(buffer.byteLength),
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
