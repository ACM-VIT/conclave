import type { StageRect } from "./stage-overlay";
import type { StageSize } from "./stage-split";

const INVITE_HEIGHT = 44;
const TILE_INSET = 12;
const NAME_TAG_CLEARANCE = 52;
const PIN_CLEARANCE = 52;
const BESIDE_NAME_TAG_MIN_WIDTH = 920;
const BETWEEN_PINS_MIN_WIDTH = 400;
const CLEAR_OF_AVATAR_MIN_HEIGHT = 280;
const TILE_MIN_HEIGHT = 192;

export function placeSoloInvite(size: StageSize, tile: StageSize): StageRect | null {
  if (tile.height < TILE_MIN_HEIGHT) return null;
  const top = (size.height - tile.height) / 2;
  const place = (sideInset: number, y: number): StageRect => ({
    x: (size.width - tile.width) / 2 + sideInset,
    y: top + y,
    width: tile.width - sideInset * 2,
    height: INVITE_HEIGHT,
  });
  const fromBottom = (inset: number) => tile.height - inset - INVITE_HEIGHT;

  if (tile.width >= BESIDE_NAME_TAG_MIN_WIDTH) return place(TILE_INSET, fromBottom(TILE_INSET));
  if (tile.height >= CLEAR_OF_AVATAR_MIN_HEIGHT) {
    return place(TILE_INSET, fromBottom(NAME_TAG_CLEARANCE));
  }
  return tile.width >= BETWEEN_PINS_MIN_WIDTH ? place(PIN_CLEARANCE, TILE_INSET) : null;
}
