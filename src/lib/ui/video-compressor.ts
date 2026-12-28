import { t } from "../i18n";
import { el } from "./dom";

export const MAX_MEDIA_UPLOAD_BYTES = 30 * 1024 * 1024;
// 預留約 10% 容器封裝與碼率波動餘量，確保壓縮成品穩穩落在 30 MB 限制內
const SAFE_TARGET_BYTES = 26.5 * 1024 * 1024;

type CompressPresetId = "auto" | "720p" | "480p";

interface VideoMetadata {
  width: number;
  height: number;
  duration: number;
}

interface CompressPlan {
  width: number;
  height: number;
  fps: number;
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
  estimatedBytes: number;
  mimeType: string;
  extension: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function evenDimension(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

interface RecorderFormat {
  recorderMime: string;
  cleanMime: string;
  extension: string;
}

function pickRecorderFormats(keepAudio: boolean): RecorderFormat[] {
  if (typeof MediaRecorder === "undefined") return [];
  const withAudio: RecorderFormat[] = [
    {
      recorderMime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      cleanMime: "video/mp4",
      extension: "mp4",
    },
    {
      recorderMime: "video/webm;codecs=vp9,opus",
      cleanMime: "video/webm",
      extension: "webm",
    },
    {
      recorderMime: "video/webm;codecs=vp8,opus",
      cleanMime: "video/webm",
      extension: "webm",
    },
    {
      recorderMime: "video/mp4",
      cleanMime: "video/mp4",
      extension: "mp4",
    },
    {
      recorderMime: "video/webm",
      cleanMime: "video/webm",
      extension: "webm",
    },
  ];
  const videoOnly: RecorderFormat[] = [
    {
      recorderMime: "video/mp4;codecs=avc1.42E01E",
      cleanMime: "video/mp4",
      extension: "mp4",
    },
    {
      recorderMime: "video/mp4;codecs=avc1",
      cleanMime: "video/mp4",
      extension: "mp4",
    },
    {
      recorderMime: "video/mp4",
      cleanMime: "video/mp4",
      extension: "mp4",
    },
    {
      recorderMime: "video/webm;codecs=vp9",
      cleanMime: "video/webm",
      extension: "webm",
    },
    {
      recorderMime: "video/webm;codecs=vp8",
      cleanMime: "video/webm",
      extension: "webm",
    },
    {
      recorderMime: "video/webm",
      cleanMime: "video/webm",
      extension: "webm",
    },
  ];
  const candidates = keepAudio ? withAudio : videoOnly;
  const supported: RecorderFormat[] = [];
  for (const item of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(item.recorderMime)) {
        supported.push(item);
      }
    } catch {}
  }
  return supported;
}

function readVideoMetadata(file: File): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    const cleanup = () => {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };
    video.addEventListener(
      "loadedmetadata",
      () => {
        const meta: VideoMetadata = {
          width: video.videoWidth || 1280,
          height: video.videoHeight || 720,
          duration:
            Number.isFinite(video.duration) && video.duration > 0
              ? video.duration
              : 10,
        };
        cleanup();
        resolve(meta);
      },
      { once: true },
    );
    video.addEventListener(
      "error",
      () => {
        cleanup();
        reject(new Error(t("无法解析该视频，请确认文件未损坏。")));
      },
      { once: true },
    );
    video.src = url;
  });
}

