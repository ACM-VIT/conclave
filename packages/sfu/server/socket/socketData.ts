import type { DefaultEventsMap, Socket } from "socket.io";
import type { SfuAuthPayload } from "./auth.js";
import type { ConnectionContext } from "./context.js";

type SfuSocketData = {
  user?: SfuAuthPayload;
  connectionContext?: ConnectionContext;
};

export type SfuSocket = Socket<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SfuSocketData>;
