const roomOf = (input: string): string =>
  decodeURIComponent(new URL(input).pathname.split("/").at(-1) ?? "");

export const owningSfu = (rooms: Record<string, string> = {}) =>
  async (input: string): Promise<Response> =>
    Response.json({
      local: true,
      roomId: rooms[roomOf(input)] ?? roomOf(input),
      owner: { instanceUrl: "http://localhost:3031" },
      draining: false,
    });