function computePlan(
  meta: VideoMetadata,
  originalBytes: number,
  preset: CompressPresetId,
  keepAudio: boolean,
  format: { recorderMime: string; cleanMime: string; extension: string },
): CompressPlan {
  const duration = Math.max(1, meta.duration);
  // 若原檔已小於 30 MB 且使用者主動壓縮，以原體積約 55% 作為合理瘦身目標
  const targetBytes =
    originalBytes > MAX_MEDIA_UPLOAD_BYTES
      ? SAFE_TARGET_BYTES
      : Math.min(
          SAFE_TARGET_BYTES,
          Math.max(1.5 * 1024 * 1024, originalBytes * 0.55),
        );
  const budgetTotalBps = Math.floor((targetBytes * 8) / duration);

  let maxLongEdge = 1920;
  let capVideoBps = 5_000_000;
  let fps = 30;

  if (preset === "720p") {
    maxLongEdge = 1280;
    capVideoBps = 2_400_000;
    fps = 30;
  } else if (preset === "480p") {
    maxLongEdge = 854;
    capVideoBps = 1_100_000;
    fps = 24;
  } else {
    // auto：依目標碼率自動匹配最合適的解析度與幀率，避免低碼率硬壓高解析導致馬賽克
    if (budgetTotalBps < 900_000) {
      maxLongEdge = 854;
      fps = 24;
    } else if (budgetTotalBps < 1_900_000) {
      maxLongEdge = 960;
      fps = 24;
    } else if (budgetTotalBps < 3_600_000) {
      maxLongEdge = 1280;
      fps = 30;
    } else {
      maxLongEdge = 1920;
      fps = 30;
    }
  }

  const audioBitsPerSecond = keepAudio
    ? Math.min(96_000, Math.max(48_000, Math.floor(budgetTotalBps * 0.12)))
    : 0;
  const videoBitsPerSecond = Math.max(
    240_000,
    Math.min(capVideoBps, budgetTotalBps - audioBitsPerSecond),
  );

  const longEdge = Math.max(meta.width, meta.height);
  const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
  const width = evenDimension(meta.width * scale);
  const height = evenDimension(meta.height * scale);
  const estimatedBytes = Math.round(
    ((videoBitsPerSecond + audioBitsPerSecond) * duration) / 8,
  );

  return {
    width,
    height,
    fps,
    videoBitsPerSecond,
    audioBitsPerSecond,
    estimatedBytes,
    mimeType: format.cleanMime,
    extension: format.extension,
  };
}

function replaceExtension(name: string, ext: string): string {
  const base = name.replace(/\.[^.]+$/, "") || "video";
  return `${base}-compressed.${ext}`;
}

