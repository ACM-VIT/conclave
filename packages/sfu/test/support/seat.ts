import { seatIdOf, userKeyShownIn } from "../../server/identity.js";

export const seatOfAccount = (
  email: string,
  sessionId: string,
  scope: { clientId?: string; roomId: string },
): string =>
  seatIdOf(
    userKeyShownIn({ clientId: scope.clientId ?? "conclave", roomId: scope.roomId }, email),
    sessionId,
  );
