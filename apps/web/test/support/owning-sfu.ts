const roomOf = (input: string): string =>
  decodeURIComponent(new URL(input).pathname.split("/").at(-1) ?? "");

export const owningSfu = (rooms: Record<string, string> = {}) =>
  async (input: string): Promise<Response> =>
    Response.json({
      roomId: rooms[roomOf(input)] ?? roomOf(input),
      registryMode: "local",
      accepting: true,
      draining: false,
      local: true,
      assignment: { instanceId: "sfu", instanceUrl: "http://localhost:3031" },
      rtpCapabilities: { codecs: [] },
    });
