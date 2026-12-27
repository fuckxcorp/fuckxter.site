import { pauseAllInlineVideos, resumeVisibleInlineVideos } from "./dom";

interface Spring {
  x: number;
  v: number;
}

function stepSpring(
  state: Spring,
  target: number,
  omega: number,
  dt: number,
): void {
  const dx = state.x - target;
  const exp = Math.exp(-omega * dt);
  state.x = target + (dx + (state.v + omega * dx) * dt) * exp;
  state.v = (state.v - omega * (state.v + omega * dx) * dt) * exp;
}

function isSettled(state: Spring, target: number): boolean {
  return Math.abs(state.x - target) <= 0.004 && Math.abs(state.v) <= 0.025;
}

type Quad = readonly [
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
  readonly [number, number],
];

const FULL_QUAD: Quad = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100],
];

// 與 global.css 中漫畫分格完全一致的局部四頂點斜切多邊形（百分比座標）
const COMIC_3_POLYS: readonly Quad[] = [
  [
    [0, 0],
    [100, 0],
    [81.31, 100],
    [0, 100],
  ],
  [
    [9.54, 0],
    [100, 0],
    [100, 88.57],
    [0, 100],
  ],
  [
    [9.01, 11.54],
    [100, 0],
    [100, 100],
    [0, 100],
  ],
];

const COMIC_4_POLYS: readonly Quad[] = [
  [
    [0, 0],
    [100, 0],
    [90, 100],
    [0, 88.35],
  ],
  [
    [11.16, 0],
    [100, 0],
    [100, 100],
    [0, 90.53],
  ],
  [
    [0, 0],
    [100, 11.32],
    [89.25, 100],
    [0, 100],
  ],
  [
    [9.67, 0],
    [100, 11.51],
    [100, 100],
    [0, 100],
  ],
];

const COMIC_5_POLYS: readonly Quad[] = [
  [
    [0, 0],
    [100, 0],
    [89.36, 94.1],
    [0, 100],
  ],
  [
    [12.4, 0],
    [100, 0],
    [100, 93.97],
    [0, 100],
  ],
  [
    [0, 3.83],
    [100, 0],
    [84.08, 100],
    [0, 100],
  ],
  [
    [12.56, 4.07],
    [100, 0],
    [87.44, 100],
    [0, 100],
  ],
  [
    [13.74, 3.54],
    [100, 0],
    [100, 100],
    [0, 100],
  ],
];

const COMIC_6_POLYS: readonly Quad[] = [
  [
    [0, 0],
    [100, 0],
    [85.88, 100],
    [0, 96.28],
  ],
  [
    [13.23, 0],
    [100, 0],
    [86.77, 100],
    [0, 96.15],
  ],
  [
    [14.53, 0],
    [100, 0],
    [100, 100],
    [0, 96.12],
  ],
  [
    [0, 0],
    [85.03, 3.32],
    [100, 100],
    [0, 100],
  ],
  [
    [0, 0],
    [86.77, 3.98],
    [100, 100],
    [13.23, 100],
  ],
  [
    [0, 0],
    [100, 4.6],
    [100, 100],
    [13.74, 100],
  ],
];

const COMIC_7_POLYS: readonly Quad[] = [
  [
    [0, 0],
    [100, 0],
    [90.81, 94.07],
    [0, 100],
  ],
  [
    [10.12, 0],
    [100, 0],
    [100, 93.69],
    [0, 100],
  ],
  [
    [0, 3.65],
    [85.88, 0],
    [100, 100],
    [0, 95.75],
  ],
  [
    [0, 3.64],
    [86.77, 0],
    [100, 100],
    [13.23, 96.36],
  ],
  [
    [0, 3.56],
    [100, 0],
    [100, 100],
    [14.53, 96.96],
  ],
  [
    [0, 0],
    [100, 5.69],
    [89.45, 100],
    [0, 100],
  ],
  [
    [8.87, 0],
    [100, 6.55],
    [100, 100],
    [0, 100],
  ],
];