async function transcodeVideo(
  file: File,
  plan: CompressPlan,
  recorderMime: string,
  keepAudio: boolean,
  onProgress: (ratio: number, currentSec: number, durationSec: number) => void,
  signal: AbortSignal,
): Promise<File> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = url;
  video.playsInline = true;
  video.preload = "auto";
  video.crossOrigin = "anonymous";
  // 若需保留音訊，不能靜音來源元素；我們不連到 audioCtx.destination，所以壓縮過程完全無聲
  video.muted = !keepAudio;
  video.volume = keepAudio ? 1 : 0;

  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    URL.revokeObjectURL(url);
    throw new Error(t("浏览器不支持画布视频编码。"));
  }

  let audioCtx: AudioContext | null = null;
  let recorder: MediaRecorder | null = null;
  let rafId = 0;
  let vfcId = 0;
  let combinedStream: MediaStream | null = null;

  const cleanup = () => {
    if (rafId) cancelAnimationFrame(rafId);
    if (vfcId && "cancelVideoFrameCallback" in video) {
      try {
        (
          video as HTMLVideoElement & {
            cancelVideoFrameCallback: (id: number) => void;
          }
        ).cancelVideoFrameCallback(vfcId);
      } catch {}
    }
    video.pause();
    video.removeAttribute("src");
    video.load();
    combinedStream?.getTracks().forEach((track) => track.stop());
    if (audioCtx) void audioCtx.close().catch(() => {});
    URL.revokeObjectURL(url);
  };

  try {
    await new Promise<void>((resolve, reject) => {
      if (video.readyState >= 2) {
        resolve();
        return;
      }
      const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
      signal.addEventListener("abort", onAbort, { once: true });
      video.addEventListener(
        "loadeddata",
        () => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        },
        { once: true },
      );
      video.addEventListener(
        "error",
        () => {
          signal.removeEventListener("abort", onAbort);
          reject(new Error(t("视频解码失败，请更换格式后重试。")));
        },
        { once: true },
      );
    });

    if (signal.aborted) throw new DOMException("Aborted", "AbortError");

    const canvasStream = canvas.captureStream(plan.fps);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    if (keepAudio) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as Window & { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          audioCtx = new AudioCtx();
          if (audioCtx.state === "suspended") await audioCtx.resume();
          const source = audioCtx.createMediaElementSource(video);
          const destination = audioCtx.createMediaStreamDestination();
          source.connect(destination);
          tracks.push(...destination.stream.getAudioTracks());
        }
      } catch {
        // 無音軌或瀏覽器限制時自動回退為純畫面編碼，不中斷壓縮
        video.muted = true;
      }
    }

    combinedStream = new MediaStream(tracks);
    const chunks: Blob[] = [];
    const options: MediaRecorderOptions = {
      mimeType: recorderMime,
      videoBitsPerSecond: plan.videoBitsPerSecond,
    };
    if (plan.audioBitsPerSecond > 0) {
      options.audioBitsPerSecond = plan.audioBitsPerSecond;
    }

    recorder = new MediaRecorder(combinedStream, options);
    let recorderError: Error | null = null;
    const done = new Promise<Blob>((resolve, reject) => {
      recorder!.addEventListener("dataavailable", (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      });
      recorder!.addEventListener("error", () => {
        recorderError = new Error(t("视频编码过程中发生错误。"));
        reject(recorderError);
      });
      recorder!.addEventListener("stop", () => {
        if (recorderError) return;
        resolve(new Blob(chunks, { type: plan.mimeType }));
      });
    });
    // 防止在 await done 之前觸發 error 事件造成未捕獲的 Promise 拒絕
    done.catch(() => {});

    const onAbort = () => {
      try {
        if (recorder && recorder.state !== "inactive") recorder.stop();
      } catch {}
    };
    signal.addEventListener("abort", onAbort, { once: true });

    const duration =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : 1;

    const drawFrame = () => {
      if (signal.aborted || video.ended || recorderError) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const ratio = Math.min(0.99, Math.max(0, video.currentTime / duration));
      onProgress(ratio, video.currentTime, duration);
      if ("requestVideoFrameCallback" in video) {
        vfcId = (
          video as HTMLVideoElement & {
            requestVideoFrameCallback: (cb: () => void) => number;
          }
        ).requestVideoFrameCallback(drawFrame);
      } else {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const ended = new Promise<void>((resolve) => {
      video.addEventListener("ended", () => resolve(), { once: true });
    });

    // 先繪製第一幀，避免起始黑屏
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    recorder.start(250);
    await video.play();
    drawFrame();

    await Promise.race([
      ended,
      done.then(() => undefined),
      new Promise<void>((_, reject) => {
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      }),
    ]);

    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (recorderError) throw recorderError;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    onProgress(1, duration, duration);
    if (recorder.state !== "inactive") recorder.stop();

    const blob = await done;
    signal.removeEventListener("abort", onAbort);
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    if (blob.size <= 0) throw new Error(t("视频编码过程中发生错误。"));
    return new File([blob], replaceExtension(file.name, plan.extension), {
      type: plan.mimeType,
      lastModified: Date.now(),
    });
  } finally {
    cleanup();
  }
}

/**
 * 內建瀏覽器硬體加速影片壓縮對話框：
 * 超過 30 MB 自動彈出，或供使用者主動瘦身；壓縮完成直接回傳小於上限的新 File。
 */
