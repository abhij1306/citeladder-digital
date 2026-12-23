const COVER_SECOND = 1;
const COVER_WAIT_MS = 8_000;
const COVER_MAX_SIDE = 1_920;
const COVER_QUALITY = 0.9;

function once(video: HTMLVideoElement, event: "loadeddata" | "seeked"): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), COVER_WAIT_MS);
    const settle = (ok: boolean) => () => {
      clearTimeout(timer);
      resolve(ok);
    };
    video.addEventListener(event, settle(true), { once: true });
    video.addEventListener("error", settle(false), { once: true });
  });
}

function drawn(video: HTMLVideoElement): Promise<Blob | null> {
  const scale = Math.min(1, COVER_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const context = canvas.getContext("2d");
  if (context === null || canvas.width === 0) return Promise.resolve(null);
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", COVER_QUALITY));
}

export async function videoCover(file: File): Promise<Blob | null> {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  video.muted = true;
  video.preload = "auto";
  try {
    const loaded = once(video, "loadeddata");
    video.src = url;
    if (!(await loaded)) return null;
    const seeked = once(video, "seeked");
    video.currentTime = Number.isFinite(video.duration) ? Math.min(COVER_SECOND, video.duration / 2) : 0;
    return (await seeked) ? await drawn(video) : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
