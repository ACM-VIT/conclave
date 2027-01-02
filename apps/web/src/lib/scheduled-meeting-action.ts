import { NextResponse } from "next/server";
import {
  buildScheduledMeetingHeaders,
  fetchFromScheduledMeetingSfu,
  readScheduledMeetingError,
} from "@/lib/scheduled-meetings";
import { requireSfuSessionUser } from "@/lib/sfu-user-auth";

export const postScheduledMeetingAction = async (
  request: Request,
  id: string,
  action: "start" | "cancel",
): Promise<NextResponse> => {
  const authResult = await requireSfuSessionUser(request);
  if (!authResult.ok) {
    return NextResponse.json(
      { error: authResult.error },
      { status: authResult.status },
    );
  }

  try {
    const response = await fetchFromScheduledMeetingSfu(
      `/${encodeURIComponent(id)}/${action}`,
      {
        method: "POST",
        headers: buildScheduledMeetingHeaders(authResult.user, request),
        cache: "no-store",
      },
    );
    if (!response.ok) {
      return NextResponse.json(
        { error: await readScheduledMeetingError(response) },
        { status: response.status },
      );
    }
    const data: unknown = await response.json().catch(() => ({}));
    return NextResponse.json(data, {
      status: response.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to reach scheduled meetings service" },
      { status: 502 },
    );
  }
};
