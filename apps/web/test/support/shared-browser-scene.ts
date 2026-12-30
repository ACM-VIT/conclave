const HEAD_BYTES = 40;
const RESOURCES_AT = 28;

export const floats = (...values: number[]) => {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  return bytes;
};

export const integer = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};

export const writeScene = ({
  name = "",
  commands = Buffer.alloc(0),
  version = 18,
  width = 1280,
  height = 800,
}: {
  name?: string;
  commands?: Uint8Array;
  version?: number;
  width?: number;
  height?: number;
}): Uint8Array<ArrayBuffer> => {
  const resources = Buffer.from(name);
  const head = Buffer.alloc(HEAD_BYTES);
  head.write("KSC0");
  head.writeUInt32LE(version, 4);
  head.writeUInt32LE(width, 8);
  head.writeUInt32LE(height, 12);
  head.writeUInt32LE(HEAD_BYTES + commands.length, RESOURCES_AT);
  head.writeUInt32LE(height, 36);
  return new Uint8Array(Buffer.concat([head, commands, resources]));
};

export const readScene = (scene: Uint8Array) => {
  const bytes = Buffer.from(scene);
  const resourcesAt = bytes.readUInt32LE(RESOURCES_AT);
  return {
    width: bytes.readUInt32LE(8),
    height: bytes.readUInt32LE(12),
    drawnHeight: bytes.readUInt32LE(36),
    commands: bytes.subarray(HEAD_BYTES, resourcesAt),
    name: bytes.subarray(resourcesAt).toString(),
  };
};

