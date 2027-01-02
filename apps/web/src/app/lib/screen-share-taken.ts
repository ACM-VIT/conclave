import type { PresenterName } from "@conclave/meeting-core/public-name";
import { ServerError } from "./server-error";
import type { MeetError } from "./types";

export class ScreenShareTakenError extends ServerError {
  constructor(
    message: string,
    readonly presenter: PresenterName,
  ) {
    super(message);
    this.name = "ScreenShareTakenError";
  }
}

export const presentingNow = (presenter: PresenterName | null): MeetError => ({
  code: "UNKNOWN",
  message: `${presenter?.displayName ?? "Someone else"} is presenting now`,
  recoverable: true,
  isNotice: true,
});
