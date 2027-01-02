import { postScheduledMeetingAction } from "@/lib/scheduled-meeting-action";

export async function POST(
  request: Request,
  context: RouteContext<"/api/meetings/scheduled/[id]/start">,
) {
  const { id } = await context.params;
  return postScheduledMeetingAction(request, id, "start");
}
