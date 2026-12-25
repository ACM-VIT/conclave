"use client";

import { Ban, ImagePlus, LoaderCircle, Video, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, CSSProperties, Dispatch, ReactNode, SetStateAction } from "react";
import { color, font } from "@conclave/ui-tokens";
import type {
  VideoEffectsDebugStats,
  VideoEffectsRuntimeStatus,
} from "../hooks/useVideoEffects";
import {
  prewarmVideoEffectsAssetsDeferred,
  type PrewarmVideoEffectsAssetsOptions,
} from "../lib/video-effects-lazy";
import {
  APPEARANCE_STYLE_FILTERS,
  APPEARANCE_STYLES,
  BACKGROUND_EFFECTS,
  CUSTOM_BACKGROUND_MAX_DATA_URL_CHARS,
  DEFAULT_VIDEO_EFFECTS,
  FACE_FILTERS,
  getVideoEffectPreviewPath,
  type AppearanceStyleId,
  type BackgroundEffectId,
  type FaceFilterId,
  type VideoEffectOption,
  type VideoEffectsState,
} from "../lib/video-effects";
import {
  deleteCustomVideoBackground,
  getCustomVideoBackground,
  listCustomVideoBackgrounds,
  saveCustomVideoBackground,
  touchCustomVideoBackground,
  type CustomVideoBackground,
  type CustomVideoBackgroundSummary,
} from "../lib/video-effects-custom-backgrounds";
import PanelNoticeSlot from "./PanelNoticeSlot";

type EffectsTab = "backgrounds" | "filters" | "appearance";
type ActiveEffectStackItem = {
  key: keyof VideoEffectsState;
  label: string;
  tab: EffectsTab;
  remove: () => void;
};
type PendingEffectSelection = {
  key:
    | "background"
    | "filter"
    | "style"
    | "studioLighting"
    | "studioLook"
    | "framing";
  id: string;
};

interface VideoEffectsPanelProps {
  effects: VideoEffectsState;
  onEffectsChange: Dispatch<SetStateAction<VideoEffectsState>>;
  localStream: MediaStream | null;
  isCameraOff: boolean;
  status: VideoEffectsRuntimeStatus;
  error: string | null;
  debugStats?: VideoEffectsDebugStats | null;
  activeCount: number;
  cameraPermissionBlocked?: boolean;
  cameraActivationBlocked?: boolean;
  onRecenterFraming?: () => void;
  onToggleCamera?: () => void;
  isCameraPreviewActive?: boolean;
  isCameraPreviewStarting?: boolean;
  cameraPreviewError?: string | null;
  onStartCameraPreview?: () => void;
  onStopCameraPreview?: () => void;
  onClose: () => void;
  variant?: "dock" | "dialog";
  initialTab?: EffectsTab;
  showFilters?: boolean;
  deferPreload?: boolean;
}

const TABS: { id: EffectsTab; label: string }[] = [
  { id: "backgrounds", label: "Backgrounds" },
  { id: "filters", label: "Filters" },
  { id: "appearance", label: "Appearance" },
];

const getDebugTrackId = (
  debugStats: VideoEffectsDebugStats | null | undefined,
  key: "outputTrack" | "sourceTrack",
) => {
  const track = debugStats?.[key];
  if (typeof track !== "object" || track === null) return null;
  const id = (track as { id?: unknown }).id;
  return typeof id === "string" ? id : null;
};

const groupOptions = <T extends string>(options: VideoEffectOption<T>[]) => {
  const groups = new Map<string, VideoEffectOption<T>[]>();
  options.forEach((option) => {
    const category = option.category ?? "Styles";
    const current = groups.get(category) ?? [];
    current.push(option);
    groups.set(category, current);
  });
  return Array.from(groups.entries());
};

const CUSTOM_BACKGROUND_MAX_FILE_BYTES = 12 * 1024 * 1024;
const CUSTOM_BACKGROUND_MAX_DIMENSION = 1600;
const CUSTOM_BACKGROUND_OUTPUT_TYPE = "image/jpeg";
const CUSTOM_BACKGROUND_OUTPUT_ATTEMPTS = [
  { maxDimension: CUSTOM_BACKGROUND_MAX_DIMENSION, quality: 0.86 },
  { maxDimension: 1400, quality: 0.82 },
  { maxDimension: 1200, quality: 0.78 },
  { maxDimension: 960, quality: 0.72 },
] as const;
const PANEL_FONT = font.sans;
const ICON_STROKE = 1.75;
const PANEL_TITLE_STYLE = { fontFamily: "'PolySans Bulky Wide', sans-serif" };
const SAMPLE_IMAGE = "/effects/background-thumbnails/coffee-shop.webp";
const BLUR_SAMPLE_STYLES: Partial<Record<BackgroundEffectId, CSSProperties>> = {
  "blur-light": { filter: "blur(1.5px)", transform: "scale(1.06)" },
  "blur-strong": { filter: "blur(5px)", transform: "scale(1.2)" },
};
const SESSION_BACKGROUND_ID = "session-upload";
const TILE_GRID = "grid grid-cols-3 gap-2.5";
const FILTER_GRID = "grid grid-cols-4 gap-2.5";
const ALERT_CLASS =
  "rounded-xl border border-[#F95F4A]/30 bg-[#F95F4A]/[0.14] px-3 py-2 text-[12.5px] leading-snug text-[#fafafa]";
const PREVIEW_CONTROL_CLASS =
  "inline-flex h-[44px] w-[44px] items-center justify-center rounded-full bg-[#232327] text-white transition-colors duration-150 hover:bg-[#2e2e33]";
const PREVIEW_CTA_CLASS =
  "inline-flex h-[40px] items-center gap-2 rounded-xl bg-[#F95F4A] px-4 text-[13.5px] font-medium text-white transition-[filter] duration-150 hover:brightness-[1.05] disabled:cursor-not-allowed disabled:bg-[#232327] disabled:text-[#fafafa]/40";

