import { navigate } from "astro:transitions/client";

export function mountHelpPage(): void {
  const root = document.querySelector<HTMLElement>("[data-help]");
  if (!root || root.dataset.mounted === "true") return;
  root.dataset.mounted = "true";

  root
    .querySelector<HTMLButtonElement>("[data-role=back]")
    ?.addEventListener("click", () =>
      history.length > 1 ? history.back() : void navigate("/"),
    );

  const topSearch = root.querySelector<HTMLInputElement>(".search-input");
  topSearch?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const query = topSearch.value.trim();
    void navigate(query ? `/?q=${encodeURIComponent(query)}` : "/");
  });

  const filterInput = root.querySelector<HTMLInputElement>(
    "[data-role=help-filter]",
  );
  const cards = [...root.querySelectorAll<HTMLElement>("[data-help-card]")];
  const tocLinks = [
    ...root.querySelectorAll<HTMLAnchorElement>(".help-toc-link"),
  ];
  const emptyBox = root.querySelector<HTMLElement>("[data-role=help-empty]");

  const setActiveToc = (id: string) => {
    for (const link of tocLinks) {
      link.classList.toggle(
        "is-active",
        link.getAttribute("href") === `#${id}`,
      );
    }
  };

  for (const link of tocLinks) {
    link.addEventListener("click", (event) => {
      const targetId = link.getAttribute("href")?.replace(/^#/, "");
      if (!targetId) return;
      const target = root.querySelector<HTMLElement>(
        `#${CSS.escape(targetId)}`,
      );
      if (!target) return;
      event.preventDefault();
      if (target.hidden && filterInput) {
        filterInput.value = "";
        applyFilter();
      }
      setActiveToc(targetId);
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      history.replaceState(null, "", `#${targetId}`);
    });
  }

  const applyFilter = () => {
    const query = (filterInput?.value ?? "").trim().toLowerCase();
    let visibleCount = 0;
    for (const card of cards) {
      const text =
        `${card.dataset.keywords ?? ""} ${card.textContent ?? ""}`.toLowerCase();
      const matched = !query || text.includes(query);
      card.hidden = !matched;
      if (matched) visibleCount += 1;
    }
    if (emptyBox) {
      emptyBox.hidden = visibleCount > 0;
    }
  };

  filterInput?.addEventListener("input", applyFilter);

  if (typeof IntersectionObserver !== "undefined") {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.target.id) {
            setActiveToc(entry.target.id);
          }
        }
      },
      { rootMargin: "-15% 0px -70% 0px", threshold: 0 },
    );
    cards.forEach((card) => observer.observe(card));
    document.addEventListener(
      "astro:before-swap",
      () => observer.disconnect(),
      { once: true },
    );
  }
}