const COMIC_8_POLYS: readonly Quad[] = [
  [
    [0, 0],
    [100, 0],
    [85.47, 100],
    [0, 97.26],
  ],
  [
    [13.23, 0],
    [100, 0],
    [86.77, 100],
    [0, 97.04],
  ],
  [
    [14.12, 0],
    [100, 0],
    [100, 100],
    [0, 96.91],
  ],
  [
    [0, 0],
    [90.64, 4.18],
    [100, 93.84],
    [0, 100],
  ],
  [
    [0, 0],
    [100, 4.87],
    [100, 94.15],
    [9.92, 100],
  ],
  [
    [0, 3.97],
    [100, 0],
    [84.57, 100],
    [0, 100],
  ],
  [
    [13.23, 3.86],
    [100, 0],
    [86.77, 100],
    [0, 100],
  ],
  [
    [13.37, 3.67],
    [100, 0],
    [100, 100],
    [0, 100],
  ],
];

const COMIC_9_POLYS: readonly Quad[] = [
  [
    [0, 0],
    [100, 0],
    [84.57, 100],
    [0, 93.96],
  ],
  [
    [19.57, 0],
    [88.81, 0],
    [100, 100],
    [0, 94.58],
  ],
  [
    [0, 0],
    [100, 0],
    [100, 100],
    [14.61, 96.6],
  ],
  [
    [0, 0],
    [80.25, 3.41],
    [100, 94.92],
    [0, 100],
  ],
  [
    [0, 0],
    [100, 7.46],
    [85.64, 93.38],
    [12.31, 100],
  ],
  [
    [22.31, 0],
    [100, 4.34],
    [100, 93.34],
    [0, 100],
  ],
  [
    [0, 6.65],
    [100, 0],
    [80.21, 100],
    [0, 100],
  ],
  [
    [20.73, 4.08],
    [85.19, 0],
    [100, 100],
    [0, 100],
  ],
  [
    [0, 6.77],
    [100, 0],
    [100, 100],
    [12.38, 100],
  ],
];

const COMIC_MANY_POLY: Quad = [
  [6, 0],
  [100, 0],
  [94, 100],
  [0, 100],
];

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface FlipState {
  dx: number;
  dy: number;
  scale: number;
  startPoly: Quad | null;
}

const COMIC_POLYS: Record<string, readonly Quad[]> = {
  "3": COMIC_3_POLYS,
  "4": COMIC_4_POLYS,
  "5": COMIC_5_POLYS,
  "6": COMIC_6_POLYS,
  "7": COMIC_7_POLYS,
  "8": COMIC_8_POLYS,
  "9": COMIC_9_POLYS,
};

type ViewerMediaElement = HTMLImageElement | HTMLVideoElement;

function getNaturalSize(el: ViewerMediaElement): { w: number; h: number } {
  if (el instanceof HTMLVideoElement) {
    return { w: el.videoWidth, h: el.videoHeight };
  }
  return { w: el.naturalWidth, h: el.naturalHeight };
}

function getSourceGeometry(
  source: ViewerMediaElement,
): { box: Box; poly: Quad | null; isCover: boolean } | null {
  if (!source.isConnected) return null;
  const comicList = source.closest<HTMLElement>(".media-list.is-comic");
  const mediaItem = source.closest<HTMLElement>(".media");
  if (comicList && mediaItem) {
    const count = comicList.dataset.comicCount ?? "";
    const polys = COMIC_POLYS[count];
    if (polys) {
      const index = [...comicList.children].indexOf(mediaItem);
      const poly = polys[index] ?? null;
      const rect = mediaItem.getBoundingClientRect();
      if (poly && rect.width > 0 && rect.height > 0) {
        return {
          box: {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          },
          poly,
          isCover: true,
        };
      }
    } else if (count === "many") {
      const rect = mediaItem.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          box: {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          },
          poly: COMIC_MANY_POLY,
          isCover: true,
        };
      }
    }
  }
  const rect = source.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    box: {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    },
    poly: null,
    isCover: false,
  };
}

