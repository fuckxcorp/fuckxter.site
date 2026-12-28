import { requestSecurityProof } from "./security-proof";
import { confirmTranslated, getLocale, t } from "../i18n";
import {
  addMutedWord,
  beginTwoFactor,
  changeEmail,
  changePassword,
  confirmTwoFactor,
  deleteAccount,
  deleteMutedWord,
  deletePasskey,
  generateRecoveryCodes,
  listMutedWords,
  listPasskeys,
  listSessions,
  registerPasskey,
  renamePasskey,
  revokeOtherSessions,
  revokeSession,
  setDmPolicy,
  setListPrivacy,
} from "../accounts/auth";
import { apiEndpoint } from "../core/http";
import { setLocalMutedWords } from "../core/muted-words";
import {
  downloadRecoveryCodes,
  setStatus,
  type SettingsContext,
} from "./shared";
import { isValidEmail } from "../core/validation";
import { defaultPasskeyName, isPasskeySupported } from "../core/webauthn";
import type { DmPolicy, ListVisibility, PasskeyItem } from "../core/types";

export function mountSecuritySettings(
  root: HTMLElement,
  context: SettingsContext,
): void {
  const securityPane = root.querySelector<HTMLElement>(
    "[data-settings-pane=security]",
  )!;

  const layoutSecurityMasonry = () => {
    const formGroups = [
      ...securityPane.querySelectorAll<HTMLElement>(".security-forms"),
    ];
    if (formGroups.length === 0) return;

    const cards = formGroups.flatMap((group) => [
      ...group.querySelectorAll<HTMLElement>(":scope > .fieldset"),
    ]);
    const masonry = document.createElement("div");
    masonry.className = "security-masonry";
    const columns = [0, 1].map(() => {
      const column = document.createElement("div");
      column.className = "security-column";
      masonry.append(column);
      return column;
    });
    // 先挂载到 DOM 再逐张放入卡片，offsetHeight 才能读到真实列高
    securityPane.insertBefore(masonry, formGroups[0]);

    const trackedHeights = columns.map(() => 0);
    const pickShortestColumn = () => {
      let bestIndex = 0;
      let bestHeight = columns[0].offsetHeight || trackedHeights[0];
      for (let i = 1; i < columns.length; i++) {
        const height = columns[i].offsetHeight || trackedHeights[i];
        if (height < bestHeight) {
          bestHeight = height;
          bestIndex = i;
        }
      }
      return bestIndex;
    };

    for (const card of cards) {
      const columnIndex = pickShortestColumn();
      columns[columnIndex].append(card);
      trackedHeights[columnIndex] += card.getBoundingClientRect().height;
    }

    formGroups.forEach((group) => group.remove());
  };

  const emailForm = root.querySelector<HTMLFormElement>(
    "[data-role=email-form]",
  )!;
  const emailStatus = emailForm.querySelector<HTMLElement>(".form-status")!;

  // 隐私与互动权限：改完立刻生效，不用点保存
  const dmForm = root.querySelector<HTMLElement>("[data-role=dm-policy-form]")!;
  const dmSelect = dmForm.querySelector<HTMLSelectElement>(
    "[data-role=dm-policy]",
  )!;
  const followVisSelect = dmForm.querySelector<HTMLSelectElement>(
    "[data-role=follow-list-visibility]",
  );
  const likesVisSelect = dmForm.querySelector<HTMLSelectElement>(
    "[data-role=likes-visibility]",
  );
  const onlineVisSelect = dmForm.querySelector<HTMLSelectElement>(
    "[data-role=online-status-visibility]",
  );
  const readReceiptsCheckbox = dmForm.querySelector<HTMLInputElement>(
    "[data-role=dm-read-receipts]",
  );
  const dmStatus = dmForm.querySelector<HTMLElement>(
    "[data-role=dm-policy-status]",
  )!;

  const fillDmPolicy = () => {
    const acc = context.getAccount();
    dmSelect.value = acc?.dmPolicy ?? "everyone";
    if (followVisSelect) {
      followVisSelect.value = acc?.followListVisibility ?? "everyone";
    }
    if (likesVisSelect) {
      likesVisSelect.value = acc?.likesVisibility ?? "everyone";
    }
    if (onlineVisSelect) {
      onlineVisSelect.value = acc?.onlineStatusVisibility ?? "everyone";
    }
    if (readReceiptsCheckbox) {
      readReceiptsCheckbox.checked = acc?.dmReadReceipts !== false;
    }
  };

  dmSelect.addEventListener("change", async () => {
    if (!context.getAccount()) return;
    const next = dmSelect.value as DmPolicy;
    dmSelect.disabled = true;
    try {
      const account = await setDmPolicy(next);
      context.setAccount(account);
      setStatus(dmStatus, "私信权限已更新 ✓");
      setTimeout(() => setStatus(dmStatus, ""), 1500);
    } catch (error) {
      fillDmPolicy();
      setStatus(dmStatus, error instanceof Error ? error.message : "更新失败");
    } finally {
      dmSelect.disabled = false;
    }
  });

  const bindListPrivacySelect = (
    select: HTMLSelectElement | null,
    field:
      "followListVisibility" | "likesVisibility" | "onlineStatusVisibility",
    okLabel: string,
  ) => {
    if (!select) return;
    select.addEventListener("change", async () => {
      if (!context.getAccount()) return;
      const next = select.value as ListVisibility;
      select.disabled = true;
      try {
        const account = await setListPrivacy({ [field]: next });
        context.setAccount(account);
        setStatus(dmStatus, okLabel);
        setTimeout(() => setStatus(dmStatus, ""), 1500);
      } catch (error) {
        fillDmPolicy();
        setStatus(
          dmStatus,
          error instanceof Error ? error.message : "更新失败",
        );
      } finally {
        select.disabled = false;
      }
    });
  };

  bindListPrivacySelect(
    followVisSelect,
    "followListVisibility",
    "关注 / 粉丝列表隐私已更新 ✓",
  );
  bindListPrivacySelect(
    likesVisSelect,
    "likesVisibility",
    "喜欢列表隐私已更新 ✓",
  );
  bindListPrivacySelect(
    onlineVisSelect,
    "onlineStatusVisibility",
    "在线状态隐私已更新 ✓",
  );

  readReceiptsCheckbox?.addEventListener("change", async () => {
    if (!context.getAccount()) return;
    const next = readReceiptsCheckbox.checked;
    readReceiptsCheckbox.disabled = true;
    try {
      const account = await setListPrivacy({ dmReadReceipts: next });
      context.setAccount(account);
      setStatus(
        dmStatus,
        next ? "已开启私信已读回执 ✓" : "已关闭私信已读回执 ✓",
      );
      setTimeout(() => setStatus(dmStatus, ""), 1500);
    } catch (error) {
      fillDmPolicy();
      setStatus(dmStatus, error instanceof Error ? error.message : "更新失败");
    } finally {
      readReceiptsCheckbox.disabled = false;
    }
  });

  fillDmPolicy();

  const fillEmailHint = () => {
    const account = context.getAccount();
    const hint = root.querySelector<HTMLElement>("[data-role=current-email]")!;
    if (account) hint.textContent = account.profile.email;
  };

  emailForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!context.getAccount()) return;
    const data = new FormData(emailForm);
    const email = String(data.get("email") ?? "").trim();
    const emailInput =
      emailForm.querySelector<HTMLInputElement>("[name=email]")!;
    if (!isValidEmail(email)) {
      emailInput.setAttribute("aria-invalid", "true");
      setStatus(emailStatus, "请输入有效的邮箱地址");
      emailInput.focus();
      return;
    }
    emailInput.removeAttribute("aria-invalid");
    const button = emailForm.querySelector<HTMLButtonElement>(".primary-btn")!;
    button.disabled = true;
    try {
      const account = await changeEmail({
        email,
        password: String(data.get("password") ?? ""),
      });
      context.setAccount(account);
      emailForm.reset();
      fillEmailHint();
      setStatus(emailStatus, "邮箱已更新 ✓");
      setTimeout(() => setStatus(emailStatus, ""), 1500);
    } catch (error) {
      setStatus(
        emailStatus,
        error instanceof Error ? error.message : "更新失败",
      );
    } finally {
      button.disabled = false;
    }
  });

  const passwordForm = root.querySelector<HTMLFormElement>(
    "[data-role=password-form]",
  )!;
  const passwordStatus =
    passwordForm.querySelector<HTMLElement>(".form-status")!;

  passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!context.getAccount()) return;
    const data = new FormData(passwordForm);
    const next = String(data.get("next") ?? "");
    if (next !== String(data.get("confirm") ?? "")) {
      setStatus(passwordStatus, "两次输入的新密码不一致");
      return;
    }
    const button =
      passwordForm.querySelector<HTMLButtonElement>(".primary-btn")!;
    button.disabled = true;
    try {
      await changePassword({
        current: String(data.get("current") ?? ""),
        next,
      });
      passwordForm.reset();
      setStatus(passwordStatus, "密码已更新 ✓");
      setTimeout(() => setStatus(passwordStatus, ""), 1500);
    } catch (error) {
      setStatus(
        passwordStatus,
        error instanceof Error ? error.message : "更新失败",
      );
    } finally {
      button.disabled = false;
    }
  });

  const tfaStatus = root.querySelector<HTMLElement>("[data-role=tfa-status]")!;
  const tfaOff = root.querySelector<HTMLElement>("[data-role=tfa-off]")!;
  const tfaSetup = root.querySelector<HTMLElement>("[data-role=tfa-setup]")!;
  const tfaManage = root.querySelector<HTMLElement>("[data-role=tfa-manage]")!;

  const renderTfa = () => {
    const account = context.getAccount();
    if (!account) return;
    tfaStatus.textContent = account.twoFactorEnabled
      ? ""
      : "未开启。开启后登录时需要验证器 App 的动态验证码。";
    tfaStatus.hidden = Boolean(account.twoFactorEnabled);
    tfaOff.hidden = Boolean(account.twoFactorEnabled);
    tfaManage.hidden = !account.twoFactorEnabled;
    tfaSetup.hidden = true;
    setStatus(root.querySelector<HTMLElement>("[data-role=tfa-secret]"), "");
  };

  let tfaBusy = false;
  const startTfaSetup = async () => {
    if (tfaBusy) return;
    tfaBusy = true;
    try {
      const proof = await requestSecurityProof();
      if (!proof) return;
      const { secret } = await beginTwoFactor(proof);
      setStatus(
        root.querySelector<HTMLElement>("[data-role=tfa-secret]"),
        secret,
      );
      tfaStatus.hidden = true;
      tfaOff.hidden = true;
      tfaManage.hidden = true;
      tfaSetup.hidden = false;
      setStatus(
        root.querySelector<HTMLElement>("[data-role=tfa-setup-status]"),
        "",
      );
    } catch (error) {
      tfaStatus.hidden = false;
      tfaStatus.textContent =
        error instanceof Error ? error.message : "初始化失败";
    } finally {
      tfaBusy = false;
    }
  };

  root
    .querySelector<HTMLButtonElement>("[data-role=tfa-start]")!
    .addEventListener("click", startTfaSetup);

  root
    .querySelector<HTMLButtonElement>("[data-role=tfa-replace]")!
    .addEventListener("click", startTfaSetup);

  root
    .querySelector<HTMLButtonElement>("[data-role=tfa-cancel]")!
    .addEventListener("click", renderTfa);

  root
    .querySelector<HTMLButtonElement>("[data-role=tfa-confirm]")!
    .addEventListener("click", async () => {
      const code = root
        .querySelector<HTMLInputElement>("[data-role=tfa-code]")!
        .value.trim();
      const setupStatus = root.querySelector<HTMLElement>(
        "[data-role=tfa-setup-status]",
      )!;
      try {
        const account = await confirmTwoFactor(code);
        context.setAccount(account);
        renderTfa();
        renderRecovery();
      } catch (error) {
        setStatus(
          setupStatus,
          error instanceof Error ? error.message : "验证失败",
        );
      }
    });

  const recoveryBox = root.querySelector<HTMLElement>(
    "[data-role=recovery-box]",
  )!;
  const recoveryHint = root.querySelector<HTMLElement>(
    "[data-role=recovery-hint]",
  )!;
  const recoveryGenerate = root.querySelector<HTMLButtonElement>(
    "[data-role=recovery-generate]",
  )!;
  const recoverySummary = root.querySelector<HTMLElement>(
    "[data-role=recovery-summary]",
  )!;
  const recoveryReplace = root.querySelector<HTMLButtonElement>(
    "[data-role=recovery-replace]",
  )!;

  const renderRecovery = (showCodes = false) => {
    const account = context.getAccount();
    if (!account) return;
    const recoveryCount = account.recoveryCodeCount;
    const usedUp = account.twoFactorEnabled && recoveryCount === 0;
    recoveryBox.hidden = !showCodes;
    recoveryHint.hidden = account.twoFactorEnabled;
    recoverySummary.hidden = !account.twoFactorEnabled;
    recoverySummary.classList.toggle("is-warning", usedUp);
    recoveryReplace.hidden = recoveryCount === 0;
    recoveryGenerate.hidden = false;
    recoveryGenerate.disabled = !account.twoFactorEnabled || recoveryCount > 0;
    root.querySelector<HTMLElement>("[data-role=recovery-count]")!.textContent =
      t(
        usedUp
          ? "恢复密钥已用完，请立即重新生成"
          : `当前已生成 ${recoveryCount} 个恢复密钥`,
      );
  };

  const replaceRecoveryCodes = async () => {
    recoveryGenerate.disabled = true;
    recoveryReplace.disabled = true;
    try {
      const proof = await requestSecurityProof();
      if (!proof) return;
      const result = await generateRecoveryCodes(proof);
      root
        .querySelector<HTMLElement>("[data-role=recovery-list]")!
        .replaceChildren(
          ...result.codes.map((code) => {
            const item = document.createElement("li");
            item.textContent = code;
            return item;
          }),
        );
      const account = context.getAccount();
      if (account) {
        context.setAccount({
          ...account,
          recoveryCodeCount: result.recoveryCodeCount,
        });
      }
      renderRecovery(true);
    } catch (error) {
      setStatus(
        root.querySelector<HTMLElement>("[data-role=recovery-status]"),
        error instanceof Error ? error.message : "生成失败",
      );
    } finally {
      const account = context.getAccount();
      recoveryGenerate.disabled =
        !account?.twoFactorEnabled || account.recoveryCodeCount > 0;
      recoveryReplace.disabled = false;
    }
  };

  recoveryGenerate.addEventListener("click", replaceRecoveryCodes);
  recoveryReplace.addEventListener("click", replaceRecoveryCodes);

  root
    .querySelector<HTMLButtonElement>("[data-role=recovery-copy]")!
    .addEventListener("click", async (event) => {
      const codes = [
        ...root.querySelectorAll<HTMLElement>("[data-role=recovery-list] li"),
      ].map((item) => item.textContent ?? "");
      try {
        await navigator.clipboard.writeText(codes.join("\n"));
        const button = event.currentTarget as HTMLButtonElement;
        button.textContent = "已复制 ✓";
        setTimeout(() => {
          button.textContent = "复制全部";
        }, 1500);
      } catch {}
    });

  root
    .querySelector<HTMLButtonElement>("[data-role=recovery-download]")!
    .addEventListener("click", () => {
      const codes = [
        ...root.querySelectorAll<HTMLElement>("[data-role=recovery-list] li"),
      ].map((item) => item.textContent ?? "");
      if (codes.length > 0) downloadRecoveryCodes(codes);
    });

  const deleteButton = root.querySelector<HTMLButtonElement>(
    "[data-role=account-delete]",
  );
  const deleteStatus = root.querySelector<HTMLElement>(
    "[data-role=account-delete-status]",
  );
  deleteButton?.addEventListener("click", async () => {
    if (
      !confirmTranslated(
        "确定要删除账号吗？3 天内登录回来可以取消，超过 3 天账号和数据会被永久删除。",
      )
    ) {
      return;
    }
    deleteButton.disabled = true;
    setStatus(deleteStatus, "处理中…");
    try {
      await deleteAccount();
      location.href = "/";
    } catch (error) {
      deleteButton.disabled = false;
      setStatus(
        deleteStatus,
        error instanceof Error ? error.message : "删除失败，请稍后重试。",
      );
    }
  });

  const passkeySection = root.querySelector<HTMLElement>(
    "[data-role=passkey-section]",
  );
  const passkeyNameInput = root.querySelector<HTMLInputElement>(
    "[data-role=passkey-name]",
  );
  const passkeyAddBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=passkey-add]",
  );
  const passkeyStatus = root.querySelector<HTMLElement>(
    "[data-role=passkey-status]",
  );
  const passkeyList = root.querySelector<HTMLElement>(
    "[data-role=passkey-list]",
  );

  const formatPasskeyDate = (iso: string): string => {
    try {
      return new Date(iso).toLocaleDateString(getLocale(), {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
    } catch {
      return iso.slice(0, 10);
    }
  };

  const transportLabel = (transports: string[]): string => {
    if (transports.includes("internal") && transports.includes("hybrid")) {
      return t("本机生物识别 / 云同步");
    }
    if (transports.includes("internal")) return t("本机生物识别");
    if (transports.includes("hybrid")) return t("跨设备通行密钥");
    if (
      transports.includes("usb") ||
      transports.includes("nfc") ||
      transports.includes("ble")
    ) {
      return t("安全密钥");
    }
    return t("通行密钥");
  };

  const renderPasskeyList = (items: PasskeyItem[]) => {
    if (!passkeyList) return;
    if (items.length === 0) {
      const empty = document.createElement("p");
      empty.className = "passkey-empty";
      empty.textContent = t(
        "暂未绑定通行密钥。绑定后可在登录页直接一键免密登录。",
      );
      passkeyList.replaceChildren(empty);
      return;
    }

    passkeyList.replaceChildren(
      ...items.map((item) => {
        const row = document.createElement("div");
        row.className = "passkey-item";

        const info = document.createElement("div");
        info.className = "passkey-item-info";

        const head = document.createElement("div");
        head.className = "passkey-item-head";
        const nameEl = document.createElement("strong");
        nameEl.className = "passkey-item-name";
        nameEl.textContent = item.name;
        const badge = document.createElement("span");
        badge.className = "passkey-item-badge";
        badge.textContent = transportLabel(item.transports);
        head.append(nameEl, badge);

        const meta = document.createElement("span");
        meta.className = "passkey-item-meta";
        const createdText = `${t("添加于")} ${formatPasskeyDate(item.createdAt)}`;
        const usedText = item.lastUsedAt
          ? ` · ${t("最近使用")} ${formatPasskeyDate(item.lastUsedAt)}`
          : ` · ${t("尚未使用")}`;
        meta.textContent = `${createdText}${usedText}`;

        info.append(head, meta);

        const actions = document.createElement("div");
        actions.className = "passkey-item-actions";

        const renameBtn = document.createElement("button");
        renameBtn.type = "button";
        renameBtn.className = "passkey-mini-btn";
        renameBtn.textContent = t("重命名");
        renameBtn.addEventListener("click", async () => {
          const nextName = window.prompt(t("输入新的设备名称"), item.name);
          if (nextName === null) return;
          const clean = nextName.trim();
          if (!clean || clean === item.name) return;
          renameBtn.disabled = true;
          try {
            await renamePasskey(item.id, clean);
            setStatus(passkeyStatus, "已更新通行密钥名称 ✓");
            await loadPasskeys();
          } catch (error) {
            setStatus(
              passkeyStatus,
              error instanceof Error ? error.message : "重命名失败",
            );
          } finally {
            renameBtn.disabled = false;
          }
        });

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "passkey-mini-btn is-danger";
        deleteBtn.textContent = t("移除");
        deleteBtn.addEventListener("click", async () => {
          if (
            !confirmTranslated(
              `确定移除通行密钥「${item.name}」吗？移除后该设备将无法用于免密登录。`,
            )
          ) {
            return;
          }
          deleteBtn.disabled = true;
          try {
            await deletePasskey(item.id);
            setStatus(passkeyStatus, "已移除通行密钥 ✓");
            await loadPasskeys();
          } catch (error) {
            deleteBtn.disabled = false;
            setStatus(
              passkeyStatus,
              error instanceof Error ? error.message : "移除失败",
            );
          }
        });

        actions.append(renameBtn, deleteBtn);
        row.append(info, actions);
        return row;
      }),
    );
  };

  const loadPasskeys = async () => {
    if (!passkeyList) return;
    try {
      const items = await listPasskeys();
      renderPasskeyList(items);
    } catch (error) {
      setStatus(
        passkeyStatus,
        error instanceof Error ? error.message : "加载通行密钥失败",
      );
    }
  };

  if (passkeySection && passkeyNameInput && passkeyAddBtn) {
    passkeyNameInput.value = defaultPasskeyName();
    if (!isPasskeySupported()) {
      passkeyAddBtn.disabled = true;
      setStatus(
        passkeyStatus,
        "当前浏览器或环境暂不支持通行密钥（请使用 HTTPS 或现代浏览器）。",
      );
    } else {
      passkeyAddBtn.addEventListener("click", async () => {
        passkeyAddBtn.disabled = true;
        setStatus(passkeyStatus, "请在系统弹窗中完成生物识别或安全密钥验证…");
        try {
          const name = passkeyNameInput.value.trim() || defaultPasskeyName();
          await registerPasskey(name);
          setStatus(passkeyStatus, "通行密钥绑定成功 ✓");
          passkeyNameInput.value = defaultPasskeyName();
          await loadPasskeys();
          setTimeout(() => setStatus(passkeyStatus, ""), 2400);
        } catch (error) {
          setStatus(
            passkeyStatus,
            error instanceof Error ? error.message : "绑定通行密钥失败",
          );
        } finally {
          passkeyAddBtn.disabled = false;
        }
      });
    }
    void loadPasskeys();
  }

  // ── 活跃登录设备管理 ──
  const sessionList = root.querySelector<HTMLElement>(
    "[data-role=session-list]",
  );
  const revokeOthersBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=sessions-revoke-others]",
  );
  const sessionsStatus = root.querySelector<HTMLElement>(
    "[data-role=sessions-status]",
  );

  const loadSessions = async () => {
    if (!sessionList) return;
    try {
      const items = await listSessions();
      const othersCount = items.filter((s) => !s.isCurrent).length;
      if (revokeOthersBtn) revokeOthersBtn.disabled = othersCount === 0;
      if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "passkey-empty";
        empty.textContent = t("暂无活跃会话。");
        sessionList.replaceChildren(empty);
        return;
      }
      sessionList.replaceChildren(
        ...items.map((item) => {
          const row = document.createElement("div");
          row.className = "passkey-item";
          const info = document.createElement("div");
          info.className = "passkey-item-info";
          const head = document.createElement("div");
          head.className = "passkey-item-head";
          const nameEl = document.createElement("strong");
          nameEl.className = "passkey-item-name";
          nameEl.textContent = item.deviceLabel;
          head.append(nameEl);
          if (item.isCurrent) {
            const badge = document.createElement("span");
            badge.className = "passkey-item-badge";
            badge.textContent = t("当前设备");
            head.append(badge);
          }
          const meta = document.createElement("span");
          meta.className = "passkey-item-meta";
          const metaParts: string[] = [];
          if (item.ipAddress) {
            const loc = item.ipLocation ? ` (${item.ipLocation})` : "";
            metaParts.push(`IP ${item.ipAddress}${loc}`);
          }
          metaParts.push(`${t("登录于")} ${formatPasskeyDate(item.createdAt)}`);
          meta.textContent = metaParts.join(" · ");
          if (item.userAgent) {
            meta.title = item.userAgent;
          }
          info.append(head, meta);

          const actions = document.createElement("div");
          actions.className = "passkey-item-actions";
          if (!item.isCurrent) {
            const kickBtn = document.createElement("button");
            kickBtn.type = "button";
            kickBtn.className = "passkey-mini-btn is-danger";
            kickBtn.textContent = t("下线");
            kickBtn.addEventListener("click", async () => {
              kickBtn.disabled = true;
              try {
                await revokeSession(item.id);
                setStatus(sessionsStatus, "已将该设备踢下线 ✓");
                await loadSessions();
              } catch (error) {
                kickBtn.disabled = false;
                setStatus(
                  sessionsStatus,
                  error instanceof Error ? error.message : "操作失败",
                );
              }
            });
            actions.append(kickBtn);
          }
          row.append(info, actions);
          return row;
        }),
      );
    } catch {
      setStatus(sessionsStatus, "加载活跃设备失败");
    }
  };

  revokeOthersBtn?.addEventListener("click", async () => {
    if (!confirmTranslated("确定踢出除当前设备外的所有其他登录会话吗？")) {
      return;
    }
    revokeOthersBtn.disabled = true;
    try {
      await revokeOtherSessions();
      setStatus(sessionsStatus, "已踢出其他所有设备 ✓");
      await loadSessions();
    } catch (error) {
      revokeOthersBtn.disabled = false;
      setStatus(
        sessionsStatus,
        error instanceof Error ? error.message : "操作失败",
      );
    }
  });
  void loadSessions();

  // ── 关键词屏蔽（Muted Words） ──
  const mutedInput = root.querySelector<HTMLInputElement>(
    "[data-role=muted-word-input]",
  );
  const mutedAddBtn = root.querySelector<HTMLButtonElement>(
    "[data-role=muted-word-add]",
  );
  const mutedList = root.querySelector<HTMLElement>(
    "[data-role=muted-words-list]",
  );
  const mutedStatus = root.querySelector<HTMLElement>(
    "[data-role=muted-words-status]",
  );

  const loadMutedWords = async () => {
    if (!mutedList) return;
    try {
      const items = await listMutedWords();
      setLocalMutedWords(items.map((w) => w.word));
      if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "passkey-empty";
        empty.textContent = t("暂未添加屏蔽词。");
        mutedList.replaceChildren(empty);
        return;
      }
      mutedList.replaceChildren(
        ...items.map((item) => {
          const pill = document.createElement("span");
          pill.className = "muted-word-pill";
          const txt = document.createElement("span");
          txt.textContent = item.word;
          const rm = document.createElement("button");
          rm.type = "button";
          rm.className = "muted-word-rm";
          rm.textContent = "×";
          rm.setAttribute("aria-label", t("移除"));
          rm.addEventListener("click", async () => {
            rm.disabled = true;
            try {
              await deleteMutedWord(item.id);
              await loadMutedWords();
            } catch {
              rm.disabled = false;
            }
          });
          pill.append(txt, rm);
          return pill;
        }),
      );
    } catch {
      setStatus(mutedStatus, "加载屏蔽词失败");
    }
  };

  mutedAddBtn?.addEventListener("click", async () => {
    const word = mutedInput?.value.trim() ?? "";
    if (!word) return;
    mutedAddBtn.disabled = true;
    try {
      await addMutedWord(word);
      if (mutedInput) mutedInput.value = "";
      setStatus(mutedStatus, "已添加屏蔽词 ✓");
      await loadMutedWords();
      setTimeout(() => setStatus(mutedStatus, ""), 1800);
    } catch (error) {
      setStatus(
        mutedStatus,
        error instanceof Error ? error.message : "添加失败",
      );
    } finally {
      mutedAddBtn.disabled = false;
    }
  });
  void loadMutedWords();

  // ── 个人数据导出 ──
  const exportJson = root.querySelector<HTMLAnchorElement>(
    "[data-role=export-json]",
  );
  const exportMd = root.querySelector<HTMLAnchorElement>(
    "[data-role=export-md]",
  );
  if (exportJson) exportJson.href = apiEndpoint("/me/export?format=json");
  if (exportMd) exportMd.href = apiEndpoint("/me/export?format=markdown");

  fillEmailHint();
  renderTfa();
  renderRecovery();
  layoutSecurityMasonry();
}