export async function openVideoCompressor(file: File): Promise<File | null> {
  const initialFormats = pickRecorderFormats(true);
  if (!initialFormats.length && !pickRecorderFormats(false).length) {
    throw new Error(
      t("当前浏览器不支持内置视频压缩，请先压缩至 30 MB 以内再上传。"),
    );
  }
  const meta = await readVideoMetadata(file);

  return new Promise<File | null>((resolve) => {
    const dialog = el("dialog", "video-compress-dialog");
    dialog.setAttribute("aria-label", t("视频压缩器"));

    const card = el("div", "video-compress-card");

    const head = el("header", "video-compress-head");
    const title = el("h3");
    title.textContent = t("内置视频压缩器");
    const subtitle = el("p");
    subtitle.textContent =
      file.size > MAX_MEDIA_UPLOAD_BYTES
        ? t("该视频超过 30 MB 限制，可直接在本地压缩后再上传。")
        : t("可在本地重新编码缩小体积，加快上传与播放加载。");
    head.append(title, subtitle);

    const info = el("div", "video-compress-info");
    info.innerHTML = [
      `<div><span>${t("文件名")}</span><strong></strong></div>`,
      `<div><span>${t("原始大小")}</span><strong>${formatBytes(file.size)}</strong></div>`,
      `<div><span>${t("分辨率与时长")}</span><strong>${meta.width}×${meta.height} · ${formatDuration(meta.duration)}</strong></div>`,
    ].join("");
    info.querySelector("strong")!.textContent = file.name;

    let preset: CompressPresetId = "auto";
    let keepAudio = true;

    const presetsWrap = el("div", "video-compress-presets");
    const presetButtons: Array<{
      id: CompressPresetId;
      button: HTMLButtonElement;
    }> = [];
    for (const [id, label] of [
      ["auto", t("智能压至 30 MB 内")],
      ["720p", t("720p 均衡")],
      ["480p", t("480p 轻量")],
    ] as const) {
      const btn = el("button", "video-compress-preset");
      btn.type = "button";
      btn.textContent = label;
      btn.classList.toggle("is-active", id === preset);
      presetsWrap.append(btn);
      presetButtons.push({ id, button: btn });
    }

    const audioLabel = el("label", "video-compress-audio");
    const audioCheckbox = el("input");
    audioCheckbox.type = "checkbox";
    audioCheckbox.checked = true;
    const audioSpan = el("span");
    audioSpan.textContent = t("保留原声（关闭可进一步缩小体积）");
    audioLabel.append(audioCheckbox, audioSpan);

    const estimate = el("p", "video-compress-estimate");
    const progressWrap = el("div", "video-compress-progress");
    progressWrap.hidden = true;
    const progressBar = el("div", "video-compress-bar");
    const progressFill = el("span");
    progressBar.append(progressFill);
    const progressText = el("p", "video-compress-progress-text");
    progressWrap.append(progressBar, progressText);

    const status = el("p", "video-compress-status");
    status.hidden = true;

    const footer = el("footer", "video-compress-actions");
    const cancelBtn = el("button", "ghost-btn");
    cancelBtn.type = "button";
    cancelBtn.textContent = t("取消");
    const startBtn = el("button", "primary-btn");
    startBtn.type = "button";
    startBtn.textContent = t("开始压缩并上传");
    footer.append(cancelBtn, startBtn);

    card.append(
      head,
      info,
      presetsWrap,
      audioLabel,
      estimate,
      progressWrap,
      status,
      footer,
    );
    dialog.append(card);
    document.body.append(dialog);

    let currentFormats = pickRecorderFormats(keepAudio);
    let currentPlan = computePlan(
      meta,
      file.size,
      preset,
      keepAudio,
      currentFormats[0] ?? pickRecorderFormats(false)[0]!,
    );
    let controller: AbortController | null = null;
    let settled = false;

    const refreshEstimate = () => {
      currentFormats = pickRecorderFormats(keepAudio);
      const primary = currentFormats[0] ?? pickRecorderFormats(false)[0]!;
      currentPlan = computePlan(meta, file.size, preset, keepAudio, primary);
      for (const item of presetButtons) {
        item.button.classList.toggle("is-active", item.id === preset);
      }
      estimate.textContent = t(
        `预计输出约 ${formatBytes(currentPlan.estimatedBytes)} · ${currentPlan.width}×${currentPlan.height} · ${currentPlan.extension.toUpperCase()}`,
      );
    };
    refreshEstimate();

    const finish = (result: File | null) => {
      if (settled) return;
      settled = true;
      controller?.abort();
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(result);
    };

    for (const item of presetButtons) {
      item.button.addEventListener("click", () => {
        if (controller) return;
        preset = item.id;
        refreshEstimate();
      });
    }

    audioCheckbox.addEventListener("change", () => {
      if (controller) return;
      keepAudio = audioCheckbox.checked;
      refreshEstimate();
    });

    cancelBtn.addEventListener("click", () => finish(null));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(null);
    });

    startBtn.addEventListener("click", async () => {
      if (controller) return;
      controller = new AbortController();
      startBtn.disabled = true;
      audioCheckbox.disabled = true;
      for (const item of presetButtons) item.button.disabled = true;
      status.hidden = true;
      progressWrap.hidden = false;
      progressFill.style.width = "0%";
      progressText.textContent = t("正在初始化硬件编码…");

      try {
        const candidates = currentFormats.length
          ? currentFormats
          : pickRecorderFormats(false);
        let compressed: File | null = null;
        let lastError: unknown = null;
        for (const candidate of candidates) {
          if (controller.signal.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          const planForFormat = computePlan(
            meta,
            file.size,
            preset,
            keepAudio,
            candidate,
          );
          try {
            compressed = await transcodeVideo(
              file,
              planForFormat,
              candidate.recorderMime,
              keepAudio,
              (ratio, currentSec, durationSec) => {
                const pct = Math.round(ratio * 100);
                progressFill.style.width = `${pct}%`;
                progressText.textContent = t(
                  `压缩中 ${pct}% · ${formatDuration(currentSec)} / ${formatDuration(durationSec)}`,
                );
              },
              controller.signal,
            );
            break;
          } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") {
              throw error;
            }
            lastError = error;
          }
        }
        if (!compressed) {
          throw lastError ?? new Error(t("视频压缩失败，请重试。"));
        }

        if (compressed.size > MAX_MEDIA_UPLOAD_BYTES) {
          controller = null;
          startBtn.disabled = false;
          audioCheckbox.disabled = false;
          for (const item of presetButtons) item.button.disabled = false;
          preset = "480p";
          refreshEstimate();
          status.hidden = false;
          status.textContent = t(
            `当前压缩结果为 ${formatBytes(compressed.size)}，仍略超 30 MB，已切换为 480p 轻量档，请再点一次压缩。`,
          );
          return;
        }

        finish(compressed);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          finish(null);
          return;
        }
        controller = null;
        startBtn.disabled = false;
        audioCheckbox.disabled = false;
        for (const item of presetButtons) item.button.disabled = false;
        progressWrap.hidden = true;
        status.hidden = false;
        status.textContent =
          error instanceof Error ? error.message : t("视频压缩失败，请重试。");
      }
    });

    dialog.showModal();
  });
}

/**
 * 批次檢查待上傳檔案：超過上限（免費用戶 30 MB / 認證用戶 100 MB）的影片自動引導開啟內建壓縮器；其餘直接放行。
 */
export async function prepareMediaFilesForUpload(
  files: File[],
  maxBytes = MAX_MEDIA_UPLOAD_BYTES,
): Promise<{ files: File[]; oversizedImage: boolean; cancelled: boolean }> {
  const ready: File[] = [];
  for (const file of files) {
    if (file.size <= maxBytes) {
      ready.push(file);
      continue;
    }
    if (!file.type.startsWith("video/")) {
      return { files: [], oversizedImage: true, cancelled: false };
    }
    const compressed = await openVideoCompressor(file);
    if (!compressed) {
      return { files: [], oversizedImage: false, cancelled: true };
    }
    ready.push(compressed);
  }
  return { files: ready, oversizedImage: false, cancelled: false };
}
