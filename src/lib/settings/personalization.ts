import {
  getAccount,
  hydrateSession,
  startFreeTrial,
  updateCosmetics,
} from "../accounts/auth";
import { removeProfileBg, uploadProfileBg } from "../api/users";
import { apiEndpoint } from "../core/http";
import type {
  AvatarFrameId,
  NameGradientId,
  ProfileEffectId,
  ProfileThemeId,
  UserCosmetics,
} from "../core/types";
import { t } from "../i18n";
import { applyNameGradient, avatarGradient } from "../ui/dom";
import { setStatus } from "./shared";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function mountPersonalizationSettings(root: HTMLElement): void {
  const layout = root.querySelector<HTMLSelectElement>(
    "[data-role=layout-setting]",
  )!;
  const theme = root.querySelector<HTMLSelectElement>(
    "[data-role=theme-setting]",
  )!;
  const columns = localStorage.getItem("fk_columns") ?? "1";
  layout.value = ["auto", "1", "2", "3"].includes(columns) ? columns : "1";
  theme.value = localStorage.getItem("theme") ?? "auto";
  layout.addEventListener("change", () =>
    localStorage.setItem("fk_columns", layout.value),
  );
  theme.addEventListener("change", () => {
    try {
      localStorage.setItem("theme", theme.value);
    } catch {}
    document.dispatchEvent(
      new CustomEvent("fuckxter:theme-update", {
        detail: { theme: theme.value },
      }),
    );
  });

  // PWA 安裝按鈕
  const installBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=pwa-install-btn]",
  );
  let deferredPrompt: BeforeInstallPromptEvent | null = null;
  if (installBtn) {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      deferredPrompt = event as BeforeInstallPromptEvent;
      installBtn.hidden = false;
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    installBtn.addEventListener("click", async () => {
      if (!deferredPrompt) return;
      await deferredPrompt.prompt();
      deferredPrompt = null;
      installBtn.hidden = true;
    });
    document.addEventListener(
      "astro:before-swap",
      () => window.removeEventListener("beforeinstallprompt", onPrompt),
      { once: true },
    );
  }

  // 認證用戶 Steam 風個人化裝扮工作室
  const studio = root.querySelector<HTMLElement>(
    "[data-role=cosmetics-studio]",
  );
  if (!studio) return;

  const gateHint = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-gate-hint]",
  )!;
  const previewCard = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-preview]",
  )!;
  const previewEffect = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-preview-effect]",
  )!;
  const previewBg = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-preview-bg]",
  );
  const bgUploadBtn = studio.querySelector<HTMLButtonElement>(
    "[data-role=cosmetics-bg-upload]",
  );
  const bgRemoveBtn = studio.querySelector<HTMLButtonElement>(
    "[data-role=cosmetics-bg-remove]",
  );
  const bgInput = studio.querySelector<HTMLInputElement>(
    "[data-role=cosmetics-bg-input]",
  );
  const bgOpacityInput = studio.querySelector<HTMLInputElement>(
    "[data-role=cosmetics-bg-opacity]",
  );
  const bgOpacityVal = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-bg-opacity-val]",
  );
  const bgBlurInput = studio.querySelector<HTMLInputElement>(
    "[data-role=cosmetics-bg-blur]",
  );
  const bgBlurVal = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-bg-blur-val]",
  );
  const previewAvatar = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-preview-avatar]",
  )!;
  const previewImg = studio.querySelector<HTMLImageElement>(
    "[data-role=cosmetics-preview-img]",
  )!;
  const previewName = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-preview-name]",
  )!;
  const previewHandle = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-preview-handle]",
  )!;
  const previewFlair = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-preview-flair]",
  )!;
  const flairInput = studio.querySelector<HTMLInputElement>(
    "[data-role=cosmetics-flair]",
  )!;
  const colorInput = studio.querySelector<HTMLInputElement>(
    "[data-role=cosmetics-color]",
  )!;
  const colorClearBtn = studio.querySelector<HTMLButtonElement>(
    "[data-role=cosmetics-color-clear]",
  )!;
  const saveBtn = studio.querySelector<HTMLButtonElement>(
    "[data-role=cosmetics-save]",
  )!;
  const resetBtn = studio.querySelector<HTMLButtonElement>(
    "[data-role=cosmetics-reset]",
  )!;
  const statusEl = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-status]",
  )!;

  const frameBtns = [
    ...studio.querySelectorAll<HTMLButtonElement>("[data-frame]"),
  ];
  const gradBtns = [
    ...studio.querySelectorAll<HTMLButtonElement>("[data-name-grad]"),
  ];
  const themeBtns = [
    ...studio.querySelectorAll<HTMLButtonElement>("[data-theme-id]"),
  ];
  const effectBtns = [
    ...studio.querySelectorAll<HTMLButtonElement>("[data-effect-id]"),
  ];
  const tierPill = studio.querySelector<HTMLElement>(
    "[data-role=cosmetics-tier-pill]",
  );
  const trialBanner = studio.querySelector<HTMLElement>(
    "[data-role=trial-banner]",
  );
  const trialTitle = studio.querySelector<HTMLElement>(
    "[data-role=trial-banner-title]",
  );
  const trialDesc = studio.querySelector<HTMLElement>(
    "[data-role=trial-banner-desc]",
  );
  const trialStartBtn = studio.querySelector<HTMLButtonElement>(
    "[data-role=trial-start-btn]",
  );

  const state: UserCosmetics = {
    frame: "none",
    profileTheme: "default",
    profileEffect: "none",
    nameGradient: "none",
    accentColor: null,
    flair: null,
    bgOpacity: 0.4,
    bgBlur: 0,
  };
  let currentBgUrl: string | null = null;

  const syncPreview = () => {
    for (const btn of frameBtns) {
      btn.classList.toggle("is-active", btn.dataset.frame === state.frame);
    }
    for (const btn of gradBtns) {
      btn.classList.toggle(
        "is-active",
        btn.dataset.nameGrad === (state.nameGradient ?? "none"),
      );
    }
    for (const btn of themeBtns) {
      btn.classList.toggle(
        "is-active",
        btn.dataset.themeId === state.profileTheme,
      );
    }
    for (const btn of effectBtns) {
      btn.classList.toggle(
        "is-active",
        btn.dataset.effectId === state.profileEffect,
      );
    }
    applyNameGradient(previewName, state);

    if (state.frame !== "none") {
      previewAvatar.dataset.avatarFrame = state.frame;
    } else {
      delete previewAvatar.dataset.avatarFrame;
    }

    if (state.profileTheme !== "default") {
      previewCard.dataset.profileTheme = state.profileTheme;
    } else {
      delete previewCard.dataset.profileTheme;
    }

    if (state.profileEffect !== "none") {
      previewEffect.dataset.effect = state.profileEffect;
    } else {
      delete previewEffect.dataset.effect;
    }

    if (state.accentColor) {
      previewCard.style.setProperty("--profile-accent", state.accentColor);
      previewAvatar.style.setProperty("--frame-accent", state.accentColor);
      previewFlair.style.setProperty("--flair-accent", state.accentColor);
    } else {
      previewCard.style.removeProperty("--profile-accent");
      previewAvatar.style.removeProperty("--frame-accent");
      previewFlair.style.removeProperty("--flair-accent");
    }

    if (state.flair) {
      previewFlair.textContent = state.flair;
      previewFlair.hidden = false;
    } else {
      previewFlair.hidden = true;
    }

    const op = state.bgOpacity ?? 0.4;
    const blur = state.bgBlur ?? 0;
    if (bgOpacityVal) bgOpacityVal.textContent = `${Math.round(op * 100)}%`;
    if (bgBlurVal) bgBlurVal.textContent = `${blur}px`;
    if (previewBg) {
      if (currentBgUrl) {
        previewBg.style.backgroundImage = `url("${currentBgUrl}")`;
        previewBg.style.opacity = String(op);
        previewBg.style.filter = blur > 0 ? `blur(${blur}px)` : "none";
        previewBg.hidden = false;
      } else {
        previewBg.style.backgroundImage = "";
        previewBg.hidden = true;
      }
    }
    if (bgRemoveBtn) {
      bgRemoveBtn.hidden = !currentBgUrl || !getAccount()?.verified;
    }
  };

  for (const btn of frameBtns) {
    btn.addEventListener("click", () => {
      state.frame = (btn.dataset.frame as AvatarFrameId) || "none";
      syncPreview();
    });
  }
  for (const btn of gradBtns) {
    btn.addEventListener("click", () => {
      state.nameGradient = (btn.dataset.nameGrad as NameGradientId) || "none";
      syncPreview();
    });
  }
  for (const btn of themeBtns) {
    btn.addEventListener("click", () => {
      state.profileTheme = (btn.dataset.themeId as ProfileThemeId) || "default";
      syncPreview();
    });
  }
  for (const btn of effectBtns) {
    btn.addEventListener("click", () => {
      state.profileEffect = (btn.dataset.effectId as ProfileEffectId) || "none";
      syncPreview();
    });
  }
  flairInput.addEventListener("input", () => {
    state.flair = flairInput.value.trim().slice(0, 16) || null;
    syncPreview();
  });
  colorInput.addEventListener("input", () => {
    state.accentColor = colorInput.value;
    syncPreview();
  });
  colorClearBtn.addEventListener("click", () => {
    state.accentColor = null;
    colorInput.value = "#003d84";
    syncPreview();
  });

  bgOpacityInput?.addEventListener("input", () => {
    state.bgOpacity = Math.min(
      0.85,
      Math.max(0.15, Number(bgOpacityInput.value) / 100),
    );
    syncPreview();
  });

  bgBlurInput?.addEventListener("input", () => {
    state.bgBlur = Math.min(16, Math.max(0, Number(bgBlurInput.value)));
    syncPreview();
  });

  bgUploadBtn?.addEventListener("click", () => {
    if (!getAccount()?.verified) {
      setStatus(statusEl, "自定义全屏主页背景仅限蓝勾认证用户使用");
      return;
    }
    bgInput?.click();
  });

  bgInput?.addEventListener("change", async () => {
    const file = bgInput.files?.[0];
    bgInput.value = "";
    if (!file) return;
    if (bgUploadBtn) bgUploadBtn.disabled = true;
    setStatus(statusEl, "正在上传全屏背景图…");
    try {
      await uploadProfileBg(file, (pct) => {
        setStatus(statusEl, `正在上传全屏背景图 ${pct}%…`);
      });
      const updated = await hydrateSession(true);
      currentBgUrl = updated?.profileBgUrl
        ? updated.profileBgUrl.startsWith("/")
          ? apiEndpoint(updated.profileBgUrl)
          : updated.profileBgUrl
        : null;
      setStatus(statusEl, "全屏背景图已生效 ✓ 前往个人主页即可查看");
      syncPreview();
    } catch (error) {
      setStatus(
        statusEl,
        error instanceof Error ? error.message : "背景图上传失败",
      );
    } finally {
      if (bgUploadBtn) bgUploadBtn.disabled = !getAccount()?.verified;
    }
  });

  bgRemoveBtn?.addEventListener("click", async () => {
    bgRemoveBtn.disabled = true;
    setStatus(statusEl, "正在移除背景图…");
    try {
      await removeProfileBg();
      await hydrateSession(true);
      currentBgUrl = null;
      setStatus(statusEl, "已移除全屏背景图 ✓");
      syncPreview();
    } catch (error) {
      setStatus(
        statusEl,
        error instanceof Error ? error.message : "移除背景图失败",
      );
    } finally {
      bgRemoveBtn.disabled = false;
    }
  });

  const activateTrial = async () => {
    if (trialStartBtn) trialStartBtn.disabled = true;
    setStatus(statusEl, "正在为你开启 7 天完整免费试用…");
    try {
      await startFreeTrial();
      await hydrateSession(true);
      hydrate();
      setStatus(
        statusEl,
        "已开启 7 天完整认证试用 ✓ 蓝勾与全部创作者特权已生效",
      );
    } catch (error) {
      setStatus(
        statusEl,
        error instanceof Error ? error.message : "开启试用失败",
      );
    } finally {
      if (trialStartBtn) trialStartBtn.disabled = false;
    }
  };

  trialStartBtn?.addEventListener("click", () => void activateTrial());

  const formatTrialRemaining = (endsAt: string): string => {
    const diff = Date.parse(endsAt) - Date.now();
    if (!Number.isFinite(diff) || diff <= 0) return t("即将到期");
    const hours = Math.floor(diff / 3_600_000);
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    if (days > 0) return t(`剩余 ${days} 天 ${remHours} 小时`);
    return t(`剩余 ${Math.max(1, hours)} 小时`);
  };

  const hydrate = () => {
    const account = getAccount();
    const verified = Boolean(account?.verified);
    if (account) {
      previewName.textContent = account.profile.name;
      previewHandle.textContent = `@${account.profile.handle}`;
      previewAvatar.setAttribute(
        "style",
        avatarGradient(account.profile.handle),
      );
      previewImg.src = account.avatarUrl
        ? account.avatarUrl.startsWith("/")
          ? apiEndpoint(account.avatarUrl)
          : account.avatarUrl
        : "/user.avif";
      const current = account.cosmetics;
      state.frame = current?.frame ?? "none";
      state.profileTheme = current?.profileTheme ?? "default";
      state.profileEffect = current?.profileEffect ?? "none";
      state.nameGradient = current?.nameGradient ?? "none";
      state.accentColor = current?.accentColor ?? null;
      state.flair = current?.flair ?? null;
      state.bgOpacity = current?.bgOpacity ?? 0.4;
      state.bgBlur = current?.bgBlur ?? 0;
      currentBgUrl = account.profileBgUrl
        ? account.profileBgUrl.startsWith("/")
          ? apiEndpoint(account.profileBgUrl)
          : account.profileBgUrl
        : null;
      flairInput.value = state.flair ?? "";
      colorInput.value = state.accentColor ?? "#003d84";
      if (bgOpacityInput) {
        bgOpacityInput.value = String(
          Math.round((state.bgOpacity ?? 0.4) * 100),
        );
      }
      if (bgBlurInput) {
        bgBlurInput.value = String(state.bgBlur ?? 0);
      }
    }
    if (tierPill) {
      tierPill.textContent = account?.trialActive ? "TRIAL 7D" : "VERIFIED";
    }
    if (trialBanner) {
      if (account?.trialActive && account.trialEndsAt) {
        trialBanner.hidden = false;
        if (trialTitle) {
          trialTitle.textContent = `${t("7 天完整认证试用中")} · ${formatTrialRemaining(account.trialEndsAt)}`;
        }
        if (trialDesc) {
          trialDesc.textContent = t(
            "你当前已解锁蓝勾标识、动态头像、渐变昵称、全屏背景、5000 字 Markdown 长文、100 MB 原画上传与创作者数据仪表板，到期后自动收回。",
          );
        }
        if (trialStartBtn) trialStartBtn.hidden = true;
      } else if (account?.trialEligible) {
        trialBanner.hidden = false;
        if (trialTitle)
          trialTitle.textContent = t("免费试穿满意？一键开启 7 天完整认证试用");
        if (trialDesc) {
          trialDesc.textContent = t(
            "每个账号可免费完整体验 7 天（含蓝勾、动态头像、渐变昵称、5000 字长文、100 MB 原画与创作者数据），到期自动收回，无任何扣费。",
          );
        }
        if (trialStartBtn) trialStartBtn.hidden = false;
      } else {
        trialBanner.hidden = true;
      }
    }
    saveBtn.disabled = !verified && !account?.trialEligible;
    saveBtn.textContent =
      !verified && account?.trialEligible
        ? t("开启 7 天试用并保存")
        : t("保存装扮");
    resetBtn.disabled = !verified;
    if (bgUploadBtn) bgUploadBtn.disabled = !verified;
    gateHint.textContent = t(
      verified
        ? "你已解锁全部认证与创作者特权，可自由组合动态头像（GIF / APNG / 动态 WebP）、渐变昵称、动态头像框、全屏背景与氛围特效。"
        : "当前可免费试穿所有装扮与渐变昵称实时预览；满意后点击下方按钮即可免费开启 7 天完整体验。",
    );
    syncPreview();
  };

  saveBtn.addEventListener("click", async () => {
    const account = getAccount();
    if (!account) return;
    saveBtn.disabled = true;
    try {
      if (!account.verified && account.trialEligible) {
        setStatus(statusEl, "正在为你开启 7 天免费试用并保存装扮…");
        await startFreeTrial();
      } else {
        setStatus(statusEl, "正在保存装扮…");
      }
      await updateCosmetics({ ...state });
      await hydrateSession(true);
      hydrate();
      setStatus(statusEl, "专属装扮已保存 ✓ 前往个人主页即可查看效果");
      setTimeout(() => setStatus(statusEl, ""), 2800);
    } catch (error) {
      setStatus(
        statusEl,
        error instanceof Error ? error.message : "保存失败，请重试",
      );
    } finally {
      const latest = getAccount();
      saveBtn.disabled = !latest?.verified && !latest?.trialEligible;
    }
  });

  resetBtn.addEventListener("click", async () => {
    state.frame = "none";
    state.profileTheme = "default";
    state.profileEffect = "none";
    state.nameGradient = "none";
    state.accentColor = null;
    state.flair = null;
    flairInput.value = "";
    colorInput.value = "#003d84";
    syncPreview();
    if (!getAccount()?.verified) return;
    resetBtn.disabled = true;
    try {
      await updateCosmetics({ ...state });
      setStatus(statusEl, "已恢复默认外观 ✓");
    } catch (error) {
      setStatus(statusEl, error instanceof Error ? error.message : "恢复失败");
    } finally {
      resetBtn.disabled = !getAccount()?.verified;
    }
  });

  hydrate();
  void hydrateSession().then(hydrate);
}
