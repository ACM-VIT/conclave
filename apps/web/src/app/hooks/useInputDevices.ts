"use client";

import { useCallback, useEffect, useState } from "react";

export type InputDevice = { deviceId: string; label: string };
export type InputDeviceList = InputDevice[] | null;

const listInputs = (
  devices: readonly MediaDeviceInfo[],
  kind: "audioinput" | "videoinput",
  name: string,
  known: InputDeviceList,
): InputDeviceList => {
  const inputs = devices.filter((device) => device.kind === kind);
  const revealed = inputs.filter((device) => device.deviceId);
  if (inputs.length > 0 && revealed.length === 0) return known;
  return revealed.map((device, index) => ({
    deviceId: device.deviceId,
    label: device.label || `${name} ${index + 1}`,
  }));
};

export function useInputDevices() {
  const [microphones, setMicrophones] = useState<InputDeviceList>(null);
  const [cameras, setCameras] = useState<InputDeviceList>(null);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setMicrophones((known) => listInputs(devices, "audioinput", "Microphone", known));
      setCameras((known) => listInputs(devices, "videoinput", "Camera", known));
    } catch {}
  }, []);

  useEffect(() => {
    if (!navigator.mediaDevices?.addEventListener) return;
    const onDeviceChange = () => {
      void refreshDevices();
    };
    navigator.mediaDevices.addEventListener("devicechange", onDeviceChange);
    return () =>
      navigator.mediaDevices.removeEventListener("devicechange", onDeviceChange);
  }, [refreshDevices]);

  return { microphones, cameras, refreshDevices };
}
