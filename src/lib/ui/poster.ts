import type { Post } from "../core/types";
import { apiEndpoint } from "../core/http";
import { postPath } from "../core/urls";
import { t } from "../i18n";
import { el, fmtCount, showToast } from "./dom";
import { encodeQrMatrix } from "./qrcode";

/**
 * 零依赖 FXTeR 斜切海報卡片生成器：
 * 將貼文、作者、配圖與貼文連結渲染為高解析度 2x PNG 海報，支援一鍵複製圖片或下載。
 */

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const lines: string[] = [];
  const paragraphs = text.replace(/\r/g, "").split("\n");
  for (const para of paragraphs) {
    if (!para) {
      lines.push("");
      if (lines.length >= maxLines) break;
      continue;
    }
    let line = "";
    for (const ch of para) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = ch;
        if (lines.length >= maxLines) break;
      } else {
        line = test;
      }
    }
    if (lines.length >= maxLines) break;
    if (line) lines.push(line);
    if (lines.length >= maxLines) break;
  }
  if (lines.length === maxLines && text.length > lines.join("").length + 2) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = `${last.slice(0, Math.max(0, last.length - 1))}…`;
  }
  return lines;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 繪製真實可掃描的 ISO/IEC 18004 QR Code（附白底靜區，手機相機／微信一掃直達原帖） */
function drawRealQrCode(
  ctx: CanvasRenderingContext2D,
  url: string,
  x: number,
  y: number,
  boxSize: number,
  fg: string,
) {
  const qr = encodeQrMatrix(url);
  if (!qr) return;
  const quiet = 2;
  const totalModules = qr.size + quiet * 2;
  const cell = boxSize / totalModules;

  ctx.save();
  drawRoundedRect(ctx, x, y, boxSize, boxSize, 8);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.fillStyle = fg;
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r * qr.size + c]) {
        ctx.fillRect(
          x + (c + quiet) * cell,
          y + (r + quiet) * cell,
          Math.ceil(cell * 1.02),
          Math.ceil(cell * 1.02),
        );
      }
    }
  }
  ctx.restore();
}

