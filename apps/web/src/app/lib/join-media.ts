import type { ReservedProducerIds } from "@conclave/meeting-core/join-transports";
import type { Device } from "mediasoup-client";
import type { Producer, RtpCapabilities, Transport } from "mediasoup-client/types";

export type LoadedDevice = { device: Device; routerRtpCapabilities: RtpCapabilities };

export const loadDevice = async (
  DeviceClass: new () => Device,
  routerRtpCapabilities: RtpCapabilities,
): Promise<LoadedDevice> => {
  const device = new DeviceClass();
  await device.load({ routerRtpCapabilities });
  return { device, routerRtpCapabilities };
};

export const isLoadedFor = (
  loaded: LoadedDevice | null,
  routerRtpCapabilities: RtpCapabilities,
): loaded is LoadedDevice =>
  loaded !== null &&
  JSON.stringify(loaded.routerRtpCapabilities) === JSON.stringify(routerRtpCapabilities);

type Publication = {
  reservedIds: Partial<ReservedProducerIds>;
  unconfirmed: Map<string, Promise<unknown>>;
};

const publications = new WeakMap<Transport, Publication>();
const awaitsConfirmation = new WeakSet<object>();

export const reserveProducerIds = (transport: Transport, ids: ReservedProducerIds): void => {
  publications.set(transport, { reservedIds: { ...ids }, unconfirmed: new Map() });
};

export const takeReservedProducerId = (
  transport: Transport,
  kind: "audio" | "video",
  appData: unknown,
): string | undefined => {
  if (typeof appData !== "object" || appData === null || !awaitsConfirmation.has(appData)) return undefined;
  const reservedIds = publications.get(transport)?.reservedIds;
  const id = reservedIds?.[kind];
  delete reservedIds?.[kind];
  return id;
};

export const awaitConfirmation = (
  transport: Transport,
  producerId: string,
  confirmation: Promise<unknown>,
): void => {
  confirmation.catch(() => {});
  publications.get(transport)?.unconfirmed.set(producerId, confirmation);
};

export const produceConfirmed = async (
  transport: Transport,
  options: Parameters<Transport["produce"]>[0],
): Promise<Producer> => {
  const appData = { ...options?.appData };
  awaitsConfirmation.add(appData);
  const producer = await transport.produce({ ...options, appData });
  const unconfirmed = publications.get(transport)?.unconfirmed;
  const confirmation = unconfirmed?.get(producer.id);
  if (!confirmation) return producer;
  unconfirmed?.delete(producer.id);
  try {
    await confirmation;
  } catch (error) {
    producer.close();
    throw error;
  }
  return producer;
};
