import { z } from "zod";
import { USER_ROLES } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";
import { setUserRole } from "@/lib/auth/user-role";
import { isDomainError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  role: z.enum(USER_ROLES),
});

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return Response.json({ error: "Sign in first." }, { status: 401 });
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "Choose either Participant or Organizer." },
      { status: 400 },
    );
  }

  try {
    const role = await setUserRole(user.id, parsed.role);
    return Response.json({ role });
  } catch (error) {
    if (isDomainError(error)) {
      return Response.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error(error);
    return Response.json(
      { error: "Could not save your role. Try again." },
      { status: 500 },
    );
  }
}