async function renderPosterCanvas(
  post: Post,
  dark: boolean,
): Promise<HTMLCanvasElement> {
  const W = 760;
  const PAD = 44;
  const CARD_W = W - PAD * 2;
  const scale = 2;

  const probe = document.createElement("canvas").getContext("2d")!;
  probe.font =
    '500 24px -apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif';
  const bodyLines = wrapLines(
    probe,
    post.contentWarning
      ? `[${post.contentWarning}]\n${post.text}`
      : post.text || t("分享了一条动态"),
    CARD_W - 64,
    10,
  );

  const firstImageMedia = post.media?.find((m) =>
    m.contentType.startsWith("image/"),
  );
  const [avatarImg, mediaImg] = await Promise.all([
    post.author.avatarUrl
      ? loadImage(
          post.author.avatarUrl.startsWith("/")
            ? apiEndpoint(post.author.avatarUrl)
            : post.author.avatarUrl,
        )
      : Promise.resolve(null),
    firstImageMedia
      ? loadImage(
          firstImageMedia.url.startsWith("/")
            ? apiEndpoint(firstImageMedia.url)
            : firstImageMedia.url,
        )
      : Promise.resolve(null),
  ]);

  let mediaH = 0;
  if (mediaImg && mediaImg.naturalWidth > 0) {
    const ratio = mediaImg.naturalHeight / mediaImg.naturalWidth;
    mediaH = Math.min(340, Math.max(180, Math.round((CARD_W - 64) * ratio)));
  }

  const textH = bodyLines.length * 36;
  const cardH = 110 + textH + (mediaH ? mediaH + 26 : 0) + 132;
  const H = cardH + PAD * 2 + 34;

  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);

  // 純粹黑白極簡背景漸變 + 斜切光帶
  const bg = ctx.createLinearGradient(0, 0, W, H);
  if (dark) {
    bg.addColorStop(0, "#0a0a0c");
    bg.addColorStop(1, "#141418");
  } else {
    bg.addColorStop(0, "#f5f5f7");
    bg.addColorStop(1, "#e8e8ec");
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.fillStyle = dark ? "rgba(255, 255, 255, 0.05)" : "rgba(16, 18, 21, 0.05)";
  ctx.beginPath();
  ctx.moveTo(W * 0.52, 0);
  ctx.lineTo(W, 0);
  ctx.lineTo(W, H * 0.42);
  ctx.lineTo(W * 0.34, H * 0.42);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 主卡片
  const cardY = PAD + 14;
  ctx.save();
  drawRoundedRect(ctx, PAD, cardY, CARD_W, cardH, 24);
  ctx.fillStyle = dark ? "#18181c" : "#ffffff";
  ctx.shadowColor = dark ? "rgba(0,0,0,0.55)" : "rgba(0,0,0,0.09)";
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fill();
  ctx.restore();

  // 頂部斜切黑白品牌徽章
  ctx.save();
  ctx.translate(PAD + 32, cardY - 14);
  ctx.transform(1, 0, -0.22, 1, 0, 0);
  drawRoundedRect(ctx, 0, 0, 126, 30, 6);
  ctx.fillStyle = dark ? "#ffffff" : "#101215";
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = dark ? "#101215" : "#ffffff";
  ctx.font = "900 14px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("FXTeR POST", PAD + 48, cardY + 6);

  // 作者頭像與名稱
  const innerX = PAD + 32;
  let y = cardY + 40;
  const avatarR = 26;
  ctx.save();
  ctx.beginPath();
  ctx.arc(innerX + avatarR, y + avatarR, avatarR, 0, Math.PI * 2);
  ctx.clip();
  if (avatarImg) {
    ctx.drawImage(avatarImg, innerX, y, avatarR * 2, avatarR * 2);
  } else {
    ctx.fillStyle = dark ? "#ffffff" : "#101215";
    ctx.fillRect(innerX, y, avatarR * 2, avatarR * 2);
    ctx.fillStyle = dark ? "#101215" : "#ffffff";
    ctx.font = "800 22px -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      [...post.author.name][0]?.toUpperCase() || "F",
      innerX + avatarR,
      y + avatarR,
    );
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }
  ctx.restore();

  ctx.fillStyle = dark ? "#f8fafc" : "#101215";
  ctx.font = '800 21px -apple-system, "PingFang SC", sans-serif';
  ctx.fillText(post.author.name, innerX + 66, y + 23);

  ctx.fillStyle = dark ? "#9ca3af" : "#6b7280";
  ctx.font = "500 15px -apple-system, sans-serif";
  const dateStr = new Date(post.createdAt).toLocaleDateString();
  ctx.fillText(`@${post.author.handle} · ${dateStr}`, innerX + 66, y + 46);

  // 正文
  y += 80;
  ctx.fillStyle = dark ? "#e5e7eb" : "#1c1e22";
  ctx.font =
    '500 24px -apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif';
  for (const line of bodyLines) {
    ctx.fillText(line, innerX, y);
    y += 36;
  }

  // 配圖
  if (mediaImg && mediaH > 0) {
    y += 10;
    const drawW = CARD_W - 64;
    ctx.save();
    drawRoundedRect(ctx, innerX, y, drawW, mediaH, 16);
    ctx.clip();
    const imgRatio = mediaImg.naturalWidth / mediaImg.naturalHeight;
    const boxRatio = drawW / mediaH;
    let sx = 0,
      sy = 0,
      sw = mediaImg.naturalWidth,
      sh = mediaImg.naturalHeight;
    if (imgRatio > boxRatio) {
      sw = sh * boxRatio;
      sx = (mediaImg.naturalWidth - sw) / 2;
    } else {
      sh = sw / boxRatio;
      sy = (mediaImg.naturalHeight - sh) / 2;
    }
    ctx.drawImage(mediaImg, sx, sy, sw, sh, innerX, y, drawW, mediaH);
    ctx.restore();
    y += mediaH + 22;
  }

  // 分隔線 + 底部數據與連結
  const footerY = cardY + cardH - 96;
  ctx.strokeStyle = dark ? "rgba(255,255,255,0.1)" : "rgba(16,18,21,0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(innerX, footerY);
  ctx.lineTo(PAD + CARD_W - 32, footerY);
  ctx.stroke();

  const fullUrl = `${location.origin}${postPath(post)}`;
  ctx.fillStyle = dark ? "#d1d5db" : "#4b5563";
  ctx.font = "600 15px -apple-system, sans-serif";
  ctx.fillText(
    `${fmtCount(post.stats.likes)} ${t("喜欢")} · ${fmtCount(post.stats.replies)} ${t("回帖")} · ${fmtCount(post.stats.reposts)} ${t("转发")}`,
    innerX,
    footerY + 36,
  );
  ctx.fillStyle = dark ? "#f3f4f6" : "#101215";
  ctx.font = "600 13px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(
    fullUrl.length > 48 ? `${fullUrl.slice(0, 48)}…` : fullUrl,
    innerX,
    footerY + 62,
  );

  drawRealQrCode(
    ctx,
    fullUrl,
    PAD + CARD_W - 32 - 74,
    footerY + 11,
    74,
    "#101215",
  );

  return canvas;
}