const PANEL_STYLES = `
.effectspanel-scroll { scrollbar-gutter: stable; scrollbar-width: thin; scrollbar-color: rgba(250,250,250,0.18) transparent; }
.effectspanel-scroll::-webkit-scrollbar { width: 4px; height: 0; }
.effectspanel-scroll::-webkit-scrollbar-track { background: transparent; }
.effectspanel-scroll::-webkit-scrollbar-thumb { background: rgba(250,250,250,0.18); border-radius: 2px; }
.effectspanel-tab[aria-selected="true"] { color: ${color.text}; border-color: ${color.accent}; }
.effectspanel-tab[aria-selected="false"] { color: ${color.textMuted}; border-color: transparent; }
.effectspanel-tab[aria-selected="false"]:hover { color: ${color.text}; }
`;

const loadImageForCustomBackground = (file: File) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image could not be decoded."));
    };
    image.src = url;
  });

const createCustomBackgroundDataUrl = async (file: File) => {
  if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
    throw new Error("Choose a PNG, JPEG, or WebP image.");
  }
  if (file.size > CUSTOM_BACKGROUND_MAX_FILE_BYTES) {
    throw new Error("Choose an image under 12 MB.");
  }

  const bitmap =
    typeof createImageBitmap === "function"
      ? await createImageBitmap(file)
      : null;
  const width = bitmap?.width ?? 0;
  const height = bitmap?.height ?? 0;
  const fallbackImage = bitmap ? null : await loadImageForCustomBackground(file);
  const sourceWidth = bitmap?.width ?? fallbackImage?.naturalWidth ?? 0;
  const sourceHeight = bitmap?.height ?? fallbackImage?.naturalHeight ?? 0;
  const sourceImage = bitmap ?? fallbackImage;
  if (!sourceImage || sourceWidth <= 0 || sourceHeight <= 0) {
    bitmap?.close?.();
    throw new Error("Image dimensions could not be read.");
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    bitmap?.close?.();
    throw new Error("Image processing is unavailable.");
  }
  try {
    for (const attempt of CUSTOM_BACKGROUND_OUTPUT_ATTEMPTS) {
      const scale = Math.min(
        1,
        attempt.maxDimension / Math.max(sourceWidth, sourceHeight),
      );
      const outputWidth = Math.max(1, Math.round(sourceWidth * scale));
      const outputHeight = Math.max(1, Math.round(sourceHeight * scale));
      canvas.width = outputWidth;
      canvas.height = outputHeight;
      ctx.fillStyle = "#111111";
      ctx.fillRect(0, 0, outputWidth, outputHeight);
      ctx.drawImage(
        sourceImage,
        0,
        0,
        sourceWidth || width,
        sourceHeight || height,
        0,
        0,
        outputWidth,
        outputHeight,
      );
      const dataUrl = canvas.toDataURL(
        CUSTOM_BACKGROUND_OUTPUT_TYPE,
        attempt.quality,
      );
      if (dataUrl.length <= CUSTOM_BACKGROUND_MAX_DATA_URL_CHARS) {
        return dataUrl;
      }
    }
  } finally {
    bitmap?.close?.();
  }
  throw new Error("Choose a less detailed image.");
};

function EffectTile({
  label,
  selected = false,
  busy = false,
  shape = "aspect-[4/3]",
  image = null,
  imageStyle,
  caption,
  icon: Icon,
  testId,
  onPrewarm,
  onSelect,
}: {
  label: string;
  selected?: boolean;
  busy?: boolean;
  shape?: string;
  image?: string | null;
  imageStyle?: CSSProperties;
  caption?: string;
  icon: VideoEffectOption<string>["icon"];
  testId?: string;
  onPrewarm?: () => void;
  onSelect: () => void;
}) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const shownImage = image && image !== failedImage ? image : null;
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onSelect}
      onFocus={onPrewarm}
      onPointerEnter={onPrewarm}
      onTouchStart={onPrewarm}
      aria-pressed={selected}
      aria-label={label}
      aria-busy={busy || undefined}
      title={caption ? undefined : label}
      className={`relative block w-full overflow-hidden rounded-xl bg-white/[0.06] outline-2 outline-offset-2 transition-[background-color,filter] duration-150 hover:bg-white/[0.1] hover:brightness-110 focus-visible:outline-[#fafafa]/70 ${shape} ${selected ? "outline-[#F95F4A]" : "outline-transparent"}`}
    >
      {shownImage ? (
        <img
          src={shownImage}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailedImage(shownImage)}
          className="absolute inset-0 h-full w-full object-cover"
          style={imageStyle}
        />
      ) : (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-1 text-[#fafafa]/70">
          <Icon size={18} strokeWidth={ICON_STROKE} />
          <span className="max-w-full truncate text-[12px] font-medium">{caption ?? label}</span>
        </span>
      )}
      {shownImage && caption ? (
        <span className="absolute bottom-1.5 left-1.5 max-w-[calc(100%-0.75rem)] truncate rounded-full bg-black/60 px-2 py-0.5 text-[11.5px] font-medium text-[#fafafa]">
          {caption}
        </span>
      ) : null}
      {busy ? (
        <span className="absolute inset-0 flex items-center justify-center bg-black/45">
          <LoaderCircle size={17} strokeWidth={ICON_STROKE} className="animate-spin text-white" />
        </span>
      ) : null}
    </button>
  );
}