function measureViewerMediaBox(
  media: ViewerMediaElement,
  isTall: boolean,
): Box {
  const prevTransform = media.style.transform;
  const prevClip = media.style.clipPath;
  media.style.transform = "none";
  media.style.clipPath = "none";
  const rect = media.getBoundingClientRect();
  media.style.transform = prevTransform;
  media.style.clipPath = prevClip;
  if (rect.width > 16 && rect.height > 16) {
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxW = Math.max(120, vw - 32);
  const maxH = Math.max(120, vh - 64);
  const { w: natW, h: natH } = getNaturalSize(media);
  const ratio = (natW || maxW) / Math.max(1, natH || maxH);
  let width = Math.min(natW || maxW, maxW);
  let height = width / ratio;
  if (!isTall && height > maxH) {
    height = maxH;
    width = height * ratio;
  }
  return {
    left: (vw - width) / 2,
    top: isTall ? 32 : (vh - height) / 2,
    width,
    height,
  };
}

function computeFlipState(
  source: ViewerMediaElement | null,
  viewerMedia: ViewerMediaElement,
  isTall: boolean,
): FlipState {
  const geom = source ? getSourceGeometry(source) : null;
  if (!geom) return { dx: 0, dy: 24, scale: 0.9, startPoly: null };
  const from = geom.box;
  const to = measureViewerMediaBox(viewerMedia, isTall);
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const sx = from.width / Math.max(1, to.width);
  const sy = from.height / Math.max(1, to.height);
  // 漫畫分格使用 object-fit: cover，以較大軸對齊縮圖真實縮放比，展開起點與原格像素精準貼合
  const rawScale = geom.isCover ? Math.max(sx, sy) : Math.min(sx, sy);
  const scale = Math.max(0.18, Math.min(1, rawScale));
  return { dx, dy, scale, startPoly: geom.poly };
}

function interpolateQuad(start: Quad, progress: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const [sx, sy] = start[i];
    const [ex, ey] = FULL_QUAD[i];
    const x = sx + (ex - sx) * progress;
    const y = sy + (ey - sy) * progress;
    pts.push(`${x.toFixed(2)}% ${y.toFixed(2)}%`);
  }
  return `polygon(${pts.join(", ")})`;
}

interface MorphState {
  ghost: HTMLImageElement;
  fromW: number;
  fromH: number;
  toW: number;
  toH: number;
  cx: number;
  cy: number;
  delta: number;
  spring: Spring;
  rafId: number;
  lastTime: number;
}

function fitTargetDimensions(
  natW: number,
  natH: number,
  isTall: boolean,
  hasHigherRes: boolean,
): { width: number; height: number } | null {
  if (natW <= 0 || natH <= 0) return null;
  const maxW = Math.max(120, window.innerWidth - 32);
  const maxH = Math.max(120, window.innerHeight - 64);
  const ratio = natW / natH;
  // 若有高清原圖（preview=640 → 原圖），先按原比例鋪至視窗可容納尺寸，避免原圖載完瞬間從 640px 跳大
  let width = hasHigherRes ? maxW : Math.min(natW, maxW);
  let height = width / ratio;
  if (!isTall && height > maxH) {
    height = maxH;
    width = height * ratio;
  }
  return { width, height };
}

function applyFittedBox(
  media: ViewerMediaElement,
  natW: number,
  natH: number,
  isTall: boolean,
  hasHigherRes: boolean,
): void {
  const fitted = fitTargetDimensions(natW, natH, isTall, hasHigherRes);
  if (!fitted) {
    media.style.width = "";
    media.style.height = "";
    return;
  }
  media.style.width = `${fitted.width.toFixed(2)}px`;
  media.style.height = `${fitted.height.toFixed(2)}px`;
}

function applyMorphFrame(
  element: ViewerMediaElement,
  baseW: number,
  baseH: number,
  curW: number,
  curH: number,
  shiftX: number,
  opacity: number,
): void {
  const safeW = Math.max(1, baseW);
  const safeH = Math.max(1, baseH);
  // 保持媒體原比例絕不拉扯，等比微調至剛好覆蓋當前漸變視窗框，再用局部 clip-path 精準切齊外框
  const scale = Math.max(curW / safeW, curH / safeH);
  const insetX = Math.max(0, (safeW - curW / scale) / 2);
  const insetY = Math.max(0, (safeH - curH / scale) / 2);
  const radius = 6 / Math.max(0.25, scale);
  element.style.transform = `translate3d(${shiftX.toFixed(2)}px, 0, 0) scale(${scale.toFixed(4)})`;
  element.style.clipPath = `inset(${insetY.toFixed(2)}px ${insetX.toFixed(2)}px round ${radius.toFixed(2)}px)`;
  element.style.opacity = Math.max(0, Math.min(1, opacity)).toFixed(4);
}

