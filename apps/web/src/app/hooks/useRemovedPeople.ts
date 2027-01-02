"use client";

import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import { z } from "zod";

const accessListsSchema = z.object({
  access: z.object({
    blockedUserKeys: z.array(z.string()),
    names: z.record(z.string(), z.string()),
  }),
});

export interface RemovedPerson {
  userKey: string;
  name: string;
}

const NOBODY: readonly RemovedPerson[] = [];

export function useRemovedPeople(
  socket: Socket | null,
  isHost: boolean,
): readonly RemovedPerson[] {
  const [people, setPeople] = useState(NOBODY);

  useEffect(() => {
    if (!socket || !isHost) return;
    let isCurrent = true;
    const read = () => {
      socket.emit("admin:getAccessLists", (response: unknown) => {
        const access = accessListsSchema.safeParse(response).data?.access;
        if (!isCurrent || !access) return;
        setPeople(
          access.blockedUserKeys.map((userKey) => ({
            userKey,
            name: access.names[userKey] ?? userKey,
          })),
        );
      });
    };
    read();
    socket.on("pendingUsersSnapshot", read);
    return () => {
      isCurrent = false;
      socket.off("pendingUsersSnapshot", read);
    };
  }, [socket, isHost]);

  return isHost ? people : NOBODY;
}