function RemoveImageButton({ name, onRemove }: { name: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      data-testid="custom-background-remove"
      onClick={onRemove}
      aria-label={`Delete ${name}`}
      title="Delete"
      className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-[#fafafa] transition-opacity duration-150 focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
    >
      <X size={13} strokeWidth={2} />
    </button>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  disabled = false,
  busy = false,
  hasAction = false,
  testId,
  onChange,
}: {
  label: string;
  hasAction?: boolean;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  testId?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      role="switch"
      aria-checked={checked}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={disabled ? undefined : () => onChange(!checked)}
      className="flex min-h-[44px] w-full items-center justify-between gap-3 py-2 text-left disabled:cursor-not-allowed disabled:opacity-35"
    >
      <span className={`min-w-0 ${hasAction ? "pr-[84px]" : ""}`}>
        <span className="block text-[13.5px] font-medium text-[#fafafa]">
          {label}
        </span>
        {description ? (
          <span className="mt-0.5 block text-[12.5px] leading-snug text-[#fafafa]/50">
            {description}
          </span>
        ) : null}
      </span>
      <span
        className={`flex h-[24px] w-[40px] shrink-0 items-center rounded-full px-[3px] transition-colors duration-150 ${
          checked ? "bg-[#F95F4A]" : "bg-white/[0.14]"
        }`}
      >
        <span
          className={`flex h-[18px] w-[18px] items-center justify-center rounded-full bg-white text-[#18181b] transition-transform duration-150 ${
            checked ? "translate-x-[16px]" : ""
          }`}
        >
          {busy ? <LoaderCircle size={12} strokeWidth={2.5} className="animate-spin" /> : null}
        </span>
      </span>
    </button>
  );
}

function Section({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-2.5 text-[11.5px] font-semibold text-[#fafafa]/40">{label}</h3>
      {children}
    </section>
  );
}

function VideoEffectsPreview({
  stream,
  isCameraOff,
  hasLiveVideo,
  className,
  children,
  onToggleCamera,
  cameraToggleDisabled = false,
  cameraPreviewDisabled = cameraToggleDisabled,
  isPreviewOnly = false,
  isPreviewStarting = false,
  onStartPreview,
  onStopPreview,
}: {
  stream: MediaStream | null;
  isCameraOff: boolean;
  hasLiveVideo: boolean;
  className: string;
  children: ReactNode;
  onToggleCamera?: () => void;
  cameraToggleDisabled?: boolean;
  cameraPreviewDisabled?: boolean;
  isPreviewOnly?: boolean;
  isPreviewStarting?: boolean;
  onStartPreview?: () => void;
  onStopPreview?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const shouldShowVideo = hasLiveVideo;
  const canTurnOn = Boolean(onStartPreview || onToggleCamera);
  const cameraMessage = cameraPreviewDisabled
    ? "Camera blocked"
    : !isCameraOff
      ? "Camera unavailable"
      : canTurnOn
        ? null
        : "Turn on your camera to see effects";

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream || !shouldShowVideo) {
      if (video?.srcObject) {
        video.srcObject = null;
      }
      return;
    }

    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    video.play().catch(() => {});

    return () => {
      if (video.srcObject === stream) {
        video.srcObject = null;
      }
    };
  }, [shouldShowVideo, stream]);

  return (
    <div className={`relative overflow-hidden bg-[#121214] ${className}`}>
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className={`absolute inset-0 h-full w-full scale-x-[-1] object-cover ${
          shouldShowVideo ? "" : "hidden"
        }`}
      />
      {!shouldShowVideo ? (
        <div className="absolute inset-0 flex flex-col overflow-y-auto [scrollbar-width:none]">
          <div className="min-h-[44px] flex-[1_1_96px] overflow-y-auto overscroll-contain px-3 pt-[12px] [scrollbar-width:thin]">
            {children}
          </div>
          <div className="flex shrink-0 flex-col items-center gap-[10px] px-[12px] py-[8px] text-center">
            {cameraMessage ? (
              <span className="text-[13.5px] text-[#fafafa]/55">{cameraMessage}</span>
            ) : null}
            {onStartPreview ? (
              <>
                <button
                  type="button"
                  data-testid="video-effects-start-preview"
                  onClick={onStartPreview}
                  disabled={cameraPreviewDisabled || isPreviewStarting}
                  aria-busy={isPreviewStarting || undefined}
                  className={PREVIEW_CTA_CLASS}
                >
                  {isPreviewStarting ? (
                    <LoaderCircle
                      size={16}
                      strokeWidth={ICON_STROKE}
                      className="animate-spin"
                    />
                  ) : (
                    <Video size={16} strokeWidth={ICON_STROKE} />
                  )}
                  Preview my camera
                </button>
                <span className="text-[12.5px] leading-snug text-[#fafafa]/50">
                  Your camera stays off for the meeting.
                </span>
              </>
            ) : onToggleCamera ? (
              <button
                type="button"
                onClick={onToggleCamera}
                disabled={cameraToggleDisabled}
                className={PREVIEW_CTA_CLASS}
              >
                <Video size={16} strokeWidth={ICON_STROKE} />
                Turn on camera
              </button>
            ) : null}
          </div>
          <div className="min-h-0 flex-[1_999_96px]" />
        </div>
      ) : null}
      {shouldShowVideo ? (
        <div className="absolute inset-x-3 top-[12px] flex max-h-[calc(100%-80px)] flex-wrap items-start gap-1.5 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
          {isPreviewOnly ? (
            <span
              data-testid="video-effects-preview-only-badge"
              className="inline-flex h-[32px] items-center rounded-full bg-black/55 px-3 text-[12.5px] font-medium text-[#fafafa] backdrop-blur-sm"
            >
              Only visible to you
            </span>
          ) : null}
          {children}
        </div>
      ) : null}
      {shouldShowVideo && isPreviewOnly ? (
        <div className="absolute inset-x-3 bottom-[16px] flex items-center justify-center gap-2">
          {onStopPreview ? (
            <button
              type="button"
              data-testid="video-effects-stop-preview"
              onClick={onStopPreview}
              aria-label="Stop camera preview"
              title="Stop camera preview"
              className={`shrink-0 ${PREVIEW_CONTROL_CLASS}`}
            >
              <Video size={18} />
            </button>
          ) : null}
          {onToggleCamera ? (
            <button
              type="button"
              data-testid="video-effects-turn-on-for-everyone"
              onClick={onToggleCamera}
              disabled={cameraToggleDisabled}
              className="h-[44px] rounded-full bg-[#232327] px-4 text-[13px] font-medium text-white transition-colors duration-150 hover:bg-[#2e2e33] disabled:cursor-not-allowed disabled:text-[#fafafa]/55 disabled:hover:bg-[#232327]"
            >
              {cameraToggleDisabled ? "Disabled by host" : "Turn on for everyone"}
            </button>
          ) : null}
        </div>
      ) : null}
      {shouldShowVideo && !isPreviewOnly && onToggleCamera ? (
        <button
          type="button"
          onClick={onToggleCamera}
          aria-label="Turn off camera"
          title="Turn off camera"
          className={`absolute bottom-[16px] left-1/2 -translate-x-1/2 ${PREVIEW_CONTROL_CLASS}`}
        >
          <Video size={18} />
        </button>
      ) : null}
    </div>
  );
}

