import { navigate } from "astro:transitions/client";
import {
  getAccount,
  hydrateSession,
  requestAuthentication,
  startFreeTrial,
} from "../accounts/auth";
import { apiRequest } from "../core/http";
import type { Account, VerifiedStoreConfig } from "../core/types";
import { t } from "../i18n";

function formatRemaining(endsAt: string): string {
  const diff = Date.parse(endsAt) - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) return t("即将到期");
  const hours = Math.floor(diff / 3_600_000);
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  if (days > 0) return t(`剩余 ${days} 天 ${remHours} 小时`);
  return t(`剩余 ${Math.max(1, hours)} 小时`);
}

export function mountVerifiedPage(): void {
  const root = document.querySelector<HTMLElement>("[data-verified-page]");
  if (!root || root.dataset.mounted === "true") return;
  root.dataset.mounted = "true";

  root.querySelector("[data-role=back]")?.addEventListener("click", () => {
    if (history.length > 1) history.back();
    else void navigate("/");
  });

  const statusPill = root.querySelector<HTMLElement>(
    "[data-role=verified-status-pill]",
  );
  const trialBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=verified-trial-btn]",
  );
  const sponsorHeroBtn = root.querySelector<HTMLAnchorElement>(
    "[data-role=verified-sponsor-btn]",
  );
  const heroStatus = root.querySelector<HTMLElement>(
    "[data-role=verified-hero-status]",
  );
  const sponsorNoteText = root.querySelector<HTMLElement>(
    "[data-role=sponsor-note-text]",
  );
  const sponsorExternal = root.querySelector<HTMLAnchorElement>(
    "[data-role=sponsor-external-link]",
  );
  const sponsorFallback = root.querySelector<HTMLElement>(
    "[data-role=sponsor-fallback-hint]",
  );
  const redeemForm = root.querySelector<HTMLFormElement>(
    "[data-role=redeem-form]",
  );
  const redeemInput = root.querySelector<HTMLInputElement>(
    "[data-role=redeem-input]",
  );
  const redeemSubmit = root.querySelector<HTMLButtonElement>(
    "[data-role=redeem-submit]",
  );
  const redeemStatus = root.querySelector<HTMLElement>(
    "[data-role=redeem-status]",
  );

  const syncAccountUi = () => {
    const account = getAccount();
    if (!statusPill || !trialBtn) return;
    if (!account) {
      statusPill.textContent = "FXTeR VERIFIED";
      trialBtn.hidden = false;
      trialBtn.disabled = false;
      trialBtn.querySelector("span")!.textContent =
        t("登录并开启 7 天免费试用");
      return;
    }
    if (account.verified && !account.trialActive) {
      statusPill.textContent = t("已开通永久蓝勾认证");
      trialBtn.hidden = true;
      return;
    }
    if (account.trialActive && account.trialEndsAt) {
      statusPill.textContent = `${t("7 天完整试用中")} · ${formatRemaining(account.trialEndsAt)}`;
      trialBtn.hidden = true;
      return;
    }
    if (account.trialEligible) {
      statusPill.textContent = t("可免费体验 7 天");
      trialBtn.hidden = false;
      trialBtn.disabled = false;
      trialBtn.querySelector("span")!.textContent = t("免费开启 7 天完整试用");
    } else {
      statusPill.textContent = t("试用期已结束");
      trialBtn.hidden = true;
    }
  };

  trialBtn?.addEventListener("click", async () => {
    const account = getAccount();
    if (!account) {
      requestAuthentication();
      return;
    }
    trialBtn.disabled = true;
    if (heroStatus) heroStatus.textContent = t("正在开启 7 天完整认证试用…");
    try {
      await startFreeTrial();
      await hydrateSession(true);
      syncAccountUi();
      if (heroStatus) {
        heroStatus.textContent = t(
          "已成功开启 7 天完整认证试用 ✓ 蓝勾标识与全部创作者特权已生效！",
        );
      }
    } catch (error) {
      if (heroStatus) {
        heroStatus.textContent =
          error instanceof Error ? error.message : t("开启试用失败");
      }
      trialBtn.disabled = false;
    }
  });

  redeemForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const account = getAccount();
    if (!account) {
      requestAuthentication();
      return;
    }
    const code = redeemInput?.value.trim() ?? "";
    if (!code) {
      if (redeemStatus) redeemStatus.textContent = t("请输入兑换码。");
      return;
    }
    if (redeemSubmit) redeemSubmit.disabled = true;
    if (redeemStatus) redeemStatus.textContent = t("正在核验并兑换…");
    try {
      const result = await apiRequest<{
        permanent: boolean;
        durationDays: number;
        expiresAt: string | null;
        account: Account;
      }>("/me/redeem", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      await hydrateSession(true);
      syncAccountUi();
      if (redeemInput) redeemInput.value = "";
      if (redeemStatus) {
        redeemStatus.textContent = result.permanent
          ? t("兑换成功 ✓ 你的账号已永久升级为蓝勾认证用户！")
          : t(
              `兑换成功 ✓ 已增加 ${result.durationDays} 天完整蓝勾认证与创作者特权！`,
            );
      }
    } catch (error) {
      if (redeemStatus) {
        redeemStatus.textContent =
          error instanceof Error
            ? error.message
            : t("兑换失败，请检查兑换码。");
      }
    } finally {
      if (redeemSubmit) redeemSubmit.disabled = false;
    }
  });

  void hydrateSession().then(() => syncAccountUi());
  void apiRequest<{ config: VerifiedStoreConfig }>("/auth/verified-config")
    .then(({ config }) => {
      if (config.sponsorNote && sponsorNoteText) {
        sponsorNoteText.textContent = config.sponsorNote;
      }
      if (config.sponsorUrl && sponsorExternal) {
        sponsorExternal.href = config.sponsorUrl;
        sponsorExternal.hidden = false;
        if (sponsorFallback) sponsorFallback.hidden = true;
        if (sponsorHeroBtn) {
          sponsorHeroBtn.href = config.sponsorUrl;
          sponsorHeroBtn.target = "_blank";
          sponsorHeroBtn.rel = "noopener noreferrer";
          sponsorHeroBtn.querySelector("span")!.textContent =
            t("赞助获取兑换码 ↗");
        }
      }
    })
    .catch(() => {});
}
