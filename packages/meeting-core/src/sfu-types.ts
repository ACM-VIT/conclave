export interface RoomInfo {
  id: string;
  userCount: number;
  viewerIsHere?: boolean;
}

export interface GetRoomsResponse {
  rooms: RoomInfo[];
}

export interface RedirectData {
  userId: string;
  newRoomId: string;
}