let mounted = false;

export function installMediaViewer(): void {
  if (mounted) return;
  mounted = true;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const posSpring: Spring = { x: 0, v: 0 };
  const clipSpring: Spring = { x: 0, v: 0 };

  let open = false;
  let rafId = 0;
  let lastTime = 0;
  let loadToken = 0;
  let group: ViewerMediaElement[] = [];
  let activeIndex = 0;
  let currentFlip: FlipState = { dx: 0, dy: 24, scale: 0.9, startPoly: null };
  let activeDialog: HTMLDialogElement | null = null;
  let activeBg: HTMLElement | null = null;
  let activeImage: HTMLImageElement | null = null;
  let activeVideo: HTMLVideoElement | null = null;
  let activeStage: ViewerMediaElement | null = null;
  let morph: MorphState | null = null;
  let touchStartX = 0;
  let touchStartY = 0;
  const preloadedUrls = new Set<string>();

  const getViewer = () =>
    document.querySelector<HTMLDialogElement>("[data-media-viewer]");

  const getControls = (viewer: HTMLDialogElement) => ({
    bg: viewer.querySelector<HTMLElement>("[data-viewer-bg]"),
    image: viewer.querySelector<HTMLImageElement>(
      "img:not(.media-viewer-ghost)",
    ),
    video: viewer.querySelector<HTMLVideoElement>("[data-viewer-video]"),
    prev: viewer.querySelector<HTMLButtonElement>("[data-viewer-prev]"),
    next: viewer.querySelector<HTMLButtonElement>("[data-viewer-next]"),
    counter: viewer.querySelector<HTMLElement>("[data-viewer-counter]"),
  });

  const resetStageStyles = (el: ViewerMediaElement | null) => {
    if (!el) return;
    el.style.transform = "";
    el.style.clipPath = "";
    el.style.opacity = "";
    el.style.width = "";
    el.style.height = "";
  };

  const stopViewerVideo = (video: HTMLVideoElement | null) => {
    if (!video) return;
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
    resetStageStyles(video);
  };

  const cancelMorph = () => {
    if (!morph) return;
    if (morph.rafId) cancelAnimationFrame(morph.rafId);
    morph.ghost.remove();
    morph = null;
    if (activeStage && open && !rafId) {
      activeStage.style.transform = "";
      activeStage.style.clipPath = "";
      activeStage.style.opacity = "1";
    }
  };

  const preloadAdjacent = () => {
    for (const offset of [-1, 1]) {
      const neighbor = group[activeIndex + offset];
      if (!neighbor || neighbor instanceof HTMLVideoElement) continue;
      const url =
        neighbor.dataset.fullSrc || neighbor.currentSrc || neighbor.src;
      if (!url || preloadedUrls.has(url)) continue;
      preloadedUrls.add(url);
      const loader = new Image();
      loader.referrerPolicy = "no-referrer";
      loader.src = url;
    }
  };

  const syncGalleryControls = (viewer: HTMLDialogElement) => {
    const { prev, next, counter } = getControls(viewer);
    const multi = group.length > 1;
    if (prev) {
      prev.hidden = !multi;
      prev.disabled = activeIndex <= 0;
    }
    if (next) {
      next.hidden = !multi;
      next.disabled = activeIndex >= group.length - 1;
    }
    if (counter) {
      counter.hidden = !multi;
      counter.textContent = multi ? `${activeIndex + 1} / ${group.length}` : "";
    }
  };

  const applySourceToViewer = (
    viewer: HTMLDialogElement,
    source: ViewerMediaElement,
  ) => {
    const { image, video } = getControls(viewer);
    if (!image) return;
    const token = ++loadToken;

    if (source instanceof HTMLVideoElement && video) {
      image.hidden = true;
      resetStageStyles(image);
      image.removeAttribute("src");
      image.alt = "";

      viewer.classList.remove("is-tall", "is-hdr");
      video.classList.remove("is-image-error");
      video.hidden = false;
      activeStage = video;

      const videoSrc =
        source.dataset.fullSrc || source.currentSrc || source.src;
      const startTime = Number.isFinite(source.currentTime)
        ? source.currentTime
        : 0;
      const natW = source.videoWidth;
      const natH = source.videoHeight;
      applyFittedBox(video, natW, natH, false, false);

      video.src = videoSrc;
      video.loop = true;
      video.controls = true;
      video.playsInline = true;
      video.muted = false;
      video.setAttribute(
        "aria-label",
        source.getAttribute("aria-label") || "视频预览",
      );

      const syncAndPlay = () => {
        if (token !== loadToken || !viewer.open || !open) return;
        applyFittedBox(
          video,
          video.videoWidth,
          video.videoHeight,
          false,
          false,
        );
        if (
          startTime > 0.05 &&
          Number.isFinite(video.duration) &&
          startTime < video.duration
        ) {
          try {
            video.currentTime = startTime;
          } catch {}
        }
      };
      video.addEventListener("loadedmetadata", syncAndPlay, { once: true });
      if (video.readyState >= 1) syncAndPlay();

      void video.play().catch(() => {
        if (token !== loadToken || !viewer.open || !open) return;
        video.muted = true;
        void video.play().catch(() => {});
      });
      preloadAdjacent();
      return;
    }

    stopViewerVideo(video);
    image.hidden = false;
    activeStage = image;
    const imgSource = source as HTMLImageElement;
    const isTall =
      Boolean(imgSource.closest(".media.is-tall")) ||
      (imgSource.naturalWidth > 0 &&
        imgSource.naturalHeight > imgSource.naturalWidth * 2);
    const isHdr = Boolean(imgSource.closest(".media.is-hdr"));

    image.classList.remove("is-image-error");
    viewer.classList.toggle("is-tall", isTall);
    viewer.classList.toggle("is-hdr", isHdr);
    image.alt = imgSource.alt;

    const quickSrc = imgSource.currentSrc || imgSource.src;
    const fullSrc = imgSource.dataset.fullSrc || quickSrc;
    const hasHigherRes = Boolean(fullSrc && fullSrc !== quickSrc);
    applyFittedBox(
      image,
      imgSource.naturalWidth,
      imgSource.naturalHeight,
      isTall,
      hasHigherRes,
    );
    image.src = quickSrc;

    if (hasHigherRes) {
      const preloader = new Image();
      preloader.referrerPolicy = "no-referrer";
      preloader.onload = () => {
        if (token !== loadToken || !viewer.open || !open) return;
        const tallNow =
          preloader.naturalWidth > 0 &&
          preloader.naturalHeight > preloader.naturalWidth * 2;
        if (tallNow) viewer.classList.add("is-tall");
        // 若原圖實際寬度小於視窗上限，按真實解析度收斂，避免小圖過度放大
        applyFittedBox(
          image,
          preloader.naturalWidth,
          preloader.naturalHeight,
          isTall || tallNow,
          false,
        );
        image.src = fullSrc;
      };
      preloader.src = fullSrc;
    }
    preloadAdjacent();
  };

  const renderFrame = () => {
    const bg = activeBg;
    const stage = activeStage;
    if (!stage) return;
    const p = Math.max(0, Math.min(1, posSpring.x));
    const cp = Math.max(0, Math.min(1, clipSpring.x));
    const rest = 1 - p;
    const tx = currentFlip.dx * rest;
    const ty = currentFlip.dy * rest;
    const sc = currentFlip.scale + (1 - currentFlip.scale) * p;

    if (bg) bg.style.opacity = p.toFixed(4);
    stage.style.transform =
      rest > 0.001
        ? `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${sc.toFixed(4)})`
        : "";

    // 若來源為漫畫斜切格，由該格的真實四邊形非線性平滑補全展開為完整矩形（收回時再摺回原斜切格）
    if (currentFlip.startPoly && cp < 0.998) {
      stage.style.clipPath = interpolateQuad(currentFlip.startPoly, cp);
    } else {
      stage.style.clipPath = "";
    }

    // 展開瞬間已與原圖重疊直接滿不透明，收回貼回原格尾段平滑淡隱無斷層
    const alpha = open
      ? Math.min(1, p * 5 + 0.35)
      : Math.max(0, Math.min(1, p * 3.5));
    stage.style.opacity = alpha.toFixed(4);
  };

  const finishClose = () => {
    const viewer = activeDialog;
    const bg = activeBg;
    const image = activeImage;
    const video = activeVideo;
    cancelMorph();
    document.documentElement.classList.remove("viewer-open");
    if (viewer) {
      viewer.classList.remove("is-visible", "is-tall", "is-hdr");
      if (viewer.open) viewer.close();
    }
    if (bg) bg.style.opacity = "0";
    if (image) {
      resetStageStyles(image);
      image.hidden = false;
      image.removeAttribute("src");
      image.alt = "";
    }
    stopViewerVideo(video);
    group = [];
    activeIndex = 0;
    activeDialog = null;
    activeBg = null;
    activeImage = null;
    activeVideo = null;
    activeStage = null;
    resumeVisibleInlineVideos();
  };

  const tick = (now: number) => {
    const dt = lastTime
      ? Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000))
      : 1 / 60;
    lastTime = now;

    const target = open ? 1 : 0;
    // 位置與斜切補全各自以臨界阻尼非線性步進：
    // 打開時先從斜切原形飛出再俐落補全四邊；收回時先摺回斜切形狀再乾脆歸位原格
    stepSpring(posSpring, target, open ? 19.5 : 23, dt);
    stepSpring(clipSpring, target, open ? 16.5 : 27, dt);
    renderFrame();

    if (isSettled(posSpring, target) && isSettled(clipSpring, target)) {
      posSpring.x = target;
      posSpring.v = 0;
      clipSpring.x = target;
      clipSpring.v = 0;
      renderFrame();
      rafId = 0;
      lastTime = 0;
      if (!open) finishClose();
      return;
    }

    rafId = requestAnimationFrame(tick);
  };

  const ensureRunning = () => {
    if (rafId) return;
    lastTime = 0;
    rafId = requestAnimationFrame(tick);
  };

  const openViewer = (target: ViewerMediaElement) => {
    const viewer = getViewer();
    if (!viewer) return;
    const { bg, image, video } = getControls(viewer);
    if (!image) return;

    cancelMorph();
    const list = target.closest(".media-list");
    const siblings = list
      ? [
          ...list.querySelectorAll<ViewerMediaElement>(
            "img.media-image, video.media-video",
          ),
        ]
      : [target];
    group = siblings.length ? siblings : [target];
    activeIndex = Math.max(0, group.indexOf(target));
    activeDialog = viewer;
    activeBg = bg;
    activeImage = image;
    activeVideo = video;

    document.documentElement.classList.add("viewer-open");
    pauseAllInlineVideos();
    applySourceToViewer(viewer, target);
    syncGalleryControls(viewer);

    if (!viewer.open) viewer.showModal();
    viewer.scrollTop = 0;

    currentFlip = computeFlipState(
      target,
      activeStage ?? image,
      viewer.classList.contains("is-tall"),
    );
    open = true;
    viewer.classList.add("is-visible");

    if (reduced.matches) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      posSpring.x = 1;
      posSpring.v = 0;
      clipSpring.x = 1;
      clipSpring.v = 0;
      renderFrame();
      return;
    }

    if (posSpring.x < 0.05) {
      posSpring.v = 3.2;
      clipSpring.v = 2.4;
    }
    renderFrame();
    ensureRunning();
  };

  const closeViewer = () => {
    const viewer = activeDialog ?? getViewer();
    const stage =
      activeStage ??
      activeImage ??
      viewer?.querySelector<HTMLImageElement>("img:not(.media-viewer-ghost)");
    if (!viewer || !viewer.open || !stage) return;
    if (!open && rafId) return;

    cancelMorph();
    if (activeVideo && !activeVideo.hidden) {
      activeVideo.pause();
    }
    const currentSource = group[activeIndex] ?? null;
    currentFlip = computeFlipState(
      currentSource,
      stage,
      viewer.classList.contains("is-tall"),
    );
    open = false;
    viewer.classList.remove("is-visible");

    if (reduced.matches) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      posSpring.x = 0;
      posSpring.v = 0;
      clipSpring.x = 0;
      clipSpring.v = 0;
      finishClose();
      return;
    }

    if (posSpring.x > 0.95) {
      posSpring.v = -2.8;
      clipSpring.v = -3.4;
    }
    ensureRunning();
  };

  const stepImage = (delta: number) => {
    const viewer = activeDialog;
    const prevStage = activeStage ?? activeImage;
    if (!viewer || !viewer.open || !open || !prevStage || group.length < 2)
      return;
    const nextIndex = Math.max(
      0,
      Math.min(group.length - 1, activeIndex + delta),
    );
    if (nextIndex === activeIndex) return;

    // 記錄切換前當前畫框的真實可見尺寸（若上一段切換仍在進行，直接接續當下插值尺寸無縫打斷）
    let fromW = 0;
    let fromH = 0;
    let cx = window.innerWidth / 2;
    let cy = window.innerHeight / 2;
    const prevSrc =
      prevStage instanceof HTMLImageElement
        ? prevStage.currentSrc || prevStage.src
        : "";
    if (morph) {
      const pPrev = Math.max(0, Math.min(1, morph.spring.x));
      fromW = morph.fromW + (morph.toW - morph.fromW) * pPrev;
      fromH = morph.fromH + (morph.toH - morph.fromH) * pPrev;
      cx = morph.cx;
      cy = morph.cy;
      cancelMorph();
    } else {
      const box = measureViewerMediaBox(
        prevStage,
        viewer.classList.contains("is-tall"),
      );
      fromW = box.width;
      fromH = box.height;
      cx = box.left + box.width / 2;
      cy = box.top + box.height / 2;
    }

    // 若開啟動畫還在收尾，直接定格至開啟終態再接續比例漸變
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
      posSpring.x = 1;
      posSpring.v = 0;
      clipSpring.x = 1;
      clipSpring.v = 0;
      renderFrame();
    }

    activeIndex = nextIndex;
    const source = group[activeIndex];
    applySourceToViewer(viewer, source);
    syncGalleryControls(viewer);
    viewer.scrollTop = 0;

    const nextStage = activeStage;
    if (reduced.matches || !prevSrc || !nextStage || fromW < 16 || fromH < 16) {
      return;
    }

    const toBox = measureViewerMediaBox(
      nextStage,
      viewer.classList.contains("is-tall"),
    );
    const toW = toBox.width;
    const toH = toBox.height;
    if (toW < 16 || toH < 16) return;

    // 建立離場影像分身層：固定置中於視窗，與進場新媒體共用同一組即時插值外框 (curW × curH)
    const ghost = document.createElement("img");
    ghost.className = "media-viewer-ghost";
    ghost.alt = "";
    ghost.referrerPolicy = "no-referrer";
    ghost.src = prevSrc;
    ghost.style.left = `${(cx - fromW / 2).toFixed(2)}px`;
    ghost.style.top = `${(cy - fromH / 2).toFixed(2)}px`;
    ghost.style.width = `${fromW.toFixed(2)}px`;
    ghost.style.height = `${fromH.toFixed(2)}px`;
    nextStage.before(ghost);

    const state: MorphState = {
      ghost,
      fromW,
      fromH,
      toW,
      toH,
      cx,
      cy,
      delta,
      spring: { x: 0, v: 2.2 },
      rafId: 0,
      lastTime: 0,
    };
    morph = state;

    const renderMorph = () => {
      const t = Math.max(0, Math.min(1, state.spring.x));
      const curW = state.fromW + (state.toW - state.fromW) * t;
      const curH = state.fromH + (state.toH - state.fromH) * t;
      const glideOut = -state.delta * 16 * t;
      const glideIn = state.delta * 16 * (1 - t);
      const outAlpha = Math.pow(1 - t, 1.35);
      const inAlpha = Math.min(1, t * 1.45);
      applyMorphFrame(
        state.ghost,
        state.fromW,
        state.fromH,
        curW,
        curH,
        glideOut,
        outAlpha,
      );
      applyMorphFrame(
        nextStage,
        state.toW,
        state.toH,
        curW,
        curH,
        glideIn,
        inAlpha,
      );
    };

    const tickMorph = (now: number) => {
      if (morph !== state) return;
      const dt = state.lastTime
        ? Math.min(0.032, Math.max(0.001, (now - state.lastTime) / 1000))
        : 1 / 60;
      state.lastTime = now;
      stepSpring(state.spring, 1, 21, dt);
      renderMorph();
      if (isSettled(state.spring, 1)) {
        state.spring.x = 1;
        state.spring.v = 0;
        cancelMorph();
        return;
      }
      state.rafId = requestAnimationFrame(tickMorph);
    };

    renderMorph();
    state.rafId = requestAnimationFrame(tickMorph);
  };

  document.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (
        (target instanceof HTMLImageElement &&
          target.matches(".media-image")) ||
        (target instanceof HTMLVideoElement && target.matches(".media-video"))
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        openViewer(target);
        return;
      }
      const viewer = getViewer();
      if (!viewer || !viewer.open) return;
      if (target instanceof Element) {
        if (target.closest("[data-viewer-prev]")) {
          event.stopPropagation();
          stepImage(-1);
          return;
        }
        if (target.closest("[data-viewer-next]")) {
          event.stopPropagation();
          stepImage(1);
          return;
        }
        if (target.closest("[data-viewer-close]")) {
          event.stopPropagation();
          closeViewer();
          return;
        }
      }
      if (target === viewer || target === activeBg) {
        closeViewer();
      }
    },
    true,
  );

  document.addEventListener(
    "cancel",
    (event) => {
      const viewer = getViewer();
      if (!viewer || event.target !== viewer) return;
      event.preventDefault();
      closeViewer();
    },
    true,
  );

  document.addEventListener("keydown", (event) => {
    const viewer = activeDialog;
    if (!viewer || !viewer.open || !open) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      stepImage(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      stepImage(1);
    } else if (
      event.key === " " &&
      activeVideo &&
      !activeVideo.hidden &&
      !(event.target instanceof HTMLButtonElement)
    ) {
      event.preventDefault();
      if (activeVideo.paused) void activeVideo.play().catch(() => {});
      else activeVideo.pause();
    }
  });

  document.addEventListener(
    "touchstart",
    (event) => {
      if (!activeDialog?.open || event.touches.length !== 1) return;
      touchStartX = event.touches[0].clientX;
      touchStartY = event.touches[0].clientY;
    },
    { passive: true },
  );

  document.addEventListener(
    "touchend",
    (event) => {
      if (!activeDialog?.open || !open || event.changedTouches.length !== 1)
        return;
      const dx = event.changedTouches[0].clientX - touchStartX;
      const dy = event.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        stepImage(dx < 0 ? 1 : -1);
      }
    },
    { passive: true },
  );

  window.addEventListener("resize", () => {
    if (!activeDialog?.open || !open || !activeStage) return;
    cancelMorph();
    const source = group[activeIndex];
    const stageSize = getNaturalSize(activeStage);
    const sourceSize = source ? getNaturalSize(source) : { w: 0, h: 0 };
    const natW = stageSize.w || sourceSize.w;
    const natH = stageSize.h || sourceSize.h;
    const isTall = activeDialog.classList.contains("is-tall");
    const hasHigherRes =
      activeStage instanceof HTMLImageElement &&
      Boolean(
        source?.dataset.fullSrc &&
        source.dataset.fullSrc !== (activeStage.currentSrc || activeStage.src),
      );
    applyFittedBox(activeStage, natW, natH, isTall, hasHigherRes);
  });

  document.addEventListener("astro:before-swap", () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    open = false;
    posSpring.x = 0;
    posSpring.v = 0;
    clipSpring.x = 0;
    clipSpring.v = 0;
    finishClose();
  });
}