export default function VideoEffectsPanel({
  effects,
  onEffectsChange,
  localStream,
  isCameraOff,
  status,
  error,
  debugStats = null,
  activeCount,
  cameraPermissionBlocked = false,
  cameraActivationBlocked = false,
  onRecenterFraming,
  onToggleCamera,
  isCameraPreviewActive = false,
  isCameraPreviewStarting = false,
  cameraPreviewError = null,
  onStartCameraPreview,
  onStopCameraPreview,
  onClose,
  variant = "dock",
  initialTab = "backgrounds",
  showFilters = true,
  deferPreload = false,
}: VideoEffectsPanelProps) {
  const isDialogVariant = variant === "dialog";
  const [activeTab, setActiveTab] = useState<EffectsTab>(initialTab);
  const [customBackgroundError, setCustomBackgroundError] = useState<string | null>(
    null,
  );
  const [customBackgrounds, setCustomBackgrounds] = useState<
    CustomVideoBackgroundSummary[]
  >([]);
  const [pendingEffect, setPendingEffect] =
    useState<PendingEffectSelection | null>(null);
  const customBackgroundInputRef = useRef<HTMLInputElement | null>(null);
  const appearanceStyleControlsVisible = !cameraPermissionBlocked;
  const studioLookControlVisible = !cameraPermissionBlocked;
  const visibleBackgrounds = BACKGROUND_EFFECTS.filter((option) =>
    cameraPermissionBlocked
      ? option.id === "blur-light" || option.id === "blur-strong"
      : option.id !== "custom",
  );
  const [plainBackgrounds, scenes] = [
    visibleBackgrounds.filter((option) => !option.assetPath),
    visibleBackgrounds.filter((option) => option.assetPath),
  ];
  const filterGroups = useMemo(() => groupOptions(FACE_FILTERS), []);
  const availableTabs = useMemo(
    () => (!showFilters ? TABS.filter((tab) => tab.id !== "filters") : TABS),
    [showFilters],
  );
  const backgroundOptionById = useMemo(
    () => new Map(BACKGROUND_EFFECTS.map((option) => [option.id, option])),
    [],
  );
  const filterOptionById = useMemo(
    () => new Map(FACE_FILTERS.map((option) => [option.id, option])),
    [],
  );
  const appearanceOptionById = useMemo(
    () => new Map(APPEARANCE_STYLES.map((option) => [option.id, option])),
    [],
  );
  const hasLiveVideo = Boolean(
    localStream
      ?.getVideoTracks()
      .some((track) => track.readyState === "live" && track.enabled),
  );
  const previewVideoTrack =
    localStream
      ?.getVideoTracks()
      .find((track) => track.readyState === "live" && track.enabled) ?? null;
  const outputTrackId = getDebugTrackId(debugStats, "outputTrack");
  const previewMatchesPublishedOutput =
    debugStats?.outputTrackPublished === true &&
    Boolean(outputTrackId) &&
    previewVideoTrack?.id === outputTrackId;
  const cameraUnavailable = !hasLiveVideo;
  const displayedActiveCount = activeCount;
  const isRuntimePreparingEffects = status === "loading" && activeCount > 0;
  const isOptionBusy = (
    key: PendingEffectSelection["key"],
    id: string,
    selected: boolean,
  ) =>
    hasLiveVideo &&
    selected &&
    (pendingEffect
      ? pendingEffect.key === key && pendingEffect.id === id
      : isRuntimePreparingEffects);
  const prewarmVideoEffectsAssets = useCallback(
    (options: PrewarmVideoEffectsAssetsOptions) => {
      if (deferPreload) return;
      void prewarmVideoEffectsAssetsDeferred(options);
    },
    [deferPreload],
  );

  const applyEffectsChange = (updater: SetStateAction<VideoEffectsState>) => {
    onEffectsChange(updater);
  };

  const markPendingEffect = (key: PendingEffectSelection["key"], id: string) => {
    setPendingEffect({ key, id });
  };

  const backgroundChoiceRef = useRef<{ opening?: string }>({});
  const startBackgroundChoice = useCallback((opening?: string) => {
    const choice = { opening };
    backgroundChoiceRef.current = choice;
    return () => backgroundChoiceRef.current === choice;
  }, []);
  const setBackground = (background: BackgroundEffectId) => {
    startBackgroundChoice();
    if (background !== "none") {
      void prewarmVideoEffectsAssets({
        segmentation: true,
        backgrounds: [background],
        reason: `background:${background}:select`,
      });
      markPendingEffect("background", background);
    } else {
      setPendingEffect(null);
    }
    applyEffectsChange((current) => ({ ...current, background }));
  };

  const refreshCustomBackgrounds = useCallback(() => {
    let cancelled = false;
    void listCustomVideoBackgrounds()
      .then((backgrounds) => {
        if (!cancelled) setCustomBackgrounds(backgrounds);
      })
      .catch(() => {
        if (!cancelled) setCustomBackgrounds([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => refreshCustomBackgrounds(), [refreshCustomBackgrounds]);

  const selectCustomBackgroundUpload = () => {
    if (!cameraPermissionBlocked) {
      void prewarmVideoEffectsAssets({
        segmentation: true,
        reason: "background:custom:upload-picker",
      });
    }
    customBackgroundInputRef.current?.click();
  };

  const selectStoredCustomBackground = async (
    background: CustomVideoBackgroundSummary,
  ) => {
    setCustomBackgroundError(null);
    const isLatestChoice = startBackgroundChoice(background.id);
    const asset =
      (await touchCustomVideoBackground(background.id)) ??
      (await getCustomVideoBackground(background.id));
    if (!isLatestChoice()) return;
    if (!asset) {
      setCustomBackgroundError("Uploaded image is no longer available.");
      refreshCustomBackgrounds();
      return;
    }
    void prewarmVideoEffectsAssets({
      segmentation: true,
      reason: `background:custom:${asset.id}:select`,
    });
    refreshCustomBackgrounds();
    markPendingEffect("background", asset.id);
    applyEffectsChange(
      (current) => ({
        ...current,
        background: "custom",
        customBackgroundId: asset.id,
        customBackgroundDataUrl: asset.dataUrl,
        customBackgroundName: asset.name,
      }),
    );
  };

  const handleCustomBackgroundUpload = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const [file] = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!file) return;
    setCustomBackgroundError(null);
    const isLatestChoice = startBackgroundChoice();
    try {
      const dataUrl = await createCustomBackgroundDataUrl(file);
      let savedBackground: CustomVideoBackground | null = null;
      try {
        savedBackground = await saveCustomVideoBackground({
          name: file.name,
          dataUrl,
          thumbnailDataUrl: dataUrl,
        });
        refreshCustomBackgrounds();
      } catch {
        savedBackground = null;
      }
      if (!isLatestChoice()) return;
      void prewarmVideoEffectsAssets({
        segmentation: true,
        reason: savedBackground?.id
          ? `background:custom:${savedBackground.id}:upload`
          : "background:custom:upload",
      });
      markPendingEffect("background", savedBackground?.id ?? SESSION_BACKGROUND_ID);
      applyEffectsChange(
        (current) => ({
          ...current,
          background: "custom",
          customBackgroundId: savedBackground?.id ?? null,
          customBackgroundDataUrl: savedBackground?.dataUrl ?? dataUrl,
          customBackgroundName: savedBackground?.name ?? file.name,
        }),
      );
    } catch (err) {
      setCustomBackgroundError(
        err instanceof Error ? err.message : "Image upload failed.",
      );
    }
  };

  const removeCustomBackground = (id: string | null) => {
    setCustomBackgroundError(null);
    if (backgroundChoiceRef.current.opening === id) startBackgroundChoice();
    if (id) {
      void deleteCustomVideoBackground(id)
        .then(refreshCustomBackgrounds)
        .catch(() => setCustomBackgroundError("Image could not be removed."));
    }
    if (id !== effects.customBackgroundId) return;
    onEffectsChange((current) => ({
      ...current,
      background: current.background === "custom" ? "none" : current.background,
      customBackgroundId: null,
      customBackgroundDataUrl: null,
      customBackgroundName: null,
    }));
  };

  const setFilter = (filter: FaceFilterId) => {
    if (filter !== "none") {
      void prewarmVideoEffectsAssets({
        faceFilter: filter,
        reason: `filter:${filter}:select`,
      });
      markPendingEffect("filter", filter);
    } else {
      setPendingEffect(null);
    }
    applyEffectsChange((current) => ({ ...current, filter }));
  };

  const setStyle = (style: AppearanceStyleId) => {
    if (style !== "none") {
      markPendingEffect("style", style);
    } else {
      setPendingEffect(null);
    }
    applyEffectsChange((current) => ({ ...current, style }));
  };

  const setToggle =
    (key: "studioLighting" | "studioLook" | "framing") =>
    (checked: boolean) => {
      if (cameraPermissionBlocked && key === "studioLook") return;
      if (key === "framing" && checked) {
        void prewarmVideoEffectsAssets({
          face: true,
          reason: "appearance:framing:select",
        });
      }
      if (checked) {
        markPendingEffect(key, key);
      } else {
        setPendingEffect(null);
      }
      applyEffectsChange((current) => ({ ...current, [key]: checked }));
    };
  const activeEffectStack = useMemo<ActiveEffectStackItem[]>(() => {
    const stack: ActiveEffectStackItem[] = [];
    const backgroundOption = backgroundOptionById.get(effects.background);
    if (backgroundOption && effects.background !== "none") {
      stack.push({
        key: "background",
        label:
          effects.background === "custom"
            ? effects.customBackgroundName || "Uploaded image"
            : backgroundOption.label,
        tab: "backgrounds",
        remove: () => {
          startBackgroundChoice();
          onEffectsChange((current) => ({
            ...current,
            background: DEFAULT_VIDEO_EFFECTS.background,
            customBackgroundId:
              current.background === "custom"
                ? DEFAULT_VIDEO_EFFECTS.customBackgroundId
                : current.customBackgroundId,
            customBackgroundDataUrl:
              current.background === "custom"
                ? DEFAULT_VIDEO_EFFECTS.customBackgroundDataUrl
                : current.customBackgroundDataUrl,
            customBackgroundName:
              current.background === "custom"
                ? DEFAULT_VIDEO_EFFECTS.customBackgroundName
                : current.customBackgroundName,
          }));
        },
      });
    }

    const filterOption = filterOptionById.get(effects.filter);
    if (showFilters && filterOption && effects.filter !== "none") {
      stack.push({
        key: "filter",
        label: filterOption.label,
        tab: "filters",
        remove: () =>
          onEffectsChange((current) => ({
            ...current,
            filter: DEFAULT_VIDEO_EFFECTS.filter,
          })),
      });
    }

    if (effects.studioLighting) {
      stack.push({
        key: "studioLighting",
        label: "Studio lighting",
        tab: "appearance",
        remove: () =>
          onEffectsChange((current) => ({
            ...current,
            studioLighting: DEFAULT_VIDEO_EFFECTS.studioLighting,
          })),
      });
    }
    const appearanceOption = appearanceOptionById.get(effects.style);
    if (
      appearanceStyleControlsVisible &&
      appearanceOption &&
      effects.style !== "none"
    ) {
      stack.push({
        key: "style",
        label: appearanceOption.label,
        tab: "appearance",
        remove: () =>
          onEffectsChange((current) => ({
            ...current,
            style: DEFAULT_VIDEO_EFFECTS.style,
          })),
      });
    }
    if (studioLookControlVisible && effects.studioLook) {
      stack.push({
        key: "studioLook",
        label: "Studio look",
        tab: "appearance",
        remove: () =>
          onEffectsChange((current) => ({
            ...current,
            studioLook: DEFAULT_VIDEO_EFFECTS.studioLook,
          })),
      });
    }
    if (effects.framing) {
      stack.push({
        key: "framing",
        label: "Framing",
        tab: "appearance",
        remove: () =>
          onEffectsChange((current) => ({
            ...current,
            framing: DEFAULT_VIDEO_EFFECTS.framing,
          })),
      });
    }

    return stack;
  }, [
    appearanceOptionById,
    appearanceStyleControlsVisible,
    backgroundOptionById,
    effects,
    filterOptionById,
    onEffectsChange,
    showFilters,
    startBackgroundChoice,
    studioLookControlVisible,
  ]);

  useEffect(() => {
    if (!isDialogVariant) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isDialogVariant, onClose]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!availableTabs.some((tab) => tab.id === activeTab)) {
      setActiveTab("backgrounds");
    }
  }, [activeTab, availableTabs]);

  useEffect(() => {
    if (!pendingEffect) return;
    if (activeCount > 0 && status !== "loading" && status !== "off") {
      const timeoutId = window.setTimeout(() => setPendingEffect(null), 250);
      return () => window.clearTimeout(timeoutId);
    }
    const timeoutId = window.setTimeout(() => setPendingEffect(null), 9000);
    return () => window.clearTimeout(timeoutId);
  }, [activeCount, pendingEffect, status]);

  const prewarmForBackground = useCallback(
    (background: BackgroundEffectId) => {
      if (background === "none") return;
      void prewarmVideoEffectsAssets({
        segmentation: true,
        backgrounds: [background],
        reason: `background:${background}`,
      });
    },
    [prewarmVideoEffectsAssets],
  );

  const prewarmFace = useCallback((reason: string) => {
    void prewarmVideoEffectsAssets({ face: true, reason });
  }, [prewarmVideoEffectsAssets]);

  useEffect(() => {
    void prewarmVideoEffectsAssets({
      segmentation: true,
      face: showFilters,
      faceFilter:
        showFilters && effects.filter !== "none" ? effects.filter : undefined,
      reason: "effects-panel-open",
    });
  }, [effects.filter, prewarmVideoEffectsAssets, showFilters]);

  useEffect(() => {
    if (activeTab === "filters") {
      prewarmFace("effects-panel-filters-tab");
    } else if (activeTab === "appearance" && !cameraPermissionBlocked) {
      prewarmFace("effects-panel-appearance-tab");
    }
  }, [activeTab, cameraPermissionBlocked, prewarmFace]);

  const compactDebugStats = useMemo(() => {
    if (!debugStats) return undefined;
    const stats = {
      needsSegmentation: debugStats.needsSegmentation,
      needsFace: debugStats.needsFace,
      frameSource: debugStats.frameSource,
      schedulerMode: debugStats.schedulerMode,
      outputTrackPublished: debugStats.outputTrackPublished,
      outputMode: debugStats.outputMode,
      renderedFrames: debugStats.renderedFrames,
      taskSegmentationRuns: debugStats.taskSegmentationRuns,
      taskFaceRuns: debugStats.taskFaceRuns,
      closedSegmentationMasks: debugStats.closedSegmentationMasks,
      faceLandmarkCount: debugStats.faceLandmarkCount,
      faceFilterLandmarkCount: debugStats.faceFilterLandmarkCount,
      faceDetection: debugStats.faceDetection,
      faceFilterRender: debugStats.faceFilterRender,
      backgroundRender: debugStats.backgroundRender,
      lowLightRender: debugStats.lowLightRender,
      visualTransition: debugStats.visualTransition,
      effectSwitchLatency: debugStats.effectSwitchLatency,
      autoFrame: debugStats.autoFrame,
      adaptation: debugStats.adaptation,
      intervals: debugStats.intervals,
      temporalMask: debugStats.temporalMask,
      frameMetadata: debugStats.frameMetadata,
      framePipeline: debugStats.framePipeline,
      sourceTrack: debugStats.sourceTrack,
      outputTrack: debugStats.outputTrack,
      effects: debugStats.effects,
      meetVideoPipe: debugStats.meetVideoPipe,
      latestSegmentationMaskAgeMs: debugStats.latestSegmentationMaskAgeMs,
      latestFaceLandmarksAgeMs: debugStats.latestFaceLandmarksAgeMs,
      latestFaceFilterLandmarksAgeMs:
        debugStats.latestFaceFilterLandmarksAgeMs,
      latestOutputFrameVisible: debugStats.latestOutputFrameVisible,
      blackOutputFrameCount: debugStats.blackOutputFrameCount,
      failures: debugStats.failures,
    };
    try {
      return JSON.stringify(stats);
    } catch {
      return undefined;
    }
  }, [debugStats]);

  const panelClassName =
    isDialogVariant
      ? "video-effects-panel-dialog fixed z-[120] flex flex-col overflow-hidden text-[#fafafa]"
      : "safe-area-pt safe-area-pb fixed right-0 top-0 bottom-0 z-40 flex w-full sm:w-[380px] flex-col overflow-hidden border-l border-white/10 text-[#fafafa] animate-panel-in";

  const chipSurface = hasLiveVideo ? "bg-black/55 backdrop-blur-sm" : "bg-white/[0.08]";
  const activeEffects =
    activeEffectStack.length > 0 ? (
      <div
        aria-label="Active visual effects"
        className="flex min-w-0 max-w-full flex-wrap gap-1.5"
        data-video-effects-active-stack="true"
        data-video-effects-active-stack-open="true"
      >
        {activeEffectStack.map((item) => (
          <span
            key={item.key}
            data-video-effects-active-item={item.key}
            className={`inline-flex h-[32px] max-w-44 items-center rounded-full text-[12.5px] font-medium text-[#fafafa] ${chipSurface}`}
          >
            <button
              type="button"
              onClick={() => setActiveTab(item.tab)}
              title={`Edit ${item.label}`}
              className="min-w-0 truncate pl-3 pr-1"
            >
              {item.label}
            </button>
            <button
              type="button"
              onClick={item.remove}
              aria-label={`Remove ${item.label}`}
              title={`Remove ${item.label}`}
              className="flex h-[32px] w-7 shrink-0 items-center justify-center rounded-full pr-1 text-[#fafafa]/55 transition-colors duration-150 hover:text-[#fafafa]"
            >
              <X size={13} strokeWidth={2} />
            </button>
          </span>
        ))}
        {activeEffectStack.length > 1 ? (
          <button
            type="button"
            aria-label="Remove all visual effects"
            onClick={() => {
              startBackgroundChoice();
              onEffectsChange(DEFAULT_VIDEO_EFFECTS);
            }}
            className={`h-[32px] rounded-full px-3 text-[12.5px] font-medium text-[#fafafa]/70 transition-colors duration-150 hover:text-[#fafafa] ${chipSurface}`}
          >
            Clear all
          </button>
        ) : null}
      </div>
    ) : null;

  const panel = (
    <aside
      data-testid="video-effects-panel"
      data-video-effects-variant={variant}
      data-video-effects-status={status}
      data-video-effects-active-count={displayedActiveCount}
      data-video-effects-output-published={
        debugStats?.outputTrackPublished === true ? "true" : "false"
      }
      data-video-effects-frame-source={
        typeof debugStats?.frameSource === "string"
          ? debugStats.frameSource
          : "none"
      }
      data-video-effects-black-output-count={
        typeof debugStats?.blackOutputFrameCount === "number"
          ? debugStats.blackOutputFrameCount
          : 0
      }
      data-video-effects-preview-track-id={previewVideoTrack?.id ?? ""}
      data-video-effects-output-track-id={outputTrackId ?? ""}
      data-video-effects-preview-track-state={
        previewVideoTrack?.readyState ?? "none"
      }
      data-video-effects-preview-matches-output={
        previewMatchesPublishedOutput ? "true" : "false"
      }
      data-video-effects-camera-off={isCameraOff ? "true" : "false"}
      data-video-effects-has-live-video={hasLiveVideo ? "true" : "false"}
      data-video-effects-camera-unavailable={
        cameraUnavailable ? "true" : "false"
      }
      data-video-effects-filters-visible={showFilters ? "true" : "false"}
      data-video-effects-permission-locked={
        cameraPermissionBlocked ? "true" : "false"
      }
      data-video-effects-stats={compactDebugStats}
      className={panelClassName}
      style={{
        backgroundColor: isDialogVariant ? undefined : color.surface,
        color: color.text,
        fontFamily: PANEL_FONT,
      }}
    >
      <style>{PANEL_STYLES}</style>
      {isDialogVariant ? (
        <div
          aria-hidden
          className="video-effects-panel-grabber-wrap sm:hidden"
        >
          <div className="mx-auto mobile-sheet-grabber" />
        </div>
      ) : null}
      <div className={isDialogVariant ? "video-effects-panel-body" : "flex min-h-0 flex-1 flex-col"}>
        <header
          className={`flex shrink-0 items-center justify-between gap-3 px-5 pb-3 ${isDialogVariant ? "pt-2 sm:pt-5" : "pt-4"}`}
        >
          <h2
            className={`truncate leading-tight text-[#fafafa] ${isDialogVariant ? "text-[22px]" : "text-[15px] font-semibold"}`}
            style={isDialogVariant ? PANEL_TITLE_STYLE : undefined}
          >
            Effects
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close backgrounds and effects"
            className="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#fafafa]/55 transition-colors duration-150 hover:bg-white/[0.06] hover:text-[#fafafa]"
          >
            <X size={18} strokeWidth={ICON_STROKE} />
          </button>
        </header>

        <VideoEffectsPreview
          className={
            isDialogVariant
              ? "video-effects-panel-preview mx-5 aspect-video shrink-0 rounded-xl"
              : "mx-5 aspect-video shrink-0 rounded-xl"
          }
          stream={localStream}
          isCameraOff={isCameraOff}
          hasLiveVideo={hasLiveVideo}
          onToggleCamera={onToggleCamera}
          cameraToggleDisabled={cameraPermissionBlocked || cameraActivationBlocked}
          cameraPreviewDisabled={cameraPermissionBlocked}
          isPreviewOnly={isCameraPreviewActive}
          isPreviewStarting={isCameraPreviewStarting}
          onStartPreview={onStartCameraPreview}
          onStopPreview={onStopCameraPreview}
        >
          {activeEffects}
        </VideoEffectsPreview>

        <div className="flex min-h-0 flex-1 flex-col">
          <PanelNoticeSlot />
          <div className="flex shrink-0 flex-col gap-2 px-5 pt-3 empty:hidden">
            {cameraPreviewError ? <div className={ALERT_CLASS}>{cameraPreviewError}</div> : null}
            {error ? <div className={ALERT_CLASS}>{error}</div> : null}
            {customBackgroundError ? <div className={ALERT_CLASS}>{customBackgroundError}</div> : null}
          </div>

          <div className="flex shrink-0 gap-5 border-b border-white/10 px-5" role="tablist">
            {availableTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                aria-controls={`video-effects-tabpanel-${tab.id}`}
                id={`video-effects-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className="effectspanel-tab -mb-px border-b-2 py-3 text-[13.5px] font-medium transition-colors duration-150"
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div
            key={activeTab}
            id={`video-effects-tabpanel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`video-effects-tab-${activeTab}`}
            className="effectspanel-scroll min-h-0 flex-1 space-y-5 overflow-y-auto p-5"
          >
            {activeTab === "backgrounds" ? (
              <div className={TILE_GRID}>
                {plainBackgrounds.map((option) => (
                  <EffectTile
                    key={option.id}
                    label={option.ariaLabel ?? option.label}
                    caption={option.id === "none" ? "None" : option.label}
                    icon={option.id === "none" ? Ban : option.icon}
                    image={BLUR_SAMPLE_STYLES[option.id] ? SAMPLE_IMAGE : null}
                    imageStyle={BLUR_SAMPLE_STYLES[option.id]}
                    selected={effects.background === option.id}
                    busy={isOptionBusy("background", option.id, effects.background === option.id)}
                    testId={`video-effects-background-${option.id}`}
                    onPrewarm={() => prewarmForBackground(option.id)}
                    onSelect={() => setBackground(option.id)}
                  />
                ))}
                {cameraPermissionBlocked ? null : (
                  <>
                    <input
                      ref={customBackgroundInputRef}
                      data-testid="custom-background-input"
                      className="hidden"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleCustomBackgroundUpload}
                    />
                    <EffectTile
                      label="Upload a background image"
                      caption="Upload"
                      icon={ImagePlus}
                      testId="custom-background-tile"
                      onSelect={selectCustomBackgroundUpload}
                    />
                    {customBackgrounds.map((background) => (
                      <div key={background.id} className="group relative">
                        <EffectTile
                          label={`Use ${background.name}`}
                          icon={ImagePlus}
                          image={background.thumbnailDataUrl}
                          selected={
                            effects.background === "custom" && effects.customBackgroundId === background.id
                          }
                          busy={isOptionBusy(
                            "background",
                            background.id,
                            effects.background === "custom" && effects.customBackgroundId === background.id,
                          )}
                          testId="custom-background-saved-tile"
                          onSelect={() => void selectStoredCustomBackground(background)}
                        />
                        <RemoveImageButton
                          name={background.name}
                          onRemove={() => removeCustomBackground(background.id)}
                        />
                      </div>
                    ))}
                    {effects.customBackgroundDataUrl && !effects.customBackgroundId ? (
                      <div className="group relative">
                        <EffectTile
                          label="Use uploaded background"
                          icon={ImagePlus}
                          image={effects.customBackgroundDataUrl}
                          selected={effects.background === "custom"}
                          busy={isOptionBusy("background", SESSION_BACKGROUND_ID, effects.background === "custom")}
                          testId="custom-background-session-tile"
                          onSelect={() => {
                            void prewarmVideoEffectsAssets({
                              segmentation: true,
                              reason: "background:custom:session-select",
                            });
                            startBackgroundChoice();
                            markPendingEffect("background", SESSION_BACKGROUND_ID);
                            applyEffectsChange((current) => ({ ...current, background: "custom" }));
                          }}
                        />
                        <RemoveImageButton
                          name={effects.customBackgroundName || "uploaded image"}
                          onRemove={() => removeCustomBackground(null)}
                        />
                      </div>
                    ) : null}
                  </>
                )}
                {scenes.map((option) => (
                  <EffectTile
                    key={option.id}
                    label={option.ariaLabel ?? option.label}
                    icon={option.icon}
                    image={getVideoEffectPreviewPath(option)}
                    selected={effects.background === option.id}
                    busy={isOptionBusy("background", option.id, effects.background === option.id)}
                    testId={`video-effects-background-${option.id}`}
                    onPrewarm={() => prewarmForBackground(option.id)}
                    onSelect={() => setBackground(option.id)}
                  />
                ))}
              </div>
            ) : null}

            {activeTab === "filters"
              ? filterGroups.map(([label, options]) => (
                  <Section key={label} label={label}>
                    <div className={FILTER_GRID}>
                      {options.map((option) => (
                        <EffectTile
                          key={option.id}
                          shape="aspect-square"
                          label={option.ariaLabel ?? option.label}
                          caption={option.id === "none" ? "None" : undefined}
                          icon={option.id === "none" ? Ban : option.icon}
                          image={getVideoEffectPreviewPath(option)}
                          selected={effects.filter === option.id}
                          busy={isOptionBusy("filter", option.id, effects.filter === option.id)}
                          testId={`video-effects-filter-${option.id}`}
                          onPrewarm={() =>
                            option.id === "none"
                              ? undefined
                              : void prewarmVideoEffectsAssets({
                                  faceFilter: option.id,
                                  reason: `filter:${option.id}:hover`,
                                })
                          }
                          onSelect={() => setFilter(option.id)}
                        />
                      ))}
                    </div>
                  </Section>
                ))
              : null}

            {activeTab === "appearance" ? (
              <>
                <div className="space-y-1">
                  <ToggleRow
                    label="Studio lighting"
                    description="Helps when the light is behind you."
                    checked={effects.studioLighting}
                    testId="video-effects-appearance-studio-lighting"
                    busy={isOptionBusy("studioLighting", "studioLighting", effects.studioLighting)}
                    onChange={setToggle("studioLighting")}
                  />
                  {studioLookControlVisible ? (
                    <ToggleRow
                      label="Studio look"
                      description="Sharpens your features when needed."
                      checked={effects.studioLook}
                      testId="video-effects-appearance-studio-look"
                      busy={isOptionBusy("studioLook", "studioLook", effects.studioLook)}
                      onChange={setToggle("studioLook")}
                    />
                  ) : null}
                  <div className="relative">
                    <ToggleRow
                      label="Framing"
                      description="Keeps you centered."
                      hasAction={Boolean(onRecenterFraming)}
                      checked={effects.framing}
                      testId="video-effects-appearance-framing"
                      busy={isOptionBusy("framing", "framing", effects.framing)}
                      onChange={setToggle("framing")}
                    />
                    {effects.framing && onRecenterFraming ? (
                      <button
                        type="button"
                        data-testid="video-effects-recenter-framing"
                        disabled={cameraUnavailable}
                        onClick={onRecenterFraming}
                        className="absolute right-[52px] top-1/2 h-[32px] -translate-y-1/2 rounded-xl border border-white/10 bg-[#1b1b1e] px-[12px] text-[12.5px] font-medium text-[#fafafa] transition-colors duration-150 hover:bg-[#28282c] disabled:cursor-not-allowed disabled:text-[#fafafa]/40"
                      >
                        Recenter
                      </button>
                    ) : null}
                  </div>
                </div>
                {appearanceStyleControlsVisible ? (
                  <Section label="Styles">
                    <div className={TILE_GRID}>
                      {APPEARANCE_STYLES.map((option) => (
                        <EffectTile
                          key={option.id}
                          label={option.ariaLabel ?? option.label}
                          caption={option.id === "none" ? "None" : option.label}
                          icon={option.id === "none" ? Ban : option.icon}
                          image={option.id === "none" ? null : SAMPLE_IMAGE}
                          imageStyle={{ filter: APPEARANCE_STYLE_FILTERS[option.id] }}
                          selected={effects.style === option.id}
                          busy={isOptionBusy("style", option.id, effects.style === option.id)}
                          testId={`video-effects-appearance-style-${option.id}`}
                          onSelect={() => setStyle(option.id)}
                        />
                      ))}
                    </div>
                  </Section>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      </div>
    </aside>
  );

  if (variant === "dialog") {
    return (
      <>
        <button
          type="button"
          aria-label="Close backgrounds and effects"
          className="video-effects-panel-overlay fixed inset-0 z-[110] cursor-default bg-black/65 backdrop-blur-sm"
          onClick={onClose}
        />
        {panel}
      </>
    );
  }

  return panel;
}