export async function openPostPosterDialog(post: Post): Promise<void> {
  const existing = document.querySelector<HTMLDialogElement>(
    "[data-poster-dialog]",
  );
  existing?.remove();

  const dialog = document.createElement("dialog");
  dialog.className = "poster-dialog";
  dialog.dataset.posterDialog = "";

  let dark = document.documentElement.dataset.theme === "dark";
  let currentCanvas: HTMLCanvasElement | null = null;

  const head = el("div", "poster-dialog-head");
  const title = el("strong");
  title.textContent = t("FXTeR 分享海报");
  const themeBtn = el("button", "poster-mini-btn");
  themeBtn.type = "button";
  const closeBtn = el("button", "poster-mini-btn");
  closeBtn.type = "button";
  closeBtn.textContent = t("关闭");
  head.append(title, themeBtn, closeBtn);

  const stage = el("div", "poster-stage");
  const actions = el("div", "poster-actions");
  const copyBtn = el("button", "poster-btn is-primary");
  copyBtn.type = "button";
  copyBtn.textContent = t("复制图片");
  const downloadBtn = el("button", "poster-btn");
  downloadBtn.type = "button";
  downloadBtn.textContent = t("下载 PNG");
  actions.append(copyBtn, downloadBtn);

  dialog.append(head, stage, actions);
  document.body.append(dialog);
  dialog.showModal();

  const render = async () => {
    themeBtn.textContent = t(dark ? "切换浅色版" : "切换深色版");
    stage.textContent = t("正在渲染高清海报…");
    const canvas = await renderPosterCanvas(post, dark);
    currentCanvas = canvas;
    canvas.className = "poster-preview-canvas";
    stage.replaceChildren(canvas);
  };

  themeBtn.addEventListener("click", () => {
    dark = !dark;
    void render();
  });

  closeBtn.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());

  downloadBtn.addEventListener("click", () => {
    if (!currentCanvas) return;
    const link = document.createElement("a");
    link.download = `fxter-${post.author.handle}-${post.slug}.png`;
    link.href = currentCanvas.toDataURL("image/png");
    link.click();
    showToast("已开始下载海报图片");
  });

  copyBtn.addEventListener("click", async () => {
    if (!currentCanvas) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        currentCanvas!.toBlob(resolve, "image/png"),
      );
      if (
        !blob ||
        !navigator.clipboard?.write ||
        typeof ClipboardItem === "undefined"
      ) {
        throw new Error("unsupported");
      }
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": blob }),
      ]);
      showToast("已复制海报图片到剪贴板 ✓");
    } catch {
      showToast("当前浏览器不支持直接复制图片，请点击下载 PNG");
    }
  });

  await render();
}
