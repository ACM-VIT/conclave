import { aiConsentRefusal, OWN_VOICE_COMPANIES } from "@conclave/meeting-core/ai-consent";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSfuSessionUser } from "@/lib/sfu-user-auth";
import {
  createVoiceToken,
  ownsVoice,
  verifyVoiceToken,
} from "@/lib/tts-voice";

const bodySchema = z.object({ token: z.string().trim().min(1), agreedCompanies: z.unknown().optional() });

export async function POST(request: Request): Promise<NextResponse> {
  const auth = await requireSfuSessionUser(request);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null)).data;
  const voice = body && (await verifyVoiceToken(body.token).catch(() => null));
  if (!voice) {
    return NextResponse.json({ error: "This voice no longer works. Record it again." }, { status: 400 });
  }
  if (!ownsVoice(auth.user, voice)) {
    return NextResponse.json({ error: "Only its owner can use this voice." }, { status: 403 });
  }
  const refusal = aiConsentRefusal(OWN_VOICE_COMPANIES, body.agreedCompanies);
  if (refusal) return NextResponse.json(refusal, { status: 403 });
  return NextResponse.json({
    token: await createVoiceToken({ ...voice, agreedCompanies: OWN_VOICE_COMPANIES }),
    name: voice.voiceName,
    agreedCompanies: OWN_VOICE_COMPANIES,
  });
}
