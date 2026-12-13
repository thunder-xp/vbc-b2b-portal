import { z } from "zod";
import { presentationSession, sameOrigin } from "@/src/modules/customer-presentation/session";
import { prepareQuote, saveQuote } from "@/src/modules/customer-presentation/quote";

const line = z.object({ productId: z.guid(), quantity: z.number().int().min(1).max(9999) });
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), selections: z.array(line).min(1).max(50) }),
  z.object({
    action: z.literal("confirm"),
    requestKey: z.string().uuid(),
    name: z.string().trim().min(1).max(200),
    selections: z
      .array(line.extend({ unit: z.number().positive() }))
      .min(1)
      .max(50),
  }),
]);
export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!sameOrigin(request)) return new Response(null, { status: 403, headers });
  const session = await presentationSession();
  if (
    !session?.mode ||
    !session.catalog ||
    !session.proposals ||
    !session.prices ||
    request.headers.get("x-selection-scope") !== session.scope
  )
    return new Response(null, { status: 403, headers });
  const body = input.safeParse(await request.json().catch(() => null));
  if (!body.success || new Set(body.data.selections.map((s) => s.productId)).size !== body.data.selections.length)
    return new Response(null, { status: 400, headers });
  const data = body.data;
  try {
    if (data.action === "preview") return Response.json(await prepareQuote(session, data.selections), { headers });
    await saveQuote(session, data.selections, data.name, data.requestKey);
    return Response.json({ saved: true }, { headers });
  } catch {
    return new Response(null, { status: 409, headers });
  }
}
